from uuid import uuid4

from fastapi import HTTPException

from backend.services.identidade import auditar
from backend.services.tarefas import CONSULTA_QUADRO, obterTarefa, ESCOPO_GESTAO, conferirResponsavel, conexaoAtiva

CONSULTA_BUSCA = """SELECT busca.id, concat_ws(' · ', busca.segmento, busca.municipio, busca.uf) AS nome
    FROM comercial.busca_agente busca JOIN comercial.dispositivo_agente dispositivo ON dispositivo.id=busca."dispositivoId"
    WHERE dispositivo."membroId"=%s"""


DETALHES = {
    "oportunidade": 'recurso.titulo,recurso.etapa,recurso."dataFechamento",recurso."motivoPerda",CASE WHEN ' + ESCOPO_GESTAO + ' THEN recurso."valorCentavos" END AS "valorCentavos"',
    "projeto": """(gestor.cargo='presidente' OR recurso."autorId"=gestor.id) IS TRUE AS "podeAtribuirResponsavel",""" + 'recurso.nome,recurso.escopo,recurso."tipoProjeto",recurso."oportunidadeId",recurso.situacao,recurso."prazoData"',
}


def consultaRecurso(tipo):
    escopo = ESCOPO_GESTAO
    if tipo == "projeto":
        escopo = f'({ESCOPO_GESTAO} OR recurso."autorId" IS NOT DISTINCT FROM gestor.id)'
    return f'''SELECT recurso.id,recurso."empresaId",empresa.nome AS "empresaNome",recurso.version,
        recurso."responsavelId",responsavel.nome AS responsavel,recurso."createdAt",recurso."updatedAt",
        {DETALHES[tipo]}, ({escopo}) AS "acessoDireto",
        ({escopo} OR acesso.permissao='edicao') AS "podeEditar"
        FROM comercial.{tipo} recurso JOIN comercial.crm_empresa empresa ON empresa.id=recurso."empresaId"
        JOIN comercial.membro responsavel ON responsavel.id=recurso."responsavelId"
        JOIN comercial.membro gestor ON gestor.id=%s AND gestor.ativo AND gestor."organizationId"=recurso."organizationId"
        LEFT JOIN comercial.concessao acesso ON acesso."organizationId"=gestor."organizationId"
        AND acesso."recursoId"=recurso.id AND acesso."tipoRecurso"='{tipo}' AND acesso."membroId"=gestor.id
        AND acesso."revogadaEm" IS NULL AND (acesso."expiraEm" IS NULL OR acesso."expiraEm">now())
        WHERE ({escopo} OR acesso.id IS NOT NULL)'''


def carregar(banco,membro,tipo,recursoId,editar=False):
    fim = " FOR UPDATE OF recurso" if editar else ""
    recurso = banco.execute(consultaRecurso(tipo)+" AND recurso.id=%s"+fim,(membro["id"],recursoId)).fetchone()
    if not recurso:
        raise HTTPException(404,"Registro não encontrado.")
    if editar and not recurso["podeEditar"]:
        raise HTTPException(403,"Você não pode editar este registro.")
    if tipo == "projeto":
        anexarDetalhes(banco,membro,[recurso])
    return recurso


def anexarDetalhes(banco,membro,projetos):
    indice = {projeto["id"]: projeto for projeto in projetos}
    for projeto in projetos:
        projeto["marcos"] = []
        projeto["vinculos"] = []
    if indice:
        for marco in banco.execute('SELECT id,"projetoId",titulo,"prazoData",situacao,version FROM comercial.marco WHERE "projetoId"=ANY(%s) ORDER BY "prazoData" NULLS LAST,titulo,id',
                                   (list(indice),)):
            indice[marco["projetoId"]]["marcos"].append(marco)

        fontes = (
            ("busca", "projeto_busca", "buscaId", "nome", CONSULTA_BUSCA),
            ("empresa", "projeto_empresa", "empresaId", "nome", CONSULTA_EMPRESA),
            ("atividade", "projeto_tarefa", "tarefaId", "titulo", CONSULTA_QUADRO),
        )
        for tipo, tabela, chave, campoNome, escopo in fontes:
            consulta = f"""SELECT vinculo."projetoId", permitido.id AS "registroId", permitido.{campoNome} AS nome
                FROM comercial.{tabela} vinculo JOIN ({escopo}) permitido ON permitido.id=vinculo."{chave}"
                WHERE vinculo."projetoId"=ANY(%s) ORDER BY nome, permitido.id"""
            for linha in banco.execute(consulta, (membro["id"], list(indice))):
                indice[linha.pop("projetoId")]["vinculos"].append({**linha, "tipo": tipo})


