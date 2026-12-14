import os
from uuid import uuid4

from backend.api.limite_importacao import LimiteImportacao

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from backend.api.agentes import rotas as rotasAgentes
from backend.api.templates import rotas as rotasTemplates
from backend.api.carteira import rotas as rotasCarteira
from backend.api.documentos import rotasDocumentos
from backend.api.identidade import membroAtual, rotas as rotasIdentidade
from backend.api.tarefas import rotas as rotasTarefas
from backend.services.identidade import ErroIdentidade


def respostaErro(status: int, codigo: str, mensagem: str, campos=None) -> JSONResponse:
    return JSONResponse(status_code=status, content={
        "code": codigo, "message": mensagem, "fieldErrors": campos or {},
        "correlationId": str(uuid4()),
    })


def criarPlataforma() -> FastAPI:
    plataforma = FastAPI(title="Plataforma Comercial")
    origens = [origem.strip() for origem in os.getenv("CRM_ORIGENS_WEB", "").split(",") if origem.strip()]
    if "*" in origens:
        raise ValueError("Configure os endereços individuais da interface em CRM_ORIGENS_WEB.")
    plataforma.add_middleware(
        CORSMiddleware, allow_origins=origens,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )
    plataforma.add_middleware(LimiteImportacao)
    plataforma.include_router(rotasAgentes)
    plataforma.include_router(rotasIdentidade)
    plataforma.include_router(rotasDocumentos(membroAtual))
    plataforma.include_router(rotasTarefas)
    plataforma.include_router(rotasCarteira)
    plataforma.include_router(rotasTemplates)

    @plataforma.get("/health", include_in_schema=False)
    def verificarAplicacao():
        return {"status": "ok"}

    @plataforma.exception_handler(ErroIdentidade)
    async def erroIdentidade(pedido: Request, erro: ErroIdentidade):
        return respostaErro(erro.status, erro.code, erro.message, erro.fieldErrors)

    @plataforma.exception_handler(RequestValidationError)
    async def erroValidacao(pedido: Request, erro: RequestValidationError):
        campos = {".".join(map(str, item["loc"][1:])): item["msg"] for item in erro.errors()}
        return respostaErro(422, "VALIDACAO", "Confira os campos informados.", campos)

    @plataforma.exception_handler(HTTPException)
    async def erroHttp(pedido: Request, erro: HTTPException):
        if isinstance(erro.detail, dict):
            return respostaErro(erro.status_code, erro.detail.get("code", "HTTP"),
                                erro.detail.get("message", "Falha na operação."), erro.detail.get("fieldErrors"))
        return respostaErro(erro.status_code, "HTTP", str(erro.detail))

    return plataforma
