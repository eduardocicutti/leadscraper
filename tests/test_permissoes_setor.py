import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.api.identidade import membroAtual
from backend.api.plataforma import criarPlataforma
from backend.services.identidade import conectar


@pytest.fixture
def equipeCorporativa(monkeypatch):
    dsn = os.getenv("CRM_TESTE_POSTGRES_DSN")
    if not dsn:
        pytest.skip("Requer PostgreSQL temporário com as migrations aplicadas.")
    monkeypatch.setenv("CRM_POSTGRES_DSN", dsn)
    organizacao = str(uuid4())
    outraOrganizacao = str(uuid4())
    empresa = uuid4()

    with conectar() as banco:
        def cadastrar(cargo, setor, ativo=True, org=organizacao):
            return banco.execute('''INSERT INTO comercial.membro ("organizationId",email,nome,cargo,"equipeId",ativo)
                VALUES (%s,%s,%s,%s,%s,%s) RETURNING *''',
                (org,f"{uuid4()}@example.invalid",cargo,cargo,setor,ativo)).fetchone()

        pessoas = {
            "presidente": cadastrar("presidente","comercial"),
            "diretor": cadastrar("diretorComercial","Comercial"),
            "diretorLegado": cadastrar("diretorComercialMarketing","marketing"),
            "gerente": cadastrar("gerenteComercial","comercial"),
            "assessor": cadastrar("assessor","comercial"),
            "marketing": cadastrar("assessorMarketing","marketing"),
            "inativo": cadastrar("assessor","comercial",False),
            "externo": cadastrar("assessor","comercial",org=outraOrganizacao),
        }
        banco.execute('''INSERT INTO comercial.crm_empresa
            (id,"organizationId",nome,"nomeNormalizado",responsavel,"createdBy","updatedBy","createdAt","updatedAt")
            VALUES (%s,%s,'Cliente','cliente',%s,'teste','teste',now(),now())''',
            (empresa,organizacao,str(pessoas["assessor"]["id"])))
        tarefas = {}
        for pessoa in ("assessor","marketing","externo"):
            dono = pessoas[pessoa]
            tarefas[pessoa] = str(banco.execute('''INSERT INTO comercial.tarefa
                (id,"organizationId","responsavelId","autorId",titulo) VALUES (%s,%s,%s,%s,%s) RETURNING id''',
                (uuid4(),dono["organizationId"],dono["id"],dono["id"],pessoa)).fetchone()["id"])

    aplicativo = criarPlataforma()

    def entrar(pessoa):
        aplicativo.dependency_overrides[membroAtual] = lambda: pessoas[pessoa]

    try:
        with TestClient(aplicativo) as cliente:
            yield cliente, entrar, pessoas, tarefas, empresa
    finally:
        with conectar() as banco:
            for tabela in ("auditoria","concessao","tarefa","projeto","crm_evento","crm_empresa","membro"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE "organizationId" IN (%s,%s)',
                              (organizacao,outraOrganizacao))