def listar(membro,tipo,pagina,tamanho,empresaId,filtro):
    consulta = consultaRecurso(tipo)
    parametros = [membro["id"]]
    if empresaId:
        consulta += ' AND recurso."empresaId"=%s'
        parametros.append(empresaId)
    if filtro:
        consulta += ' AND recurso.etapa=%s' if tipo=="oportunidade" else ' AND recurso."tipoProjeto"=%s'
        parametros.append(filtro)
    with conexaoAtiva(membro) as banco:
        total = banco.execute("SELECT count(*) AS total FROM ("+consulta+") registros",parametros).fetchone()["total"]
        itens = banco.execute(consulta+' ORDER BY recurso."updatedAt" DESC,recurso.id LIMIT %s OFFSET %s',
                              (*parametros,tamanho,(pagina-1)*tamanho)).fetchall()
        if tipo=="projeto":
            anexarDetalhes(banco,membro,itens)
        return {"itens":itens,"total":total,"pagina":pagina,"tamanhoPagina":tamanho}


CONSULTA_EMPRESA = f'''SELECT empresa.id,empresa.nome,empresa.version,empresa.segmento,empresa.cidade,empresa.uf,empresa.site,empresa."urlMaps",empresa.responsavel,empresa.cnpj,empresa.arquivada FROM comercial.crm_empresa empresa
    JOIN comercial.membro gestor ON gestor.id=%s AND gestor.ativo AND gestor."organizationId"=empresa."organizationId"
    LEFT JOIN comercial.membro responsavel ON responsavel.id::text=empresa.responsavel AND responsavel."organizationId"=empresa."organizationId"
    WHERE NOT empresa.arquivada AND ({ESCOPO_GESTAO})'''


def listarEmpresas(membro,pagina,tamanho,busca):
    with conexaoAtiva(membro) as banco:
        consulta = CONSULTA_EMPRESA + " AND (position(lower(%s) in lower(empresa.nome))>0 OR position(%s in empresa.cnpj)>0)"
        total=banco.execute("SELECT count(*) AS total FROM ("+consulta+") carteira",(membro["id"],busca,busca)).fetchone()["total"]
        itens=banco.execute(consulta+" ORDER BY empresa.nome,empresa.id LIMIT %s OFFSET %s",(membro["id"],busca,busca,tamanho,(pagina-1)*tamanho)).fetchall()
        return {"itens":itens,"total":total,"pagina":pagina,"tamanhoPagina":tamanho}


def conferirEmpresa(banco,membro,empresaId):
    if not banco.execute(CONSULTA_EMPRESA+" AND empresa.id=%s FOR SHARE OF empresa",(membro["id"],empresaId)).fetchone():
        raise HTTPException(404,"Empresa não encontrada no seu escopo.")


def registrarEvento(banco,membro,empresaId,tipo,descricao,recursoId):
    banco.execute('''INSERT INTO comercial.crm_evento (id,"organizationId","empresaId",tipo,descricao,"autorId","autorNome","createdAt")
        VALUES (%s,%s,%s,%s,%s,%s,%s,now())''',(uuid4(),membro["organizationId"],empresaId,tipo,descricao,str(membro["id"]),membro["nome"]))
    auditar(banco,membro,descricao,recursoId)


def criarOportunidade(membro,entrada):
    with conexaoAtiva(membro) as banco:
        conferirEmpresa(banco,membro,entrada.empresaId)
        conferirResponsavel(banco,membro,entrada.responsavel)
        leadId=None
        if entrada.versaoLead is not None:
            lead=banco.execute('SELECT id,situacao,version FROM comercial.crm_lead WHERE "empresaId"=%s FOR UPDATE',(entrada.empresaId,)).fetchone()
            if lead and lead["situacao"]=="convertido":
                existente=banco.execute('SELECT id FROM comercial.oportunidade WHERE "leadId"=%s',(lead["id"],)).fetchone()
                if existente:
                    return carregar(banco,membro,"oportunidade",existente["id"])
            if not lead or lead["situacao"]!="qualificado" or lead["version"]!=entrada.versaoLead:
                raise HTTPException(409,"Atualize o lead e confira a qualificação.")
            leadId=lead["id"]
            banco.execute('''UPDATE comercial.crm_lead SET situacao='convertido',version=version+1,"updatedAt"=now(),"updatedBy"=%s WHERE id=%s''',(str(membro["id"]),leadId))
        recurso=banco.execute('''INSERT INTO comercial.oportunidade ("organizationId","empresaId","responsavelId",titulo,"valorCentavos","leadId")
            VALUES (%s,%s,%s,%s,%s,%s) RETURNING id''',(membro["organizationId"],entrada.empresaId,entrada.responsavel,entrada.titulo,entrada.valorCentavos,leadId)).fetchone()
        registrarEvento(banco,membro,entrada.empresaId,"oportunidade","Oportunidade criada",recurso["id"])
        return carregar(banco,membro,"oportunidade",recurso["id"])


