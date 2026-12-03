import os
from uuid import uuid4

import pytest
from fastapi import HTTPException


def test_distribuicao_e_revogacao_no_kanban(monkeypatch):
    dsn = os.environ.get("CRM_TESTE_POSTGRES_DSN")
    if not dsn:
        pytest.skip("Informe a conexão de um PostgreSQL de testes com as migrations aplicadas.")
    monkeypatch.setenv("CRM_POSTGRES_DSN", dsn)
    from backend.services import tarefas
    from backend.services.identidade import conectar

    org = "ensaio-" + str(uuid4())
    def membro(banco, cargo, setor):
        return banco.execute("""
            INSERT INTO comercial.membro ("organizationId",email,nome,cargo,"equipeId")
            VALUES (%s,%s,%s,%s,%s) RETURNING *
        """, (org, str(uuid4()) + "@example.invalid", cargo, cargo, setor)).fetchone()

    with conectar() as banco:
        gestor = membro(banco, "gerenteComercial", "comercial")
        assessor = membro(banco, "assessorComercial", "comercial")
        marketing = membro(banco, "assessorMarketing", "marketing")
    try:
        dados = dict(responsavelId=assessor["id"],empresaId=None,titulo="Retorno",descricao="",prazoData=None)
        with pytest.raises(HTTPException) as erro:
            tarefas.criarTarefa(gestor,{**dados,"responsavelId":marketing["id"]})
        assert erro.value.status_code == 403
        tarefa = tarefas.criarTarefa(gestor,dados)
        assert tarefas.listarTarefas(assessor,1,25,None)["total"] == 1
        assert tarefas.listarTarefas(marketing,1,25,None)["total"] == 0
        edicao = {"versao":1,"situacao":"concluida","responsavelId":None}
        with conectar() as banco:
            banco.execute("""
                INSERT INTO comercial.concessao ("organizationId","tipoRecurso","recursoId","membroId",permissao)
                VALUES (%s,'tarefa',%s,%s,'leitura')
            """,(org,tarefa["id"],marketing["id"]))
        assert tarefas.listarTarefas(marketing,1,25,None)["total"] == 1
        with pytest.raises(HTTPException) as erro:
            tarefas.alterarTarefa(marketing,tarefa["id"],edicao)
        assert erro.value.status_code == 403
        with conectar() as banco:
            banco.execute('UPDATE comercial.concessao SET permissao=%s WHERE "organizationId"=%s',('edicao',org))
        assert tarefas.alterarTarefa(marketing,tarefa["id"],edicao)["versao"] == 2
        with pytest.raises(HTTPException) as erro:
            tarefas.alterarTarefa(assessor,tarefa["id"],edicao)
        assert erro.value.status_code == 409
        with conectar() as banco:
            banco.execute('UPDATE comercial.concessao SET "revogadaEm"=now() WHERE "organizationId"=%s',(org,))
            banco.execute("UPDATE comercial.membro SET ativo=false WHERE id=%s",(assessor["id"],))
        assert tarefas.listarTarefas(marketing,1,25,None)["total"] == 0
        with pytest.raises(HTTPException) as erro:
            tarefas.listarTarefas(assessor,1,25,None)
        assert erro.value.status_code == 403
    finally:
        with conectar() as banco:
            for tabela in ("auditoria","concessao","tarefa","membro"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE "organizationId"=%s',(org,))