def test_cargos_e_compartilhamentos_limitados_ao_setor(equipeCorporativa):
    cliente, entrar, pessoas, tarefas, _ = equipeCorporativa
    rota = "/api/v1"
    pessoaId = {chave: str(membro["id"]) for chave,membro in pessoas.items()}
    dados = {"tipoRecurso":"tarefa","recursoId":tarefas["assessor"],"membroId":pessoaId["gerente"],"permissao":"leitura"}

    entrar("presidente")
    proprio = rota+"/membros/"+pessoaId["presidente"]
    assert cliente.patch(proprio,json={"acumulaDiretoriaComercial":True}).json()["acumulaDiretoriaComercial"]
    propriaConta = next(p for p in cliente.get(rota+"/membros").json() if p["id"]==pessoaId["presidente"])
    assert propriaConta["cargo"]=="presidente" and propriaConta["acumulaDiretoriaComercial"] is True
    assert cliente.patch(proprio,json={"cargo":"assessor","acumulaDiretoriaComercial":True}).status_code==403
    assert cliente.patch(rota+"/membros/"+pessoaId["diretor"],json={"acumulaDiretoriaComercial":True}).status_code==422
    concessaoPresidente = cliente.post(rota+"/concessoes",json={**dados,"membroId":pessoaId["marketing"]})
    assert concessaoPresidente.status_code==201, concessaoPresidente.text

    entrar("diretor")
    diretorio = cliente.get(rota+"/membros").json()
    assert {p["id"] for p in diretorio}=={pessoaId[p] for p in ("presidente","diretor","gerente","assessor","inativo")}
    recursos = cliente.get(rota+"/concessoes/recursos",params={"tipo":"tarefa"}).json()
    assert recursos==[{"id":tarefas["assessor"],"nome":"assessor"}]
    for destinatario in ("marketing","externo","diretor","presidente","inativo"):
        assert cliente.post(rota+"/concessoes",json={**dados,"membroId":pessoaId[destinatario]}).status_code==404
    for recurso in ("marketing","externo"):
        assert cliente.post(rota+"/concessoes",json={**dados,"recursoId":tarefas[recurso]}).status_code==404
    assert cliente.patch(rota+"/membros/"+pessoaId["gerente"],json={"cargo":"diretorComercial"}).status_code==403
    assert cliente.delete(rota+"/concessoes/"+concessaoPresidente.json()["id"]).status_code==404

    concedida = cliente.post(rota+"/concessoes",json=dados)
    assert concedida.status_code==201, concedida.text
    acessos = cliente.get(rota+"/concessoes").json()
    assert [acesso["id"] for acesso in acessos]==[concedida.json()["id"]]
    assert acessos[0]["recursoNome"]=="assessor"
    assert cliente.delete(rota+"/concessoes/"+acessos[0]["id"]).status_code==204
    assert cliente.get(rota+"/concessoes").json()==[]

    entrar("gerente")
    assert cliente.post(rota+"/concessoes",json=dados).status_code==403
    entrar("diretorLegado")
    assert cliente.post(rota+"/concessoes",json={**dados,"membroId":pessoaId["marketing"]}).status_code==404


def test_responsavel_por_projeto_pode_ser_de_outro_setor(equipeCorporativa):
    cliente, entrar, pessoas, _, empresa = equipeCorporativa
    rota = "/api/v1/crm/projetos"
    pessoaId = {chave: str(membro["id"]) for chave,membro in pessoas.items()}
    entrar("assessor")
    elegiveis = cliente.get(rota+"/responsaveis").json()
    assert {p["id"] for p in elegiveis}=={pessoaId[p] for p in pessoas if p not in ("inativo","externo")}
    dados = {"empresaId":str(empresa),"tipoProjeto":"prospeccao","nome":"Projeto entre setores","escopo":"Prospecção"}
    for pessoa in ("externo","inativo"):
        assert cliente.post(rota,json={**dados,"responsavel":pessoaId[pessoa]}).status_code==403
    criado = cliente.post(rota,json={**dados,"responsavel":pessoaId["marketing"]})
    assert criado.status_code==201, criado.text
    assert criado.json()["responsavelId"]==pessoaId["marketing"]
    assert cliente.get(rota).json()["total"]==1

    entrar("marketing")
    assert cliente.get(rota).json()["itens"][0]["id"]==criado.json()["id"]
    assert cliente.get("/api/v1/sessao").json()["cargo"]=="assessorMarketing"
    assert cliente.get("/api/v1/concessoes").status_code==403
    caminho = rota + "/" + criado.json()["id"]
    alteracao = {"version":criado.json()["version"],"situacao":"em_andamento","responsavelId":pessoaId["assessor"]}
    assert cliente.patch(caminho,json=alteracao).status_code == 403
    entrar("assessor")
    alterado = cliente.patch(caminho,json=alteracao)
    assert alterado.status_code == 200, alterado.text
    assert alterado.json()["responsavelId"] == pessoaId["assessor"]
    assert cliente.patch(caminho,json=alteracao).status_code == 409