def alterarEtapa(membro,recursoId,entrada):
    with conexaoAtiva(membro) as banco:
        atual=carregar(banco,membro,"oportunidade",recursoId,True)
        if entrada.version!=atual["version"] or atual["etapa"] in ("ganho","perdido"):
            raise HTTPException(409,"A oportunidade foi atualizada ou já foi encerrada.")
        if not atual["acessoDireto"] and "valorCentavos" in entrada.model_fields_set:
            raise HTTPException(403,"Sem permissão para alterar o valor.")
        valor=banco.execute('SELECT "valorCentavos" FROM comercial.oportunidade WHERE id=%s',(recursoId,)).fetchone()["valorCentavos"]
        if "valorCentavos" in entrada.model_fields_set:
            valor=entrada.valorCentavos
        if entrada.etapa in ("ganho","proposta","negociacao") and valor is None:
            raise HTTPException(422,"Informe o valor da oportunidade.")
        if (entrada.etapa in ("ganho","perdido")) != bool(entrada.dataFechamento) or (entrada.etapa=="perdido" and not entrada.motivoPerda):
            raise HTTPException(422,"Confira a data de fechamento e o motivo da perda.")
        banco.execute('''UPDATE comercial.oportunidade SET etapa=%s,"valorCentavos"=%s,"dataFechamento"=%s,"motivoPerda"=%s,
            version=version+1,"updatedAt"=now() WHERE id=%s''',(entrada.etapa,valor,entrada.dataFechamento,entrada.motivoPerda,recursoId))
        registrarEvento(banco,membro,atual["empresaId"],"etapa","Oportunidade em "+entrada.etapa,recursoId)
        return carregar(banco,membro,"oportunidade",recursoId)


def conferirResponsavelProjeto(banco, membro, responsavelId):
    if not banco.execute(
        'SELECT id FROM comercial.membro WHERE id=%s AND "organizationId"=%s AND ativo FOR SHARE',
        (responsavelId, membro["organizationId"]),
    ).fetchone():
        raise HTTPException(403, "Selecione um membro ativo da organização para o projeto.")


def criarProjeto(membro,entrada):
    with conexaoAtiva(membro) as banco:
        conferirEmpresa(banco,membro,entrada.empresaId)
        conferirResponsavelProjeto(banco, membro, entrada.responsavel)
        if (entrada.tipoProjeto=="entrega") != bool(entrada.oportunidadeId):
            raise HTTPException(422,"Projeto de entrega requer oportunidade ganha.")
        if entrada.oportunidadeId:
            oportunidade=carregar(banco,membro,"oportunidade",entrada.oportunidadeId,True)
            if oportunidade["empresaId"]!=entrada.empresaId or oportunidade["etapa"]!="ganho":
                raise HTTPException(422,"Confira a empresa e o resultado da oportunidade.")
            existente=banco.execute('SELECT id FROM comercial.projeto WHERE "oportunidadeId"=%s',(entrada.oportunidadeId,)).fetchone()
            if existente:
                return carregar(banco,membro,"projeto",existente["id"])
        registro=banco.execute('''INSERT INTO comercial.projeto
            ("organizationId","empresaId","responsavelId","autorId","oportunidadeId","tipoProjeto",nome,escopo,"prazoData")
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id''',(membro["organizationId"],entrada.empresaId,entrada.responsavel,
            membro["id"],entrada.oportunidadeId,entrada.tipoProjeto,entrada.nome,entrada.escopo,entrada.prazoData)).fetchone()
        registrarEvento(banco,membro,entrada.empresaId,"projeto","Projeto de "+entrada.tipoProjeto+" criado",registro["id"])
        return carregar(banco,membro,"projeto",registro["id"])


