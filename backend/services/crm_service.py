import re
from datetime import date, datetime, timezone
from uuid import uuid4

from sqlalchemy import Connection

from backend.api.crm_schemas import (
    AtividadeEdicao,
    AtividadeEntrada,
    ContatoEdicao,
    ContatoEntrada,
    EmpresaEdicao,
    EmpresaEntrada,
    QualificacaoEntrada,
)
from backend.domain.crm import (
    ContextoLocal,
    ErroCrm,
    normalizarTelefone,
    normalizarTexto,
)
from backend.repositories import crm_repository as repositorio


def agoraUtc() -> str:
    return datetime.now(timezone.utc).isoformat()


def metadados(contexto: ContextoLocal) -> dict:
    instante = agoraUtc()
    return {
        "id": str(uuid4()),
        "organizationId": contexto.organizationId,
        "createdBy": contexto.actorId,
        "updatedBy": contexto.actorId,
        "createdAt": instante,
        "updatedAt": instante,
        "version": 1,
    }


def registrarEvento(
    conexao: Connection,
    empresaId: str,
    tipo: str,
    descricao: str,
    contexto: ContextoLocal,
) -> None:
    repositorio.inserir(
        conexao,
        "crm_evento",
        {
            "id": str(uuid4()),
            "empresaId": empresaId,
            "organizationId": contexto.organizationId,
            "tipo": tipo,
            "descricao": descricao,
            "autorId": contexto.actorId,
            "autorNome": contexto.nome,
            "createdAt": agoraUtc(),
        },
    )


def dadosEmpresa(entrada: EmpresaEntrada) -> dict:
    valores = entrada.model_dump(
        exclude={"telefone", "version", "confirmarTelefoneCompartilhado"}
    )
    return {
        **valores,
        "cnpj": entrada.cnpj or None,
        "nomeNormalizado": normalizarTexto(entrada.nome),
        "cidadeNormalizada": normalizarTexto(entrada.cidade),
    }


def conferirDuplicidade(
    conexao: Connection,
    valores: dict,
    contexto: ContextoLocal,
    empresaId: str = "",
    telefone: str = "",
    confirmarTelefoneCompartilhado: bool = False,
) -> None:
    candidatas = repositorio.consultar(
        conexao,
        """WITH candidatas AS (
            SELECT e.id,e.nome,e.nomeNormalizado,e.cidade,e.uf,
                ((:cnpj IS NOT NULL AND e.cnpj IS :cnpj)
                OR (:urlMaps<>'' AND e.urlMaps=:urlMaps)
                OR (e.nomeNormalizado=:nomeNormalizado AND :cidadeNormalizada<>''
                    AND e.cidadeNormalizada=:cidadeNormalizada AND e.uf=:uf)) AS outrosCampos,
                (:telefone<>'' AND EXISTS (
                    SELECT 1 FROM crm_contato c WHERE c.organizationId=:org
                    AND c.empresaId=e.id AND c.telefoneNormalizado=:telefone
                )) AS mesmoTelefone
            FROM crm_empresa e WHERE e.organizationId=:org AND e.id<>:id
        )
        SELECT id,nome,cidade,uf,NOT outrosCampos AS somenteTelefone FROM candidatas
        WHERE outrosCampos OR mesmoTelefone ORDER BY nomeNormalizado,id""",
        {
            **valores,
            "org": contexto.organizationId,
            "id": empresaId,
            "telefone": "" if confirmarTelefoneCompartilhado else normalizarTelefone(telefone),
        },
    )
    if candidatas:
        raise ErroCrm(
            "Possível cadastro duplicado. Confira as empresas existentes antes de continuar.",
            "EMPRESA_DUPLICADA",
            409,
            [
                {**candidata, "somenteTelefone": bool(candidata["somenteTelefone"])}
                for candidata in candidatas
            ],
        )


def adicionarContato(
    conexao: Connection,
    empresaId: str,
    entrada: ContatoEntrada,
    contexto: ContextoLocal,
) -> dict:
    valores = {
        **entrada.model_dump(),
        **metadados(contexto),
        "empresaId": empresaId,
        "nomeNormalizado": normalizarTexto(entrada.nome),
        "telefoneNormalizado": normalizarTelefone(entrada.telefone),
    }
    repositorio.inserir(conexao, "crm_contato", valores)
    registrarEvento(
        conexao, empresaId, "contato", f"Contato cadastrado: {entrada.nome}.", contexto
    )
    return valores


