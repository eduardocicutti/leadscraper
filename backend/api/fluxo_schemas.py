from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field

from backend.api.crm_schemas import DataIso, EntradaCrm, VersaoEditavel

Etapa = Literal["contato", "diagnostico", "proposta", "negociacao", "ganho", "perdido"]
TipoProjeto = Literal["entrega", "prospeccao"]
Titulo = Annotated[str, Field(min_length=1, max_length=200)]
NomeResponsavel = Annotated[str, Field(min_length=1, max_length=100)]
Centavos = Annotated[int, Field(ge=0, le=9_007_199_254_740_991, strict=True)]


class OportunidadeEntrada(EntradaCrm):
    empresaId: UUID
    titulo: Titulo
    responsavel: NomeResponsavel
    valorCentavos: Centavos | None = None
    versaoLead: VersaoEditavel | None = None


class OportunidadeEdicao(EntradaCrm):
    version: VersaoEditavel
    etapa: Etapa
    valorCentavos: Centavos | None = None
    dataFechamento: DataIso | None = None
    motivoPerda: str = Field(default="", max_length=1000)


class ProjetoEntrada(EntradaCrm):
    empresaId: UUID
    oportunidadeId: UUID | None = None
    nome: Titulo
    tipoProjeto: TipoProjeto
    escopo: str = Field(min_length=1, max_length=3000)
    responsavel: NomeResponsavel
    prazoData: DataIso | None = None


class ProjetoEdicao(EntradaCrm):
    version: VersaoEditavel
    situacao: Literal["planejado","em_andamento","concluido","cancelado"]
    prazoData: DataIso | None = None


class MarcoEntrada(EntradaCrm):
    titulo: Titulo
    prazoData: DataIso | None = None


class MarcoEdicao(EntradaCrm):
    version: VersaoEditavel
    situacao: Literal["pendente","concluido"]
class VinculoProjetoEntrada(EntradaCrm):
    tipo: Literal["empresa","atividade","busca"]
    registroId: str = Field(min_length=1, max_length=100)
