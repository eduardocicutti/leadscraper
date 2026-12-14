from contextlib import contextmanager
from uuid import UUID, uuid4

from fastapi import HTTPException

from backend.services.identidade import auditar, conectar


# O assessor pode criar uma tarefa para si. Distribuição para outra pessoa exige gestão.
ESCOPO_GESTAO = """
    (gestor.id = responsavel.id
     OR gestor.cargo = 'presidente'
     OR (lower(btrim(gestor."equipeId")) = lower(btrim(responsavel."equipeId")) AND (
         (gestor.cargo IN ('diretorComercial', 'diretorComercialMarketing') AND responsavel.cargo IN
             ('gerenteComercial', 'gerenteMarketing', 'assessor', 'assessorComercial', 'assessorMarketing'))
         OR (gestor.cargo = 'gerenteComercial' AND responsavel.cargo IN ('assessor', 'assessorComercial'))
         OR (gestor.cargo = 'gerenteMarketing' AND responsavel.cargo IN ('assessor', 'assessorMarketing')))))
"""

CONSULTA_QUADRO = f"""
    SELECT tarefa.id, tarefa.titulo, tarefa.descricao, tarefa.situacao, tarefa."prazoData",
           tarefa.versao, tarefa."responsavelId", responsavel.nome AS "responsavelNome",
           tarefa."empresaId",
           ({ESCOPO_GESTAO} OR acesso.editar) AS "podeEditar",
           ({ESCOPO_GESTAO} AND gestor.cargo IN ('gerenteComercial','gerenteMarketing',
               'diretorComercial','diretorComercialMarketing','presidente')) AS "podeAtribuir"
    FROM comercial.tarefa AS tarefa
    JOIN comercial.membro AS responsavel ON responsavel.id = tarefa."responsavelId"
    JOIN comercial.membro AS gestor ON gestor.id = %s AND gestor.ativo
        AND gestor."organizationId" = tarefa."organizationId"
    CROSS JOIN LATERAL (
        SELECT count(*) > 0 AS ler,
               coalesce(bool_or(concessao.permissao = 'edicao'), false) AS editar
        FROM comercial.concessao AS concessao
        WHERE concessao."organizationId" = tarefa."organizationId"
          AND concessao."tipoRecurso" = 'tarefa' AND concessao."recursoId" = tarefa.id
          AND concessao."membroId" = gestor.id AND concessao."revogadaEm" IS NULL
          AND (concessao."expiraEm" IS NULL OR concessao."expiraEm" > statement_timestamp())
    ) AS acesso
    WHERE ({ESCOPO_GESTAO} OR acesso.ler)
"""


@contextmanager
def conexaoAtiva(membro: dict):
    with conectar() as conexao:
        with conexao.transaction():
            ativo = conexao.execute(
                'SELECT id FROM comercial.membro WHERE id=%s AND "organizationId"=%s AND ativo FOR SHARE',
                (membro["id"], membro["organizationId"])
            ).fetchone()
            if not ativo:
                raise HTTPException(403, "O acesso do membro foi revogado.")
            yield conexao


def listarResponsaveis(membro: dict) -> list[dict]:
    with conexaoAtiva(membro) as conexao:
        return conexao.execute(f"""
            SELECT responsavel.id, responsavel.nome
            FROM comercial.membro gestor JOIN comercial.membro responsavel
              ON gestor."organizationId" = responsavel."organizationId"
            WHERE gestor.id=%s AND responsavel.ativo AND {ESCOPO_GESTAO}
            ORDER BY responsavel.nome, responsavel.id
        """, (membro["id"],)).fetchall()


def conferirResponsavel(conexao, membro: dict, responsavelId: UUID) -> None:
    permitido = conexao.execute(f"""
        SELECT responsavel.id FROM comercial.membro gestor JOIN comercial.membro responsavel
          ON gestor."organizationId" = responsavel."organizationId"
        WHERE gestor.id=%s AND responsavel.id=%s AND responsavel.ativo AND {ESCOPO_GESTAO}
        FOR SHARE OF responsavel
    """, (membro["id"], responsavelId)).fetchone()
    if not permitido:
        raise HTTPException(403, "Você não pode atribuir tarefas a esse membro.")