def adicionarEmpresa(
    conexao: Connection, entrada: EmpresaEntrada, contexto: ContextoLocal
) -> dict:
    valores = {**dadosEmpresa(entrada), **metadados(contexto), "arquivada": False}
    conferirDuplicidade(
        conexao, valores, contexto, telefone=entrada.telefone,
        confirmarTelefoneCompartilhado=entrada.confirmarTelefoneCompartilhado,
    )
    repositorio.inserir(conexao, "crm_empresa", valores)
    registrarEvento(
        conexao,
        valores["id"],
        "cadastro",
        "Empresa cadastrada. Nenhuma abordagem registrada.",
        contexto,
    )
    repositorio.inserir(
        conexao,
        "crm_lead",
        {
            **metadados(contexto),
            "empresaId": valores["id"],
            "situacao": "novo",
            "motivo": "",
        },
    )
    if entrada.telefone:
        adicionarContato(
            conexao,
            valores["id"],
            ContatoEntrada(nome="Contato principal", telefone=entrada.telefone),
            contexto,
        )
    return valores


def criarEmpresa(entrada: EmpresaEntrada, contexto: ContextoLocal) -> dict:
    with repositorio.transacao() as conexao:
        return adicionarEmpresa(conexao, entrada, contexto)


def editarEmpresa(
    empresaId: str, entrada: EmpresaEdicao, contexto: ContextoLocal
) -> dict:
    if entrada.telefone:
        raise ErroCrm("Edite telefones pelo cadastro de contatos.")
    with repositorio.transacao() as conexao:
        repositorio.buscarEmpresa(conexao, empresaId, contexto)
        valores = dadosEmpresa(entrada)
        conferirDuplicidade(conexao, valores, contexto, empresaId)
        repositorio.atualizar(
            conexao,
            "crm_empresa",
            empresaId,
            entrada.version,
            {**valores, "updatedBy": contexto.actorId, "updatedAt": agoraUtc()},
            contexto,
        )
        registrarEvento(
            conexao,
            empresaId,
            "edicao",
            "Cadastro atualizado" + (" e arquivado." if entrada.arquivada else "."),
            contexto,
        )
        return repositorio.buscarEmpresa(conexao, empresaId, contexto)


def listarEmpresas(
    busca: str,
    pagina: int,
    tamanho: int,
    arquivadas: bool | None,
    contexto: ContextoLocal,
    qualificacao: str = "",
    responsavel: str = "",
    relacionamento: str = "",
) -> dict:
    termo = normalizarTexto(busca)
    digitos = re.sub(r"\D", "", busca)
    if len(digitos) in (10, 11) or (
        len(digitos) in (12, 13) and digitos.startswith("55")
    ):
        digitos = normalizarTelefone(busca)
    parametros = {
        "org": contexto.organizationId,
        "busca": f"%{termo}%",
        "telefone": f"%{digitos}%",
        "temTelefone": bool(digitos),
        "arquivadas": arquivadas,
        "qualificacao": qualificacao,
        "responsavel": f"%{responsavel.strip()}%",
        "limite": tamanho,
        "inicio": (pagina - 1) * tamanho,
    }
    filtro = """e.organizationId=:org AND (:arquivadas IS NULL OR e.arquivada=:arquivadas) AND
        e.responsavel LIKE :responsavel AND
        (:qualificacao='' OR EXISTS (SELECT 1 FROM crm_lead l WHERE l.empresaId=e.id
        AND l.organizationId=:org AND l.situacao=:qualificacao)) AND
        (e.nomeNormalizado LIKE :busca OR e.cidadeNormalizada LIKE :busca OR
        (:temTelefone AND e.cnpj LIKE :telefone) OR
        EXISTS (SELECT 1 FROM crm_contato c WHERE c.empresaId=e.id AND c.organizationId=:org
        AND (c.nomeNormalizado LIKE :busca OR (:temTelefone AND c.telefoneNormalizado LIKE :telefone))))"""
    contatoConcluido = """FROM crm_atividade a WHERE a.empresaId=e.id
        AND a.organizationId=:org AND a.concluidaEm IS NOT NULL
        AND a.situacao='concluida' AND a.tipo IN ('ligacao','whatsapp','email','reuniao')"""
    if relacionamento == "prospectada":
        filtro += f" AND EXISTS (SELECT 1 {contatoConcluido})"
    elif relacionamento == "semAbordagem":
        filtro += f" AND NOT EXISTS (SELECT 1 {contatoConcluido})"
    with repositorio.transacao() as conexao:
        total = repositorio.consultar(
            conexao,
            f"SELECT count(*) AS total FROM crm_empresa e WHERE {filtro}",
            parametros,
        )[0]["total"]
        itens = repositorio.consultar(
            conexao,
            f"""SELECT e.*,
            (SELECT situacao FROM crm_lead l WHERE l.empresaId=e.id AND l.organizationId=:org) AS qualificacaoSituacao,
            (SELECT MAX(a.concluidaEm) {contatoConcluido}) AS ultimoContatoEm
            FROM crm_empresa e WHERE {filtro} ORDER BY e.nomeNormalizado,e.id LIMIT :limite OFFSET :inicio""",
            parametros,
        )
        return {"itens": itens, "total": total, "pagina": pagina, "tamanho": tamanho}


