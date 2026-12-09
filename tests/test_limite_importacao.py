from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from backend.api import limite_importacao


def test_limite_do_envio_em_partes(monkeypatch):
    monkeypatch.setattr(limite_importacao, "LIMITE_REQUISICAO_DOCUMENTO", 5)
    app = FastAPI()
    app.add_middleware(limite_importacao.LimiteImportacao)

    @app.post("/api/v1/documentos/teste")
    async def receber(pedido: Request):
        return len(await pedido.body())

    with TestClient(app) as cliente:
        assert cliente.post("/api/v1/documentos/teste", content=iter([b"abc", b"de"])).json() == 5
        resposta = cliente.post("/api/v1/documentos/teste", content=iter([b"abc", b"def"]))
        assert resposta.status_code == 413
        assert resposta.json()["code"] == "ARQUIVO_GRANDE"
