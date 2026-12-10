import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.api.identidade import membroAtual
from backend.api.plataforma import criarPlataforma
from backend.services.identidade import conectar


def test_pareamento_fila_e_retomada(monkeypatch):
    conexao = os.environ.get("CRM_TESTE_POSTGRES_DSN")
    if not conexao:
        pytest.skip("Informe o PostgreSQL de testes com as migrações da plataforma.")
    monkeypatch.setenv("CRM_POSTGRES_DSN",conexao)
    organizacao = "agentes-" + str(uuid4())
    with conectar() as banco:
        membros = [banco.execute("""INSERT INTO comercial.membro ("organizationId",email,nome,cargo,"equipeId")
            VALUES (%s,%s,'Teste','assessorComercial','comercial') RETURNING *""",
            (organizacao,str(uuid4())+"@example.invalid")).fetchone() for _ in range(2)]
    plataforma = criarPlataforma()
    cliente = TestClient(plataforma,base_url="http://localhost/api/v1/agentes/")
    def agirComo(indice):
        plataforma.dependency_overrides[membroAtual] = lambda: membros[indice]
    def parear():
        pedido = cliente.post("pareamentos").json()
        dados = dict(codigo=pedido["codigo"],nome="Notebook",versaoProtocolo=1)
        dispositivo = cliente.post("conectar",json=dados).json()
        assert cliente.post("conectar",json=dados).status_code == 403
        assert cliente.get("pareamentos/"+pedido["codigo"]).json()["dispositivoId"] == dispositivo["dispositivoId"]
        return dispositivo["dispositivoId"], pedido["provaNavegador"], {"Authorization":"Bearer "+dispositivo["credencial"]}
    try:
        agirComo(0)
        primeiro,prova,cabecalho = parear()
        segundo,outraProva,outroCabecalho = parear()
        dados = dict(dispositivoId=primeiro,provaNavegador=prova,chaveEnvio="primeira",
                     municipio="Viçosa",uf="MG",segmento="Restaurantes",quantidade=2)
        assert cliente.post("buscas",json={**dados,"provaNavegador":outraProva}).status_code == 403
        resposta = cliente.post("buscas",json=dados)
        assert resposta.status_code == 200, resposta.text
        buscaId = resposta.json()["id"]
        caminho = f"buscas/{buscaId}/"
        assert cliente.post("buscas",json=dados).json()["id"] == buscaId
        assert cliente.post("buscas",json={**dados,"quantidade":1}).status_code == 409
        agirComo(1)
        assert cliente.get("buscas").json()["itens"] == []
        assert cliente.get(caminho+"resultados").status_code == 404
        assert cliente.post(caminho+"cancelar").status_code == 404
        assert cliente.delete(f"dispositivos/{primeiro}").status_code == 404
        agirComo(0)
        assert cliente.post("claim",headers=outroCabecalho).json()["busca"] is None
        with ThreadPoolExecutor(max_workers=2) as threads:
            claims = list(threads.map(lambda _: cliente.post("claim",headers=cabecalho).json()["busca"],range(2)))
        assert sum(bool(busca) for busca in claims) == 1
        token = next(busca["fencingToken"] for busca in claims if busca)
        progresso = dict(fencingToken=token,processados=1,falhas=0)
        assert cliente.post(caminho+"heartbeat",json=progresso,headers=outroCabecalho).status_code == 409
        assert not cliente.post(caminho+"heartbeat",json=progresso,headers=cabecalho).json()["cancelamentoSolicitado"]
        lote = dict(fencingToken=token,chaveLote="lote1",itens=[dict(nome="Restaurante")])
        assert cliente.post(caminho+"lotes",json=lote,headers=cabecalho).status_code == 200
        with conectar() as banco:
            banco.execute("""UPDATE comercial.busca_agente SET "leaseAte"=now()-interval '1 second' WHERE id=%s""",(buscaId,))
        assert cliente.post(caminho+"lotes",json=lote,headers=cabecalho).status_code == 409
        novoToken = cliente.post("claim",headers=cabecalho).json()["busca"]["fencingToken"]
        assert novoToken > token
        assert cliente.post(caminho+"heartbeat",json=progresso,headers=cabecalho).status_code == 409
        lote["fencingToken"] = novoToken
        assert cliente.post(caminho+"lotes",json=lote,headers=cabecalho).status_code == 200
        assert cliente.post(caminho+"lotes",json={**lote,"itens":[dict(nome="Alterado")]},headers=cabecalho).status_code == 409
        assert cliente.get(caminho+"resultados").json()["itens"] == lote["itens"]
        assert cliente.post(caminho+"cancelar").json()["situacao"] == "cancelando"
        assert cliente.post(caminho+"heartbeat",json={**progresso,"fencingToken":novoToken},headers=cabecalho).json()["cancelamentoSolicitado"]
        assert cliente.post(caminho+"finalizar",json=dict(fencingToken=novoToken,situacao="cancelada"),headers=cabecalho).json()["situacao"] == "cancelada"
        assert cliente.post(caminho+"retomar",json={"provaNavegador":prova}).json()["situacao"] == "pendente"
        assert cliente.post("claim",headers=cabecalho).json()["busca"]["fencingToken"] > novoToken
        assert cliente.delete(f"dispositivos/{primeiro}").status_code == 200
        assert cliente.post("claim",headers=cabecalho).status_code == 401
        assert cliente.get("buscas").json()["itens"][0]["situacao"] == "cancelada"
        with conectar() as banco:
            banco.execute('UPDATE comercial.membro SET ativo=false WHERE id=%s',(membros[0]["id"],))
        assert cliente.post("claim",headers=outroCabecalho).status_code == 401
    finally:
        with conectar() as banco:
            dispositivos = 'SELECT id FROM comercial.dispositivo_agente WHERE "organizationId"=%s'
            buscas = 'SELECT id FROM comercial.busca_agente WHERE "dispositivoId" IN (' + dispositivos + ')'
            for tabela in ("resultado_agente","lote_agente"):
                banco.execute('DELETE FROM comercial.' + tabela + ' WHERE "buscaId" IN (' + buscas + ')',(organizacao,))
            banco.execute('DELETE FROM comercial.busca_agente WHERE "dispositivoId" IN (' + dispositivos + ')',(organizacao,))
            for tabela in ("pareamento_agente","dispositivo_agente","membro"):
                banco.execute('DELETE FROM comercial.' + tabela + ' WHERE "organizationId"=%s',(organizacao,))