def detalheEmpresa(
    empresaId: str,
    contexto: ContextoLocal,
    paginaContatos: int = 1,
    paginaAtividades: int = 1,
    paginaEventos: int = 1,
) -> dict:
    with repositorio.transacao() as conexao:
        empresa = repositorio.buscarEmpresa(conexao, empresaId, contexto)
        parametros = {"id": empresaId, "org": contexto.organizationId}
        qualificacoes = repositorio.consultar(
            conexao,
            "SELECT * FROM crm_lead WHERE empresaId=:id AND organizationId=:org",
            parametros,
        )
        empresa["qualificacao"] = qualificacoes[0] if qualificacoes else None
        empresa["paginacao"] = {}
        paginas = {
            "contatos": paginaContatos,
            "atividades": paginaAtividades,
            "eventos": paginaEventos,
        }
        for chave, tabela in (
            ("contatos", "crm_contato"),
            ("atividades", "crm_atividade"),
            ("eventos", "crm_evento"),
        ):
            total = repositorio.consultar(
                conexao,
                f"SELECT count(*) AS total FROM {tabela} WHERE empresaId=:id AND organizationId=:org",
                parametros,
            )[0]["total"]
            empresa["paginacao"][chave] = {
                "total": total,
                "pagina": paginas[chave],
                "tamanho": 25,
            }
            empresa[chave] = repositorio.consultar(
                conexao,
                f"SELECT * FROM {tabela} WHERE empresaId=:id AND organizationId=:org ORDER BY createdAt DESC,id DESC LIMIT 25 OFFSET :inicio",
                {**parametros, "inicio": (paginas[chave] - 1) * 25},
            )
        return empresa


def qualificarEmpresa(
    empresaId: str, entrada: QualificacaoEntrada, contexto: ContextoLocal
) -> dict:
    with repositorio.transacao() as conexao:
        repositorio.buscarEmpresa(conexao, empresaId, contexto)
        parametros = {"id": empresaId, "org": contexto.organizationId}
        registros = repositorio.consultar(
            conexao,
            "SELECT * FROM crm_lead WHERE empresaId=:id AND organizationId=:org",
            parametros,
        )
        if not registros:
            raise ErroCrm("Qualificação não encontrada.", "NAO_ENCONTRADO", 404)
        anterior = registros[0]
        if anterior["situacao"] == "convertido":
            raise ErroCrm("O lead já foi convertido em oportunidade.", "CONFLITO", 409)
        if anterior["version"] != entrada.version:
            raise ErroCrm(
                "A qualificação mudou. Recarregue o cadastro antes de editar.",
                "VERSAO_CONFLITANTE",
                409,
            )
        if (
            anterior["situacao"] == entrada.situacao
            and anterior["motivo"] == entrada.motivo
        ):
            return anterior
        repositorio.atualizar(
            conexao,
            "crm_lead",
            anterior["id"],
            entrada.version,
            {
                "situacao": entrada.situacao,
                "motivo": entrada.motivo,
                "updatedBy": contexto.actorId,
                "updatedAt": agoraUtc(),
            },
            contexto,
        )
        registrarEvento(
            conexao,
            empresaId,
            "qualificacao",
            f"Qualificação: {anterior['situacao']} → {entrada.situacao}."
            + (f" Motivo: {entrada.motivo}" if entrada.motivo else ""),
            contexto,
        )
        return repositorio.consultar(
            conexao,
            "SELECT * FROM crm_lead WHERE empresaId=:id AND organizationId=:org",
            parametros,
        )[0]


