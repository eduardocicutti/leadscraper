from uuid import uuid4

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

# Inclui a representação base64 de 8 MiB e os metadados da importação.
LIMITE_REQUISICAO_ARQUIVO = 12 * 1024 * 1024


class LimiteImportacao:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if (scope["type"] != "http" or scope["method"] != "POST"
                or not (scope["path"].startswith("/api/v1/documentos/")
                        or scope["path"] in {"/planilhas/previa", "/selected-leads/import-spreadsheet"})):
            return await self.app(scope, receive, send)

        corpo = bytearray()
        while True:
            parte = await receive()
            if parte["type"] == "http.disconnect":
                return
            if len(corpo) + len(parte["body"]) > LIMITE_REQUISICAO_ARQUIVO:
                resposta = JSONResponse({"code": "ARQUIVO_GRANDE", "message": "Escolha um arquivo de até 8 MB.",
                                         "fieldErrors": {}, "correlationId": str(uuid4())}, status_code=413)
                return await resposta(scope, receive, send)
            corpo.extend(parte["body"])
            if not parte.get("more_body", False):
                break

        entregue = False
        async def receberCorpo():
            nonlocal entregue
            if entregue:
                return await receive()
            entregue = True
            return {"type": "http.request", "body": bytes(corpo), "more_body": False}

        await self.app(scope, receberCorpo, send)
