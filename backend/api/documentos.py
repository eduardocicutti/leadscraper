from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from backend.services.arquivo_documento import LIMITE_BYTES
from backend.services.documentos import OrdemDocumentos, biblioteca


class MetadadosDocumento(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    descricao: str = Field(min_length=1,max_length=500)
    tipoDocumento: str = Field(min_length=1,max_length=120)
    participantes: list[UUID] = Field(min_length=1,max_length=100)


class EditarDocumento(MetadadosDocumento):
    nomeExibido: str = Field(min_length=1, max_length=240)
    revisaoMetadados: int = Field(ge=1, le=2_147_483_647)


class UploadDocumento(MetadadosDocumento):
    nomeOriginal: str = Field(min_length=1,max_length=240)
    nomeExibido: str | None = Field(default=None, min_length=1, max_length=240)
    conteudoBase64: str = Field(min_length=1,max_length=4*((LIMITE_BYTES+2)//3))
    chaveEnvio: UUID
    servicoPrestado: str | None = Field(default=None,min_length=1,max_length=180)
    ano: int | None = Field(default=None,ge=1000,le=9999)
    substituiId: UUID | None = None


def rotasDocumentos(identificar):
    rotas=APIRouter(prefix="/api/v1/documentos",tags=["Documentos"])
    Ator=Annotated[object,Depends(identificar)]
    Pagina=Annotated[int,Query(ge=1,le=1_000_000)]

    @rotas.get("/projetos")
    def projetos(ator:Ator,pagina:Pagina=1,busca:Annotated[str,Query(max_length=180)]=""):
        with biblioteca(ator) as dados:
            return dados.projetos(pagina,busca)

    @rotas.get("/projetos/{projetoId}")
    def pasta(projetoId: UUID, ator: Ator):
        with biblioteca(ator) as dados:
            return dados.pastaProjeto(dados.conferirProjeto(str(projetoId)))

    @rotas.get("/participantes")
    def participantes(ator:Ator):
        with biblioteca(ator) as dados:
            return dados.participantes()

    @rotas.get("/arquivos")
    def indice(
        ator: Ator,
        pagina: Pagina = 1,
        tamanho: Annotated[int, Query(ge=1, le=100)] = 25,
        busca: Annotated[str, Query(max_length=240)] = "",
        tipoDocumento: Annotated[str, Query(max_length=120)] = "",
        projetoId: UUID | None = None,
        participanteId: UUID | None = None,
        ordem: OrdemDocumentos = "dataDesc",
    ):
        with biblioteca(ator) as dados:
            return dados.indice(pagina, tamanho, busca, tipoDocumento, projetoId, participanteId, ordem)

    @rotas.get("/projetos/{projetoId}/arquivos")
    def arquivos(projetoId:UUID,ator:Ator,pagina:Pagina=1,tipoDocumento:str="",participanteId:str="",busca:str=""):
        with biblioteca(ator) as dados:
            return dados.listar(str(projetoId),pagina,tipoDocumento,participanteId,busca)

    @rotas.post("/projetos/{projetoId}/arquivos",status_code=201)
    def importar(projetoId:UUID,entrada:UploadDocumento,ator:Ator):
        with biblioteca(ator,True) as dados:
            return dados.salvar(str(projetoId),entrada)

    @rotas.patch("/arquivos/{arquivoId}")
    def editar(arquivoId: UUID, entrada: EditarDocumento, ator: Ator):
        with biblioteca(ator, True) as dados:
            return dados.editar(str(arquivoId), entrada)

    @rotas.delete("/arquivos/{arquivoId}", status_code=204)
    def excluir(arquivoId: UUID, ator: Ator):
        with biblioteca(ator, True) as dados:
            dados.excluir(str(arquivoId))
        return Response(status_code=204)

    @rotas.get("/arquivos/{arquivoId}/download")
    def baixar(arquivoId:UUID,ator:Ator):
        with biblioteca(ator,True) as dados:
            arquivo=dados.baixar(str(arquivoId))
            return Response(bytes(arquivo["conteudo"]),media_type=arquivo["mime"],headers={
                "Content-Disposition":"attachment; filename*=UTF-8''"+quote(arquivo["nome"],safe=""),
                "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"})
    return rotas
