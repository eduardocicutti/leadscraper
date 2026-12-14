import pytest

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from backend.api import limite_importacao


@pytest.mark.parametrize("rota", ["/api/v1/documentos/teste", "/planilhas/previa", "/selected-leads/import-spreadsheet"])
def test_limite_do_envio_em_partes(monkeypatch, rota):
    monkeypatch.setattr(limite_importacao, "LIMITE_REQUISICAO_ARQUIVO", 5)
    app = FastAPI()
    app.add_middleware(limite_importacao.LimiteImportacao)

    @app.post(rota)
    async def receber(pedido: Request):
        return len(await pedido.body())

    with TestClient(app) as cliente:
        assert cliente.post(rota, content=iter([b"abc", b"de"])).json() == 5
        resposta = cliente.post(rota, content=iter([b"abc", b"def"]))
        assert resposta.status_code == 413
        assert resposta.json()["code"] == "ARQUIVO_GRANDE"