def listarResponsaveisProjeto(membro: dict) -> list[dict]:
    with conexaoAtiva(membro) as banco:
        return banco.execute('''SELECT id,nome FROM comercial.membro WHERE "organizationId"=%s AND ativo ORDER BY nome,id''',
                             (membro["organizationId"],)).fetchall()


def atualizarProjeto(membro, projetoId, entrada):
    with conexaoAtiva(membro) as banco:
        projeto = carregar(banco, membro, "projeto", projetoId, editar=True)
        alterouResponsavel = entrada.responsavelId is not None and entrada.responsavelId != projeto["responsavelId"]
        if alterouResponsavel:
            if not projeto["podeAtribuirResponsavel"]:
                raise HTTPException(403, "Somente a presidência ou o autor pode trocar o responsável do projeto.")
            conferirResponsavelProjeto(banco, membro, entrada.responsavelId)
        atualizado = banco.execute(
            """UPDATE comercial.projeto SET situacao=%s,"prazoData"=%s,"responsavelId"=coalesce(%s,"responsavelId"),
                   version=version+1,"updatedAt"=now()
               WHERE id=%s AND version=%s RETURNING id""",
            (entrada.situacao, entrada.prazoData, entrada.responsavelId, projetoId, entrada.version),
        ).fetchone()
        if not atualizado:
            raise HTTPException(409, "O projeto foi atualizado. Consulte o andamento atual.")
        mensagem = "Responsável do projeto atualizado" if alterouResponsavel else "Andamento do projeto atualizado"
        if alterouResponsavel:
            auditar(banco, membro, "projeto.responsavel", projetoId)
        registrarEvento(banco, membro, projeto["empresaId"], "projeto", mensagem, projetoId)
        return carregar(banco, membro, "projeto", projetoId)


def salvarMarco(membro,projetoId,entrada,marcoId=None):
    with conexaoAtiva(membro) as banco:
        projeto=carregar(banco,membro,"projeto",projetoId,True)
        if marcoId:
            atualizado=banco.execute('UPDATE comercial.marco SET situacao=%s,version=version+1 WHERE id=%s AND "projetoId"=%s AND version=%s RETURNING id',
                                     (entrada.situacao,marcoId,projetoId,entrada.version)).fetchone()
            if not atualizado:
                raise HTTPException(409,"Confira a versão do marco.")
        else:
            banco.execute('INSERT INTO comercial.marco ("projetoId",titulo,"prazoData") VALUES (%s,%s,%s)',(projetoId,entrada.titulo,entrada.prazoData))
        banco.execute('UPDATE comercial.projeto SET version=version+1,"updatedAt"=now() WHERE id=%s',(projetoId,))
        registrarEvento(banco,membro,projeto["empresaId"],"marco","Marco do projeto atualizado",projetoId)
        return carregar(banco,membro,"projeto",projetoId)


def vincularRegistro(membro, projetoId, entrada):
    with conexaoAtiva(membro) as banco:
        projeto = carregar(banco, membro, "projeto", projetoId, editar=True)
        if projeto["tipoProjeto"] != "prospeccao":
            raise HTTPException(422, "Selecione um projeto de prospecção.")
        if entrada.tipo == "empresa":
            conferirEmpresa(banco, membro, entrada.registroId)
            tabela, campo = "projeto_empresa", "empresaId"
        elif entrada.tipo == "busca":
            if not banco.execute(CONSULTA_BUSCA + " AND busca.id=%s", (membro["id"], entrada.registroId)).fetchone():
                raise HTTPException(404, "Busca não encontrada.")
            tabela, campo = "projeto_busca", "buscaId"
        else:
            obterTarefa(banco, membro, entrada.registroId)
            tabela, campo = "projeto_tarefa", "tarefaId"
        inserido = banco.execute(f'INSERT INTO comercial.{tabela} ("projetoId","{campo}") VALUES (%s,%s) ON CONFLICT DO NOTHING',
                                 (projetoId, entrada.registroId))
        if inserido.rowcount:
            banco.execute('UPDATE comercial.projeto SET version=version+1,"updatedAt"=now() WHERE id=%s', (projetoId,))
            registrarEvento(banco, membro, projeto["empresaId"], "projeto", "Vínculo de prospecção adicionado", projetoId)
        return carregar(banco, membro, "projeto", projetoId)