def listarTarefas(membro: dict, pagina: int, tamanho: int, situacao: str | None) -> dict:
    filtro = " AND tarefa.situacao=%s" if situacao else ""
    parametros = (membro["id"], situacao) if situacao else (membro["id"],)
    with conexaoAtiva(membro) as conexao:
        consulta = CONSULTA_QUADRO + filtro
        total = conexao.execute("SELECT count(*) AS total FROM (" + consulta + ") quadro", parametros).fetchone()["total"]
        itens = conexao.execute(consulta + ' ORDER BY tarefa."prazoData" NULLS LAST, tarefa.id LIMIT %s OFFSET %s',
                                (*parametros, tamanho, (pagina - 1) * tamanho)).fetchall()
    return {"itens": itens, "total": total, "pagina": pagina, "tamanhoPagina": tamanho}


def obterTarefa(conexao, membro: dict, tarefaId: UUID, bloquear: bool = False) -> dict:
    consulta = CONSULTA_QUADRO + " AND tarefa.id=%s"
    if bloquear:
        consulta += " FOR UPDATE OF tarefa"
    tarefa = conexao.execute(consulta, (membro["id"], tarefaId)).fetchone()
    if not tarefa:
        raise HTTPException(404, "Tarefa não encontrada.")
    return tarefa


def criarTarefa(membro: dict, entrada: dict) -> dict:
    with conexaoAtiva(membro) as conexao:
        conferirResponsavel(conexao, membro, entrada["responsavelId"])
        if entrada["empresaId"]:
            empresa = conexao.execute("""
                SELECT empresa.id FROM comercial.crm_empresa empresa JOIN comercial.membro gestor
                  ON gestor."organizationId" = empresa."organizationId"
                WHERE empresa.id=%s AND gestor.id=%s AND gestor.cargo='presidente'
            """, (entrada["empresaId"], membro["id"])).fetchone()
            if not empresa:
                raise HTTPException(403, "Sem autorização para vincular essa empresa.")
        tarefaId = uuid4()
        conexao.execute("""
            INSERT INTO comercial.tarefa (id,"organizationId","responsavelId","autorId",
                                         "empresaId",titulo,descricao,"prazoData")
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
        """, (tarefaId, membro["organizationId"], entrada["responsavelId"], membro["id"],
              entrada["empresaId"], entrada["titulo"], entrada["descricao"], entrada["prazoData"]))
        auditar(conexao, membro, "criarTarefa", tarefaId)
        return obterTarefa(conexao, membro, tarefaId)


def alterarTarefa(membro: dict, tarefaId: UUID, entrada: dict) -> dict:
    with conexaoAtiva(membro) as conexao:
        tarefa = obterTarefa(conexao, membro, tarefaId, bloquear=True)
        if not tarefa["podeEditar"] or (entrada["responsavelId"] and not tarefa["podeAtribuir"]):
            raise HTTPException(403, "Sem autorização para essa alteração.")
        if entrada["versao"] != tarefa["versao"]:
            raise HTTPException(409, "A tarefa mudou. Atualize o quadro antes de tentar novamente.")
        if entrada["responsavelId"]:
            conferirResponsavel(conexao, membro, entrada["responsavelId"])
        conexao.execute("""
            UPDATE comercial.tarefa SET situacao=coalesce(%s,situacao),
                   "responsavelId"=coalesce(%s,"responsavelId"), versao=versao+1
            WHERE id=%s
        """, (entrada["situacao"], entrada["responsavelId"], tarefaId))
        auditar(conexao, membro, "alterarTarefa", tarefaId)
        return obterTarefa(conexao, membro, tarefaId)
