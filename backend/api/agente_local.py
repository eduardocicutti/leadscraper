from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from backend.adapters.conexao_agente import FalhaPlataforma

rotas = APIRouter(prefix="/api/v1/agente-local", tags=["Agente local"])


class Pareamento(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    codigo: str = Field(min_length=1, max_length=128)
    nome: str = Field(min_length=1, max_length=100)


def executar(operacao, *args):
    try:
        return operacao(*args)
    except ValueError as erro:
        raise HTTPException(400, str(erro)) from None
    except FalhaPlataforma as erro:
        raise HTTPException(erro.status, str(erro)) from None
    except OSError:
        raise HTTPException(503, "Confira a conexão com a plataforma e a disponibilidade da proteção de credenciais do Windows.") from None


@rotas.get("")
def diagnostico(pedido: Request):
    return pedido.app.state.agenteLocal.diagnostico()


@rotas.post("/parear")
def parear(entrada: Pareamento, pedido: Request):
    return executar(pedido.app.state.agenteLocal.parear, entrada.codigo, entrada.nome)


@rotas.post("/desconectar")
def desconectar(pedido: Request):
    return executar(pedido.app.state.agenteLocal.desconectar)