def criarContato(
    empresaId: str, entrada: ContatoEntrada, contexto: ContextoLocal
) -> dict:
    with repositorio.transacao() as conexao:
        repositorio.buscarEmpresa(conexao, empresaId, contexto)
        return adicionarContato(conexao, empresaId, entrada, contexto)


def editarContato(
    empresaId: str, contatoId: str, entrada: ContatoEdicao, contexto: ContextoLocal
) -> dict:
    with repositorio.transacao() as conexao:
        repositorio.buscarEmpresa(conexao, empresaId, contexto)
        parametros = {
            "id": contatoId,
            "empresaId": empresaId,
            "org": contexto.organizationId,
        }
        existentes = repositorio.consultar(
            conexao,
            "SELECT * FROM crm_contato WHERE id=:id AND empresaId=:empresaId AND organizationId=:org",
            parametros,
        )
        if not existentes:
            raise ErroCrm("Contato não encontrado.", "NAO_ENCONTRADO", 404)
        valores = {
            **entrada.model_dump(exclude={"version"}),
            "nomeNormalizado": normalizarTexto(entrada.nome),
            "telefoneNormalizado": normalizarTelefone(entrada.telefone),
            "updatedBy": contexto.actorId,
            "updatedAt": agoraUtc(),
        }
        repositorio.atualizar(
            conexao, "crm_contato", contatoId, entrada.version, valores, contexto
        )
        registrarEvento(
            conexao,
            empresaId,
            "contato",
            f"Contato atualizado: {existentes[0]['nome']} → {entrada.nome}.",
            contexto,
        )
        return repositorio.consultar(
            conexao,
            "SELECT * FROM crm_contato WHERE id=:id AND organizationId=:org",
            parametros,
        )[0]


def salvarAtividade(
    empresaId: str,
    entrada: AtividadeEntrada,
    contexto: ContextoLocal,
    atividadeId: str | None = None,
) -> dict:
    with repositorio.transacao() as conexao:
        repositorio.buscarEmpresa(conexao, empresaId, contexto)
        valores = entrada.model_dump(mode="json", exclude={"version"})
        valores["concluidaEm"] = agoraUtc() if entrada.situacao == "concluida" else None
        if atividadeId:
            anteriores = repositorio.consultar(
                conexao,
                "SELECT * FROM crm_atividade WHERE id=:id AND empresaId=:empresaId AND organizationId=:org",
                {
                    "id": atividadeId,
                    "empresaId": empresaId,
                    "org": contexto.organizationId,
                },
            )
            if not anteriores:
                raise ErroCrm("Atividade não encontrada.", "NAO_ENCONTRADO", 404)
            anterior = anteriores[0]
            if anterior["situacao"] == "concluida" and entrada.situacao == "concluida":
                valores["concluidaEm"] = anterior["concluidaEm"]
            if not isinstance(entrada, AtividadeEdicao):
                raise ErroCrm("Informe a versão da atividade.")
            repositorio.atualizar(
                conexao,
                "crm_atividade",
                atividadeId,
                entrada.version,
                {**valores, "updatedBy": contexto.actorId, "updatedAt": agoraUtc()},
                contexto,
            )
            descricao = f"Atividade atualizada: {entrada.titulo}. Situação: {anterior['situacao']} → {entrada.situacao}. Prazo: {anterior['prazoData'] or 'sem data'} → {valores['prazoData'] or 'sem data'}."
        else:
            valores = {
                **valores,
                **metadados(contexto),
                "empresaId": empresaId,
                "autorNome": contexto.nome,
            }
            atividadeId = valores["id"]
            repositorio.inserir(conexao, "crm_atividade", valores)
            descricao = (
                f"Atividade criada: {entrada.titulo}. Situação: {entrada.situacao}."
            )
        registrarEvento(conexao, empresaId, "atividade", descricao, contexto)
        return repositorio.consultar(
            conexao,
            "SELECT * FROM crm_atividade WHERE id=:id AND organizationId=:org",
            {"id": atividadeId, "org": contexto.organizationId},
        )[0]


