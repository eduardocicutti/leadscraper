from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

from backend.api.identidade import membroAtual
from backend.services import tarefas as servico

rotas = APIRouter(prefix="/api/v1/tarefas", tags=["Quadro compartilhado"])
Membro = Annotated[dict, Depends(membroAtual)]
Situacao = Literal["pendente", "concluida", "cancelada"]


class NovaTarefa(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    titulo: str = Field(min_length=1, max_length=160)
    descricao: str = Field(default="", max_length=2000)
    empresaId: UUID | None = None
    responsavelId: UUID
    prazoData: date | None = None


class AlteracaoTarefa(BaseModel):
    model_config = ConfigDict(extra="forbid")
    versao: StrictInt = Field(ge=1)
    responsavelId: UUID | None = None
    situacao: Situacao | None = None

    @model_validator(mode="after")
    def conferirAlteracoes(self):
        if self.situacao is None and self.responsavelId is None:
            raise ValueError("Informe a nova situação ou o responsável.")
        return self


@rotas.get("/responsaveis")
def responsaveis(membro: Membro):
    return servico.listarResponsaveis(membro)


@rotas.get("")
def quadro(membro: Membro, pagina: Annotated[int, Query(ge=1, le=1_000_000)] = 1,
           tamanhoPagina: Annotated[int, Query(ge=1, le=100)] = 25, situacao: Situacao | None = None):
    return servico.listarTarefas(membro, pagina, tamanhoPagina, situacao)


@rotas.post("", status_code=201)
def criar(entrada: NovaTarefa, membro: Membro):
    return servico.criarTarefa(membro, entrada.model_dump())


@rotas.patch("/{tarefaId}")
def alterar(tarefaId: UUID, entrada: AlteracaoTarefa, membro: Membro):
    return servico.alterarTarefa(membro, tarefaId, entrada.model_dump())
