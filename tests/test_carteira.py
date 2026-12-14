import os
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from backend.api.identidade import membroAtual
from backend.api.plataforma import criarPlataforma
from backend.services.identidade import conectar


def test_percurso_corporativo_da_venda_ao_marco(monkeypatch):
    dsn = os.environ.get("CRM_TESTE_POSTGRES_DSN")
    if not dsn:
        pytest.skip("Requer PostgreSQL de homologação com as migrations aplicadas.")
    monkeypatch.setenv("CRM_POSTGRES_DSN", dsn)
    org, empresa, lead = str(uuid4()), uuid4(), uuid4()
    with conectar() as banco:
        membro = banco.execute('INSERT INTO comercial.membro ("organizationId",email,nome,cargo,"equipeId") VALUES (%s,%s,%s,%s,%s) RETURNING *',
                               (org, org+"@example.invalid","Gestora","presidente","comercial")).fetchone()
        banco.execute('INSERT INTO comercial.crm_empresa (id,"organizationId",nome,"nomeNormalizado",responsavel,"createdBy","updatedBy","createdAt","updatedAt") VALUES (%s,%s,%s,%s,%s,%s,%s,now(),now())',
                      (empresa,org,"Empresa fictícia","empresa ficticia",str(membro["id"]),"teste","teste"))
        banco.execute('INSERT INTO comercial.crm_lead (id,"empresaId","organizationId",situacao,"createdBy","updatedBy","createdAt","updatedAt") VALUES (%s,%s,%s,%s,%s,%s,now(),now())',
                      (lead,empresa,org,"qualificado","teste","teste"))
    aplicativo = criarPlataforma()
    aplicativo.dependency_overrides[membroAtual] = lambda: membro
    raiz = "/api/v1/crm"
    try:
        with TestClient(aplicativo) as cliente:
            def criar(recurso, campos):
                resposta = cliente.post(raiz+"/"+recurso,json=campos)
                assert resposta.status_code == 201, resposta.text
                return resposta.json()
            dados = dict(empresaId=str(empresa),titulo="Portal",responsavel=str(membro["id"]),versaoLead=1)
            venda = criar("oportunidades",dados)
            assert criar("oportunidades",dados)["id"] == venda["id"]
            ganho = cliente.patch(raiz+"/oportunidades/"+venda["id"],json=dict(version=1,etapa="ganho",valorCentavos=150000,dataFechamento="2026-12-03"))
            assert ganho.status_code == 200, ganho.text
            projeto = dict(nome="Portal",tipoProjeto="entrega",escopo="Entrega do portal",oportunidadeId=venda["id"],empresaId=str(empresa),responsavel=str(membro["id"]))
            entrega = criar("projetos",projeto)
            assert criar("projetos",projeto)["id"] == entrega["id"]
            caminhoProjeto = raiz+"/projetos/"+entrega["id"]
            atualizacao = {"version":entrega["version"],"situacao":"em_andamento","prazoData":"2026-12-20"}
            alterado = cliente.patch(caminhoProjeto,json=atualizacao)
            assert alterado.status_code == 200, alterado.text
            assert alterado.json()["situacao"] == "em_andamento"
            assert alterado.json()["prazoData"] == "2026-12-20"
            assert cliente.patch(caminhoProjeto,json=atualizacao).status_code == 409
            criar("projetos/"+entrega["id"]+"/marcos",dict(titulo="Aceite"))
            assert cliente.get(raiz+"/projetos").json()["itens"][0]["marcos"][0]["titulo"] == "Aceite"
            caminhoEntrega = raiz+"/projetos/"+entrega["id"]+"/vinculos"
            vinculo = {"tipo":"empresa","registroId":str(empresa)}
            assert cliente.post(caminhoEntrega,json=vinculo).status_code == 422
            projeto.update(tipoProjeto="prospeccao", oportunidadeId=None)
            prospeccao = criar("projetos",projeto)
            rota = raiz+"/projetos/"+prospeccao["id"]+"/vinculos"
            primeira = cliente.post(rota,json=vinculo)
            assert primeira.status_code == 200, primeira.text
            assert primeira.json()["vinculos"] == [{**vinculo,"nome":"Empresa fictícia"}]
            assert cliente.post(rota,json=vinculo).json()["version"] == primeira.json()["version"]
            with conectar() as banco:
                visitante = banco.execute('INSERT INTO comercial.membro ("organizationId",email,nome,cargo,"equipeId") VALUES (%s,%s,%s,%s,%s) RETURNING *',
                                          (org,"visitante-"+org+"@example.invalid","Visitante","assessorMarketing","marketing")).fetchone()
                tarefa = banco.execute('INSERT INTO comercial.tarefa (id,"organizationId","responsavelId","autorId",titulo) VALUES (%s,%s,%s,%s,%s) RETURNING id',
                                       (uuid4(), org, membro["id"], membro["id"], "Retorno")).fetchone()["id"]
                banco.execute('INSERT INTO comercial.concessao ("organizationId","tipoRecurso","recursoId","membroId",permissao) VALUES (%s,%s,%s,%s,%s)',
                              (org,"projeto",prospeccao["id"],visitante["id"],"edicao"))
                dispositivo = banco.execute('INSERT INTO comercial.dispositivo_agente ("organizationId","membroId",nome,credencial,"provaNavegador") VALUES (%s,%s,%s,%s,%s) RETURNING id',
                                            (org,membro["id"],"Notebook",org,org)).fetchone()["id"]
                busca = banco.execute('INSERT INTO comercial.busca_agente ("dispositivoId","chaveEnvio",segmento,municipio,uf,quantidade) VALUES (%s,%s,%s,%s,%s,1) RETURNING id',
                                      (dispositivo,org,"Padarias","Vitória","ES")).fetchone()["id"]
            buscaVinculada = {"tipo":"busca","registroId":str(busca)}
            resposta = cliente.post(rota,json=buscaVinculada)
            assert resposta.status_code == 200, resposta.text
            assert {**buscaVinculada,"nome":"Padarias · Vitória · ES"} in resposta.json()["vinculos"]
            assert cliente.post(rota,json=buscaVinculada).json()["version"] == resposta.json()["version"]
            tarefaVinculada = {"tipo":"atividade","registroId":str(tarefa)}
            assert cliente.post(rota,json=tarefaVinculada).status_code == 200
            aplicativo.dependency_overrides[membroAtual] = lambda: visitante
            visiveis = cliente.get(raiz+"/projetos").json()["itens"]
            assert len(visiveis) == 1 and visiveis[0]["vinculos"] == []
            assert cliente.post(rota,json=buscaVinculada).status_code == 404
            assert cliente.post(rota,json=tarefaVinculada).status_code == 404
            assert cliente.post(rota,json=vinculo).status_code == 404
    finally:
        with conectar() as banco:
            banco.execute('DELETE FROM comercial.marco WHERE "projetoId" IN (SELECT id FROM comercial.projeto WHERE "organizationId"=%s)',(org,))
            banco.execute('DELETE FROM comercial.projeto_busca WHERE "projetoId" IN (SELECT id FROM comercial.projeto WHERE "organizationId"=%s)',(org,))
            banco.execute('DELETE FROM comercial.busca_agente WHERE "dispositivoId" IN (SELECT id FROM comercial.dispositivo_agente WHERE "organizationId"=%s)',(org,))
            for tabela in ("dispositivo_agente","concessao","projeto","tarefa","oportunidade","crm_evento","crm_lead","crm_empresa","auditoria","membro"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE "organizationId"=%s',(org,))