def listarRelacionados(
    tipo: str,
    busca: str,
    pagina: int,
    tamanho: int,
    contexto: ContextoLocal,
    situacao: str = "",
    prazo: str = "",
    dataReferencia: date | None = None,
    tipoAtividade: str = "",
    responsavel: str = "",
) -> dict:
    tabela = "crm_contato" if tipo == "contatos" else "crm_atividade"
    campo = "r.nomeNormalizado" if tipo == "contatos" else "r.titulo"
    parametros = {
        "org": contexto.organizationId,
        "busca": f"%{normalizarTexto(busca) if tipo == 'contatos' else busca}%",
        "limite": tamanho,
        "inicio": (pagina - 1) * tamanho,
    }
    filtroTelefone = ""
    if tipo == "contatos":
        digitos = re.sub(r"\D", "", busca)
        if len(digitos) in (10, 11) or (
            len(digitos) in (12, 13) and digitos.startswith("55")
        ):
            digitos = normalizarTelefone(busca)
        parametros.update({"telefone": f"%{digitos}%", "temTelefone": bool(digitos)})
        filtroTelefone = " OR (:temTelefone AND r.telefoneNormalizado LIKE :telefone)"
    filtro = f"r.organizationId=:org AND e.organizationId=:org AND ({campo} LIKE :busca OR e.nomeNormalizado LIKE :busca{filtroTelefone})"
    if tipo == "atividades":
        if tipoAtividade:
            filtro += " AND r.tipo=:tipo"
            parametros["tipo"] = tipoAtividade
        if responsavel:
            filtro += " AND r.responsavel LIKE :responsavel"
            parametros["responsavel"] = f"%{responsavel.strip()}%"
        if situacao:
            filtro += " AND r.situacao=:situacao"
            parametros["situacao"] = situacao
        if prazo:
            if dataReferencia is None:
                raise ErroCrm("Informe a data de referência para filtrar os prazos.")
            parametros["referencia"] = dataReferencia.isoformat()
            if prazo == "vencidos":
                filtro += " AND r.situacao='pendente' AND r.prazoData<:referencia"
            elif prazo == "hoje":
                filtro += " AND r.situacao='pendente' AND r.prazoData=:referencia"
            elif prazo == "proximos":
                filtro += " AND r.situacao='pendente' AND r.prazoData>:referencia"
            elif prazo == "semData":
                filtro += " AND r.situacao='pendente' AND r.prazoData IS NULL"
    with repositorio.transacao() as conexao:
        origem = (
            f"FROM {tabela} r JOIN crm_empresa e ON e.id=r.empresaId WHERE {filtro}"
        )
        total = repositorio.consultar(
            conexao, f"SELECT count(*) AS total {origem}", parametros
        )[0]["total"]
        itens = repositorio.consultar(
            conexao,
            f"SELECT r.*,e.nome AS empresaNome {origem} ORDER BY r.createdAt DESC,r.id DESC LIMIT :limite OFFSET :inicio",
            parametros,
        )
        return {"itens": itens, "total": total, "pagina": pagina, "tamanho": tamanho}


def resolverEmpresaDaOrigem(
    conexao: Connection,
    origem: dict,
    empresaId: str | None,
    contexto: ContextoLocal,
    confirmarTelefoneCompartilhado: bool,
) -> str:
    if empresaId:
        return repositorio.buscarEmpresa(conexao, empresaId, contexto)["id"]
    try:
        entrada = EmpresaEntrada(
            nome=origem["company_name"],
            telefone=origem["phone"] or "",
            confirmarTelefoneCompartilhado=confirmarTelefoneCompartilhado,
            segmento=origem["segmento"] or origem["category"] or "",
            cidade=origem["city"] or "",
            uf=origem["state"] or "",
            site=origem["website"] or "",
            urlMaps=origem["maps_url"] or "",
            responsavel=origem["prospectador"] or contexto.nome,
        )
    except ValueError as erro:
        raise ErroCrm(
            "O lead contém dados inválidos. Corrija o cadastro ou vincule a uma empresa existente."
        ) from erro
    return adicionarEmpresa(conexao, entrada, contexto)["id"]


