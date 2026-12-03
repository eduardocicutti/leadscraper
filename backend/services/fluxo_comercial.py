from sqlalchemy import Connection, text

from backend.domain.crm import ContextoLocal, ErroCrm
from backend.repositories import crm_repository as repositorio
from backend.services.crm_service import agoraUtc, metadados, registrarEvento

OPORTUNIDADE = "crm_oportunidade"
PROJETO = "crm_projeto"
MARCO = "crm_marco"


def obter(banco: Connection, tabela: str, registroId: str, contexto: ContextoLocal) -> dict:
    linhas = repositorio.consultar(banco, f"SELECT * FROM {tabela} WHERE id=:id AND organizationId=:org",
                                   {"id": registroId, "org": contexto.organizationId})
    if not linhas:
        raise ErroCrm("Registro não encontrado.", "NAO_ENCONTRADO", 404)
    return linhas[0]


def apresentar(banco, tabela, registro, contexto):
    registro["empresaNome"] = repositorio.buscarEmpresa(banco, registro["empresaId"], contexto)["nome"]
    if tabela == PROJETO:
        registro["vinculos"] = repositorio.consultar(banco, """
            SELECT tipo,registroId,nome FROM crm_projeto_vinculo WHERE projetoId=:id ORDER BY tipo,nome,registroId
        """, {"id":registro["id"]})
        registro["marcos"] = repositorio.consultar(banco, """
            SELECT * FROM crm_marco WHERE organizationId=:org AND projetoId=:id ORDER BY prazoData IS NULL,prazoData,id
        """, {"org": contexto.organizationId, "id": registro["id"]})
    return registro


def listar(tabela, contexto, pagina, tamanho, filtros):
    criterios = ["organizationId=:org"]
    parametros = {"org": contexto.organizationId, "limite": tamanho, "inicio": (pagina - 1) * tamanho}
    for campo, valor in filtros.items():
        if valor is not None:
            criterios.append(f"{campo}=:{campo}")
            parametros[campo] = str(valor)
    origem = f"FROM {tabela} WHERE " + " AND ".join(criterios)
    with repositorio.transacao() as banco:
        total = banco.execute(text("SELECT count(*) " + origem), parametros).scalar_one()
        itens = repositorio.consultar(banco, "SELECT * " + origem + " ORDER BY updatedAt DESC,id LIMIT :limite OFFSET :inicio", parametros)
        return {"itens": [apresentar(banco,tabela,item,contexto) for item in itens], "total":total,
                "pagina":pagina, "tamanhoPagina":tamanho}


def criarOportunidade(entrada, contexto):
    campos = entrada.model_dump(mode="json", exclude={"versaoLead"})
    with repositorio.transacao(bloquearEscrita=True) as banco:
        empresa = repositorio.buscarEmpresa(banco, campos["empresaId"], contexto)
        if empresa["arquivada"]:
            raise ErroCrm("Empresa arquivada.", "CONFLITO", 409)
        leadId = None
        if entrada.versaoLead is not None:
            parametros = {"org":contexto.organizationId,"empresa":empresa["id"]}
            registros = repositorio.consultar(banco, "SELECT * FROM crm_lead WHERE organizationId=:org AND empresaId=:empresa", parametros)
            if not registros:
                raise ErroCrm("Lead não encontrado.", "NAO_ENCONTRADO", 404)
            lead = registros[0]
            leadId = lead["id"]
            existente = repositorio.consultar(banco, "SELECT * FROM crm_oportunidade WHERE organizationId=:org AND leadId=:lead",
                                              {"org":contexto.organizationId,"lead":leadId})
            if existente:
                return apresentar(banco, OPORTUNIDADE, existente[0], contexto)
            if lead["situacao"] != "qualificado":
                raise ErroCrm("Qualifique o lead antes da conversão.", "CONFLITO", 409)
            repositorio.atualizar(banco,"crm_lead",leadId,entrada.versaoLead,{"situacao":"convertido",
                                 "updatedBy":contexto.actorId,"updatedAt":agoraUtc()},contexto)
        registro = {**campos, **metadados(contexto), "leadId":leadId,"etapa":"contato","motivoPerda":"","dataFechamento":None}
        repositorio.inserir(banco, OPORTUNIDADE, registro)
        registrarEvento(banco,empresa["id"],"oportunidade",f"Oportunidade criada: {entrada.titulo}.",contexto)
        return apresentar(banco,OPORTUNIDADE,registro,contexto)


