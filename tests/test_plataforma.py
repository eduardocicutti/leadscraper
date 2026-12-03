from fastapi.testclient import TestClient

from backend.api.plataforma import criarPlataforma


def test_app_compartilhado_isola_api_local(monkeypatch):
    monkeypatch.setenv("CRM_ORIGENS_WEB", "http://localhost:1420")
    with TestClient(criarPlataforma()) as cliente:
        for rota in ("/scrape", "/backup"):
            assert cliente.get(rota).status_code == 404
        resposta = cliente.get("/api/v1/tarefas", headers={"X-Operador-Local": "Presidente"})
        assert resposta.status_code == 401
        assert resposta.json()["correlationId"]
        for origem, permitida in (("http://localhost:1420", True), ("https://externo.invalid", False)):
            resposta = cliente.options("/api/v1/tarefas", headers={
                "Origin": origem, "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type",
            })
            assert (resposta.headers.get("access-control-allow-origin") == origem) == permitida
