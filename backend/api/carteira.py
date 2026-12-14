from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import Field

from backend.api.identidade import Entrada, Membro
from backend.services import carteira

rotas = APIRouter(prefix="/api/v1/crm",tags=["Carteira corporativa"])
Etapa = Literal["contato","diagnostico","proposta","negociacao","ganho","perdido"]
TipoProjeto = Literal["prospeccao","entrega"]
Pagina = Annotated[int, Query(ge=1,le=1_000_000)]
Tamanho = Annotated[int, Query(ge=1,le=100)]
Titulo = Annotated[str,Field(min_length=1,max_length=180)]
Valor = Annotated[int,Field(strict=True,ge=0,le=9_007_199_254_740_991)]


class NovaOportunidade(Entrada):
    empresaId: UUID
    titulo: Titulo
    responsavel: UUID
    valorCentavos: Valor | None = None
    versaoLead: int | None = Field(default=None,ge=1)


class NovaEtapa(Entrada):
    version: int = Field(ge=1)
    etapa: Etapa
    valorCentavos: Valor | None = None
    dataFechamento: date | None = None
    motivoPerda: str | None = Field(default=None,max_length=2000)


class NovoProjeto(Entrada):
    empresaId: UUID
    oportunidadeId: UUID | None = None
    tipoProjeto: TipoProjeto
    nome: Titulo
    escopo: str = Field(min_length=1,max_length=4000)
    responsavel: UUID
    prazoData: date | None = None


class EdicaoProjeto(Entrada):
    version: int = Field(ge=1)
    situacao: Literal["planejado","em_andamento","concluido","cancelado"]
    prazoData: date | None = None
    responsavelId: UUID | None = None


class NovoMarco(Entrada):
    titulo: Titulo
    prazoData: date | None = None


class EdicaoMarco(Entrada):
    version: int = Field(ge=1)
    situacao: Literal["pendente","concluido"]


@rotas.get("/empresas")
def empresas(membro:Membro,pagina:Pagina=1,tamanhoPagina:Tamanho=25,busca:Annotated[str,Query(max_length=200)]=""):
    return carteira.listarEmpresas(membro,pagina,tamanhoPagina,busca)


@rotas.get("/oportunidades")
def oportunidades(membro:Membro,pagina:Pagina=1,tamanhoPagina:Tamanho=25,empresaId:UUID|None=None,etapa:Etapa|None=None):
    return carteira.listar(membro,"oportunidade",pagina,tamanhoPagina,empresaId,etapa)


@rotas.post("/oportunidades",status_code=201)
def criarOportunidade(entrada:NovaOportunidade,membro:Membro):
    return carteira.criarOportunidade(membro,entrada)


@rotas.patch("/oportunidades/{recursoId}")
def editarEtapa(recursoId:UUID,entrada:NovaEtapa,membro:Membro):
    return carteira.alterarEtapa(membro,recursoId,entrada)


@rotas.get("/projetos")
def projetos(membro:Membro,pagina:Pagina=1,tamanhoPagina:Tamanho=25,empresaId:UUID|None=None,tipoProjeto:TipoProjeto|None=None):
    return carteira.listar(membro,"projeto",pagina,tamanhoPagina,empresaId,tipoProjeto)


@rotas.post("/projetos",status_code=201)
def criarProjeto(entrada:NovoProjeto,membro:Membro):
    return carteira.criarProjeto(membro,entrada)


@rotas.get("/projetos/responsaveis")
def responsaveisProjeto(membro: Membro):
    return carteira.listarResponsaveisProjeto(membro)


@rotas.patch("/projetos/{projetoId}")
def editarProjeto(projetoId: UUID, entrada: EdicaoProjeto, membro: Membro):
    return carteira.atualizarProjeto(membro, projetoId, entrada)


@rotas.post("/projetos/{projetoId}/marcos",status_code=201)
def criarMarco(projetoId:UUID,entrada:NovoMarco,membro:Membro):
    return carteira.salvarMarco(membro,projetoId,entrada)


@rotas.patch("/projetos/{projetoId}/marcos/{marcoId}")
def atualizarMarco(projetoId:UUID,marcoId:UUID,entrada:EdicaoMarco,membro:Membro):
    return carteira.salvarMarco(membro,projetoId,entrada,marcoId)
class VinculoProjeto(Entrada):
    tipo: Literal["empresa", "atividade", "busca"]
    registroId: UUID


@rotas.post("/projetos/{projetoId}/vinculos")
def vincular(projetoId: UUID, entrada: VinculoProjeto, membro: Membro):
    return carteira.vincularRegistro(membro, projetoId, entrada)