def mudarEtapa(registroId, entrada, contexto):
    with repositorio.transacao(bloquearEscrita=True) as banco:
        atual = obter(banco,OPORTUNIDADE,registroId,contexto)
        campos = entrada.model_dump(mode="json", exclude={"version"})
        if "valorCentavos" not in entrada.model_fields_set:
            campos["valorCentavos"] = atual["valorCentavos"]
        if entrada.etapa in ("proposta","negociacao","ganho") and campos["valorCentavos"] is None:
            raise ErroCrm("Informe o valor da oportunidade.")
        encerrada = entrada.etapa in ("ganho","perdido")
        if encerrada != bool(entrada.dataFechamento):
            raise ErroCrm("Informe a data de fechamento somente para ganho ou perda.")
        if (entrada.etapa == "perdido") != bool(entrada.motivoPerda):
            raise ErroCrm("Informe o motivo somente para a perda.")
        if atual["etapa"]=="ganho" and entrada.etapa!="ganho" and banco.execute(text(
            "SELECT 1 FROM crm_projeto WHERE oportunidadeId=:id"),{"id":registroId}).first():
            raise ErroCrm("A oportunidade possui um projeto de entrega.", "CONFLITO", 409)
        repositorio.atualizar(banco,OPORTUNIDADE,registroId,entrada.version,{**campos,"updatedAt":agoraUtc(),"updatedBy":contexto.actorId},contexto)
        registrarEvento(banco,atual["empresaId"],"etapa",f"{atual['titulo']}: {atual['etapa']} → {entrada.etapa}.",contexto)
        return apresentar(banco,OPORTUNIDADE,obter(banco,OPORTUNIDADE,registroId,contexto),contexto)


def criarProjeto(entrada, contexto):
    campos = entrada.model_dump(mode="json")
    with repositorio.transacao(bloquearEscrita=True) as banco:
        empresa = repositorio.buscarEmpresa(banco,campos["empresaId"],contexto)
        if empresa["arquivada"]:
            raise ErroCrm("Empresa arquivada.", "CONFLITO", 409)
        if (entrada.tipoProjeto=="entrega") != bool(entrada.oportunidadeId):
            raise ErroCrm("Vincule a oportunidade ganha ao projeto de entrega.")
        if entrada.oportunidadeId:
            oportunidade = obter(banco,OPORTUNIDADE,campos["oportunidadeId"],contexto)
            if oportunidade["empresaId"] != campos["empresaId"] or oportunidade["etapa"]!="ganho":
                raise ErroCrm("Selecione uma oportunidade ganha da empresa.", "CONFLITO",409)
            projetos = repositorio.consultar(banco,"SELECT * FROM crm_projeto WHERE oportunidadeId=:id",{"id":oportunidade["id"]})
            if projetos:
                return apresentar(banco,PROJETO,projetos[0],contexto)
        registro = {**campos,**metadados(contexto),"situacao":"planejado"}
        repositorio.inserir(banco,PROJETO,registro)
        registrarEvento(banco,campos["empresaId"],"projeto",f"Projeto de {entrada.tipoProjeto}: {entrada.nome}.",contexto)
        return apresentar(banco,PROJETO,registro,contexto)


def atualizarProjeto(registroId, entrada, contexto):
    with repositorio.transacao(bloquearEscrita=True) as banco:
        projeto = obter(banco,PROJETO,registroId,contexto)
        campos = entrada.model_dump(mode="json", exclude={"version"},exclude_unset=True)
        repositorio.atualizar(banco,PROJETO,registroId,entrada.version,{**campos,"updatedAt":agoraUtc(),"updatedBy":contexto.actorId},contexto)
        registrarEvento(banco,projeto["empresaId"],"projeto",f"{projeto['nome']}: {entrada.situacao}.",contexto)
        return apresentar(banco,PROJETO,obter(banco,PROJETO,registroId,contexto),contexto)


