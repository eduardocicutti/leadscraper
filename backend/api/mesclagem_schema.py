from typing import Literal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field


class MesclagemEntrada(BaseModel):
    model_config = ConfigDict(extra="forbid")
    origemId: UUID
    versaoOrigem: int = Field(ge=1)
    versaoDestino: int = Field(ge=1)
    camposDaOrigem: list[Literal["nome", "cnpj", "segmento", "cidade", "uf", "site", "urlMaps", "responsavel"]]