def converterSelecionado(
    selectedId: int,
    empresaId: str | None,
    contexto: ContextoLocal,
    confirmarTelefoneCompartilhado: bool,
) -> dict:
    with repositorio.transacao(bloquearEscrita=True) as conexao:
        parametros = {"id": selectedId, "org": contexto.organizationId}
        selecionados = repositorio.consultar(
            conexao, "SELECT * FROM selectedlead WHERE id=:id", parametros
        )
        if not selecionados:
            raise ErroCrm("Lead selecionado não encontrado.", "NAO_ENCONTRADO", 404)
        origens = repositorio.consultar(
            conexao,
            "SELECT empresaId FROM crm_origem_selecionada WHERE selectedId=:id AND organizationId=:org",
            parametros,
        )
        if origens:
            return {"empresaId": origens[0]["empresaId"], "jaVinculado": True}
        selecionado = selecionados[0]
        empresaId = resolverEmpresaDaOrigem(
            conexao, selecionado, empresaId, contexto, confirmarTelefoneCompartilhado
        )
        repositorio.inserir(
            conexao,
            "crm_origem_selecionada",
            {
                "selectedId": selectedId,
                "empresaId": empresaId,
                "organizationId": contexto.organizationId,
                "nomeOriginal": selecionado["company_name"],
                "createdBy": contexto.actorId,
                "createdAt": agoraUtc(),
            },
        )
        registrarEvento(
            conexao,
            empresaId,
            "origem",
            f"Lead selecionado #{selectedId} vinculado ao CRM, sem registrar abordagem.",
            contexto,
        )
        return {"empresaId": empresaId, "jaVinculado": False}


def converterLeadHistorico(
    historicoId: int,
    leadId: int,
    empresaId: str | None,
    contexto: ContextoLocal,
    confirmarTelefoneCompartilhado: bool,
) -> dict:
    with repositorio.transacao(bloquearEscrita=True) as conexao:
        parametros = {
            "historicoId": historicoId,
            "leadId": leadId,
            "organizationId": contexto.organizationId,
        }
        resultados = repositorio.consultar(
            conexao,
            """SELECT l.company_name,l.phone,l.category,l.website,l.maps_url,
                h.keyword AS segmento,h.city,h.state,h.prospectador,h.created_at AS historicoCriadoEm
            FROM lead l JOIN searchhistory h ON h.id=l.search_history_id
            WHERE h.id=:historicoId AND l.id=:leadId""",
            parametros,
        )
        if not resultados:
            raise ErroCrm("Lead do histórico não encontrado.", "NAO_ENCONTRADO", 404)
        origem = resultados[0]
        parametros["historicoCriadoEm"] = origem["historicoCriadoEm"]
        vinculos = repositorio.consultar(
            conexao,
            """SELECT empresaId FROM crm_origem_historico
            WHERE historicoId=:historicoId AND leadId=:leadId
            AND historicoCriadoEm=:historicoCriadoEm AND organizationId=:organizationId""",
            parametros,
        )
        if vinculos:
            return {"empresaId": vinculos[0]["empresaId"], "jaVinculado": True}

        empresaId = resolverEmpresaDaOrigem(
            conexao, origem, empresaId, contexto, confirmarTelefoneCompartilhado
        )
        repositorio.inserir(
            conexao,
            "crm_origem_historico",
            {
                **parametros,
                "id": str(uuid4()),
                "empresaId": empresaId,
                "nomeOriginal": origem["company_name"],
                "urlMapsOriginal": origem["maps_url"] or "",
                "createdBy": contexto.actorId,
                "createdAt": agoraUtc(),
            },
        )
        registrarEvento(
            conexao,
            empresaId,
            "origem",
            f"Lead #{leadId} da prospecção #{historicoId} vinculado ao CRM, sem registrar abordagem.",
            contexto,
        )
        return {"empresaId": empresaId, "jaVinculado": False}