def criarMarco(projetoId, entrada, contexto):
    with repositorio.transacao(bloquearEscrita=True) as banco:
        projeto = obter(banco,PROJETO,projetoId,contexto)
        registro = {**entrada.model_dump(mode="json"),**metadados(contexto),"projetoId":projetoId,"situacao":"pendente"}
        repositorio.inserir(banco,MARCO,registro)
        registrarEvento(banco,projeto["empresaId"],"marco",f"{projeto['nome']}: {entrada.titulo}.",contexto)
        return registro


def atualizarMarco(projetoId, marcoId, entrada, contexto):
    with repositorio.transacao(bloquearEscrita=True) as banco:
        projeto = obter(banco,PROJETO,projetoId,contexto)
        marco = obter(banco,MARCO,marcoId,contexto)
        if marco["projetoId"]!=projetoId:
            raise ErroCrm("Marco não encontrado neste projeto.", "NAO_ENCONTRADO",404)
        repositorio.atualizar(banco,MARCO,marcoId,entrada.version,{"situacao":entrada.situacao,
                              "updatedAt":agoraUtc(),"updatedBy":contexto.actorId},contexto)
        registrarEvento(banco,projeto["empresaId"],"marco",f"{marco['titulo']}: {entrada.situacao}.",contexto)
        return obter(banco,MARCO,marcoId,contexto)

def vincularRegistro(projetoId, entrada, contexto):
    with repositorio.transacao(bloquearEscrita=True) as banco:
        projeto = obter(banco,PROJETO,projetoId,contexto)
        if projeto["tipoProjeto"] != "prospeccao":
            raise ErroCrm("Selecione um projeto de prospecção.")
        comandos = {
            "empresa": "SELECT nome FROM crm_empresa WHERE id=:id AND organizationId=:org",
            "atividade": "SELECT titulo FROM crm_atividade WHERE id=:id AND organizationId=:org",
            "busca": "SELECT keyword || ' · ' || city FROM searchhistory WHERE CAST(id AS TEXT)=:id",
        }
        nome = banco.execute(text(comandos[entrada.tipo]), {"id":entrada.registroId,"org":contexto.organizationId}).scalar_one_or_none()
        if nome is None:
            raise ErroCrm("Registro não encontrado.", "NAO_ENCONTRADO",404)
        parametros = {"projeto":projetoId,"tipo":entrada.tipo,"registro":entrada.registroId,
                      "nome":nome,"autor":contexto.actorId,"agora":agoraUtc()}
        inclusao = banco.execute(text("""
            INSERT INTO crm_projeto_vinculo (projetoId,tipo,registroId,nome,createdBy,createdAt)
            VALUES (:projeto,:tipo,:registro,:nome,:autor,:agora)
            ON CONFLICT(projetoId,tipo,registroId) DO NOTHING
        """),parametros)
        if inclusao.rowcount:
            registrarEvento(banco,projeto["empresaId"],"projeto",f"{projeto['nome']}: vínculo com {nome}.",contexto)
        return apresentar(banco,PROJETO,projeto,contexto)


def indicadores(inicio, fim, contexto):
    if fim < inicio:
        raise ErroCrm("A data final deve ser igual ou posterior à inicial.")
    parametros = {"org":contexto.organizationId,"inicio":inicio,"fim":fim}
    with repositorio.transacao() as banco:
        totais = {etapa:0 for etapa in ("contato","diagnostico","proposta","negociacao","ganho","perdido")}
        totais.update(banco.execute(text("""
            SELECT etapa,count(*) FROM crm_oportunidade WHERE organizationId=:org GROUP BY etapa
        """),parametros).all())
        fechamento = dict(banco.execute(text("""
            SELECT etapa,count(*) FROM crm_oportunidade WHERE organizationId=:org
            AND dataFechamento BETWEEN :inicio AND :fim AND etapa IN ('ganho','perdido') GROUP BY etapa
        """),parametros).all())
        vencidas = banco.execute(text("""
            SELECT count(*) FROM crm_atividade WHERE organizationId=:org AND situacao='pendente'
              AND prazoData<:fim
        """),parametros).scalar_one()
        return {"inicio":inicio,"fim":fim,"totalPorEtapa":totais,"tarefasVencidas":vencidas,
                "ganhas":fechamento.get("ganho",0),"perdidas":fechamento.get("perdido",0)}
