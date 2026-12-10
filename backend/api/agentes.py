from contextlib import contextmanager
import hashlib
import json
import os
import secrets
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import Field
from psycopg.types.json import Jsonb

from backend.api.identidade import Entrada, Membro
from backend.services.localidades_service import carregarCatalogoEmbutido, UFS, normalizarTexto
from backend.services.identidade import conectar
from backend.services.tarefas import conexaoAtiva


rotas = APIRouter(prefix="/api/v1/agentes", tags=["Agente de prospecção"])
Texto = Annotated[str, Field(min_length=1, max_length=160)]
Segredo = Annotated[str, Field(min_length=16, max_length=128)]
Autorizacao = Annotated[str | None, Header(alias="Authorization")]
camposBusca = 'id,"dispositivoId",segmento,municipio,uf,quantidade,situacao,processados,falhas,"criadaEm"'
duracaoLease = max(15, min(3600, int(os.getenv("CRM_AGENTE_LEASE_SEGUNDOS", "120"))))
prazoLease = f"interval '{duracaoLease} seconds'"
limitePresenca = max(15, min(3600, int(os.getenv("CRM_AGENTE_OFFLINE_SEGUNDOS", "60"))))


class Parear(Entrada):
    codigo: Segredo
    nome: Texto
    versaoProtocolo: Literal[1]


class Navegador(Entrada):
    provaNavegador: Segredo


class Busca(Navegador):
    dispositivoId: UUID
    chaveEnvio: Texto
    segmento: Texto
    municipio: Texto
    uf: Literal["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"]
    quantidade: int = Field(ge=1, le=500)


class Execucao(Entrada):
    fencingToken: int = Field(ge=1, le=9223372036854775807)


class Progresso(Execucao):
    processados: int = Field(ge=0, le=2_000_000_000)
    falhas: int = Field(ge=0, le=2_000_000_000)


class Encerramento(Execucao):
    situacao: Literal["concluida","cancelada","falha"]


class Empresa(Entrada):
    nome: str = Field(min_length=1,max_length=500)
    cnpj: str | None = Field(default=None,max_length=32)
    site: str | None = Field(default=None,max_length=2048)
    telefone: str | None = Field(default=None,max_length=128)
    email: str | None = Field(default=None,max_length=254)
    endereco: str | None = Field(default=None,max_length=500)
    municipio: str | None = Field(default=None,max_length=160)
    uf: str | None = Field(default=None,max_length=2)
    segmento: str | None = Field(default=None,max_length=160)


class Lote(Execucao):
    chaveLote: Texto
    itens: list[Empresa] = Field(min_length=1,max_length=100)


def resumo(valor: str) -> str:
    return hashlib.sha256(valor.encode()).hexdigest()


@rotas.post("/pareamentos")
def iniciarPareamento(membro: Membro):
    codigo = secrets.token_hex(10)
    prova = secrets.token_urlsafe(32)
    with conexaoAtiva(membro) as banco:
        banco.execute("""INSERT INTO comercial.pareamento_agente (codigo,"organizationId","membroId","provaNavegador")
                         VALUES (%s,%s,%s,%s)""", (resumo(codigo), membro["organizationId"], membro["id"], resumo(prova)))
    return {"codigo":codigo,"provaNavegador":prova}


@rotas.get("/pareamentos/{codigo}")
def estadoPareamento(codigo: str, membro: Membro):
    with conexaoAtiva(membro) as banco:
        registro = banco.execute("""SELECT "dispositivoId" FROM comercial.pareamento_agente
            WHERE codigo=%s AND "membroId"=%s AND "expiraEm">now()""",(resumo(codigo),membro["id"])).fetchone()
        if not registro:
            raise HTTPException(404, "O código de pareamento expirou.")
        return registro


@rotas.post("/conectar")
def conectarDispositivo(entrada: Parear):
    with conectar() as banco:
        codigo = resumo(entrada.codigo)
        pedido = banco.execute("""SELECT p.* FROM comercial.pareamento_agente p JOIN comercial.membro m ON m.id=p."membroId"
            WHERE p.codigo=%s AND p."expiraEm">now() AND p."dispositivoId" IS NULL AND m.ativo
            FOR UPDATE OF p FOR SHARE OF m""",(codigo,)).fetchone()
        if not pedido:
            raise HTTPException(403, "Código de pareamento inválido ou expirado.")
        credencial = secrets.token_urlsafe(32)
        dispositivo = banco.execute("""INSERT INTO comercial.dispositivo_agente
            ("organizationId","membroId",nome,credencial,"provaNavegador") VALUES (%s,%s,%s,%s,%s) RETURNING id""",
            (pedido["organizationId"],pedido["membroId"],entrada.nome,resumo(credencial),pedido["provaNavegador"])).fetchone()
        banco.execute('UPDATE comercial.pareamento_agente SET "dispositivoId"=%s WHERE codigo=%s',(dispositivo["id"],codigo))
        return {"dispositivoId":dispositivo["id"],"credencial":credencial}


@contextmanager
def dispositivoAtivo(autorizacao):
    tipo, _, credencial = (autorizacao or "").partition(" ")
    if tipo.lower() != "bearer" or not 16 <= len(credencial) <= 128:
        raise HTTPException(401, "Credencial do agente inválida.")
    with conectar() as banco:
        dispositivo = banco.execute("""SELECT d.id FROM comercial.dispositivo_agente d
            JOIN comercial.membro m ON m.id=d."membroId" AND m.ativo
            WHERE d.credencial=%s AND d."revogadoEm" IS NULL FOR UPDATE OF d FOR SHARE OF m""",
            (resumo(credencial),)).fetchone()
        if not dispositivo:
            raise HTTPException(401, "Credencial do agente inválida.")
        banco.execute('UPDATE comercial.dispositivo_agente SET "vistoEm"=now() WHERE id=%s',(dispositivo["id"],))
        yield banco, dispositivo["id"]


@rotas.get("/dispositivos")
def dispositivos(membro: Membro):
    with conexaoAtiva(membro) as banco:
        return {"itens":banco.execute(f"""SELECT id,nome,"vistoEm">now()-interval '{limitePresenca} seconds'  AS online
            FROM comercial.dispositivo_agente WHERE "membroId"=%s AND "revogadoEm" IS NULL ORDER BY nome,id""",
            (membro["id"],)).fetchall()}


def revogar(banco, dispositivoId):
    banco.execute('UPDATE comercial.dispositivo_agente SET "revogadoEm"=now() WHERE id=%s',(dispositivoId,))
    banco.execute("""UPDATE comercial.busca_agente SET situacao='cancelada',"leaseAte"=NULL
        WHERE "dispositivoId"=%s AND situacao IN ('pendente','executando','cancelando')""",(dispositivoId,))


@rotas.delete("/dispositivos/{dispositivoId}")
def remover(dispositivoId: UUID, membro: Membro):
    with conexaoAtiva(membro) as banco:
        if not banco.execute('SELECT id FROM comercial.dispositivo_agente WHERE id=%s AND "membroId"=%s FOR UPDATE',
                             (dispositivoId,membro["id"])).fetchone():
            raise HTTPException(404,"Dispositivo não encontrado.")
        revogar(banco,dispositivoId)
    return {"revogado":True}


@rotas.post("/desconectar")
def desconectar(authorization: Autorizacao = None):
    with dispositivoAtivo(authorization) as (banco, dispositivoId):
        revogar(banco,dispositivoId)
    return {"revogado":True}


def validarNavegador(banco,membro,dispositivoId,prova):
    if not banco.execute("""SELECT id FROM comercial.dispositivo_agente WHERE id=%s AND "membroId"=%s
        AND "provaNavegador"=%s AND "revogadoEm" IS NULL FOR UPDATE""",
        (dispositivoId,membro["id"],resumo(prova))).fetchone():
        raise HTTPException(403,"Pareie o agente neste navegador.")


@rotas.get("/municipios")
def listarMunicipios(uf: str, membro: Membro):
    if uf not in UFS:
        raise HTTPException(422, "Selecione uma UF válida.")
    return {"itens": carregarCatalogoEmbutido().filtrar(uf, "")}


@rotas.post("/buscas")
def criarBusca(entrada: Busca,membro: Membro):
    with conexaoAtiva(membro) as banco:
        validarNavegador(banco,membro,entrada.dispositivoId,entrada.provaNavegador)
        municipios = carregarCatalogoEmbutido().filtrar(entrada.uf, entrada.municipio)
        municipio = next((item for item in municipios if normalizarTexto(item.nome) == normalizarTexto(entrada.municipio)), None)
        if municipio is None:
            raise HTTPException(422, "Selecione um município da UF informada.")
        entrada.municipio = municipio.nome
        parametros = (entrada.dispositivoId,entrada.chaveEnvio,entrada.segmento,entrada.municipio,entrada.uf,entrada.quantidade)
        banco.execute("""INSERT INTO comercial.busca_agente ("dispositivoId","chaveEnvio",segmento,municipio,uf,quantidade)
            VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT ("dispositivoId","chaveEnvio") DO NOTHING""",parametros)
        busca = banco.execute(f'SELECT {camposBusca} FROM comercial.busca_agente WHERE "dispositivoId"=%s AND "chaveEnvio"=%s',
                               parametros[:2]).fetchone()
        if any(busca[campo] != getattr(entrada,campo) for campo in ("segmento","municipio","uf","quantidade")):
            raise HTTPException(409,"A chave já pertence a outra busca.")
        return busca


@rotas.get("/buscas")
def listarBuscas(membro: Membro, pagina: int = Query(1,ge=1,le=1_000_000), tamanho: int = Query(50,ge=1,le=100)):
    filtro = """ FROM comercial.busca_agente WHERE "dispositivoId" IN
        (SELECT id FROM comercial.dispositivo_agente WHERE "membroId"=%s)"""
    with conexaoAtiva(membro) as banco:
        total = banco.execute("SELECT count(*) AS total" + filtro,(membro["id"],)).fetchone()["total"]
        itens = banco.execute(f"SELECT {camposBusca}" + filtro + ' ORDER BY "criadaEm" DESC,id LIMIT %s OFFSET %s',
                             (membro["id"],tamanho,(pagina-1)*tamanho)).fetchall()
        return {"itens":itens,"total":total,"pagina":pagina,"tamanhoPagina":tamanho}


def localizarBusca(banco,membro,buscaId):
    busca = banco.execute("""SELECT b.* FROM comercial.dispositivo_agente d JOIN comercial.busca_agente b
        ON b."dispositivoId"=d.id WHERE d."membroId"=%s AND b.id=%s FOR UPDATE OF d,b""",
        (membro["id"],buscaId)).fetchone()
    if not busca:
        raise HTTPException(404,"Busca não encontrada.")
    return busca


@rotas.get("/buscas/{buscaId}/resultados")
def resultados(buscaId: UUID,membro: Membro):
    with conexaoAtiva(membro) as banco:
        localizarBusca(banco,membro,buscaId)
        registros = banco.execute('SELECT dados FROM comercial.resultado_agente WHERE "buscaId"=%s ORDER BY chave',(buscaId,)).fetchall()
        return {"itens":[registro["dados"] for registro in registros]}


@rotas.post("/buscas/{buscaId}/cancelar")
def cancelar(buscaId: UUID,membro: Membro):
    with conexaoAtiva(membro) as banco:
        localizarBusca(banco,membro,buscaId)
        return banco.execute(f"""UPDATE comercial.busca_agente SET situacao=CASE
            WHEN situacao='pendente' OR (situacao IN ('executando','cancelando') AND "leaseAte"<=now()) THEN 'cancelada'
            WHEN situacao='executando' THEN 'cancelando' ELSE situacao END WHERE id=%s RETURNING {camposBusca}""",(buscaId,)).fetchone()


@rotas.post("/buscas/{buscaId}/retomar")
def retomar(buscaId: UUID,entrada: Navegador,membro: Membro):
    with conexaoAtiva(membro) as banco:
        busca = localizarBusca(banco,membro,buscaId)
        validarNavegador(banco,membro,busca["dispositivoId"],entrada.provaNavegador)
        if busca["situacao"] not in ("cancelada","falha","pendente"):
            raise HTTPException(409,"A busca precisa estar cancelada ou com falha para retomar.")
        return banco.execute(f"""UPDATE comercial.busca_agente SET situacao='pendente',"leaseAte"=NULL
            WHERE id=%s RETURNING {camposBusca}""",(buscaId,)).fetchone()


@rotas.post("/claim")
def receberBusca(authorization: Autorizacao = None):
    with dispositivoAtivo(authorization) as (banco, dispositivoId):
        banco.execute("""UPDATE comercial.busca_agente SET situacao='cancelada',"leaseAte"=NULL
            WHERE "dispositivoId"=%s AND situacao='cancelando' AND "leaseAte"<=now()""",(dispositivoId,))
        ocupada = banco.execute("""SELECT id FROM comercial.busca_agente WHERE "dispositivoId"=%s
            AND situacao IN ('executando','cancelando') AND "leaseAte">now()""",(dispositivoId,)).fetchone()
        if ocupada:
            return {"busca":None}
        busca = banco.execute(f"""UPDATE comercial.busca_agente SET situacao='executando',
            "fencingToken"="fencingToken"+1,"leaseAte"=now()+{prazoLease}
            WHERE id=(SELECT id FROM comercial.busca_agente WHERE "dispositivoId"=%s AND situacao IN ('pendente','executando')
            ORDER BY "criadaEm",id LIMIT 1) RETURNING {camposBusca},"fencingToken" """,(dispositivoId,)).fetchone()
        return {"busca":busca}


def conferirExecucao(banco,dispositivoId,buscaId,token):
    busca = banco.execute("""SELECT * FROM comercial.busca_agente WHERE id=%s AND "dispositivoId"=%s AND
        "fencingToken"=%s AND situacao IN ('executando','cancelando') AND "leaseAte">clock_timestamp() FOR UPDATE""",
        (buscaId,dispositivoId,token)).fetchone()
    if not busca:
        raise HTTPException(409,"O prazo desta execução expirou ou a busca foi encerrada.")
    return busca


@rotas.post("/buscas/{buscaId}/heartbeat")
def registrarProgresso(buscaId: UUID,entrada: Progresso,authorization: Autorizacao = None):
    with dispositivoAtivo(authorization) as (banco, dispositivoId):
        busca = conferirExecucao(banco,dispositivoId,buscaId,entrada.fencingToken)
        banco.execute(f"""UPDATE comercial.busca_agente SET "leaseAte"=now()+{prazoLease},
            processados=greatest(processados,%s),falhas=greatest(falhas,%s) WHERE id=%s""",
            (entrada.processados,entrada.falhas,buscaId))
        return {"cancelamentoSolicitado":busca["situacao"]=="cancelando"}


def chaveEmpresa(empresa):
    cnpj = "".join(letra for letra in (empresa.get("cnpj") or "") if letra.isdigit())
    if len(cnpj) == 14:
        return cnpj
    campos = [empresa.get(campo) or "" for campo in ("nome","municipio","uf","endereco")]
    return resumo(json.dumps([campo.casefold().strip() for campo in campos],ensure_ascii=False))


@rotas.post("/buscas/{buscaId}/lotes")
def receberLote(buscaId: UUID,entrada: Lote,authorization: Autorizacao = None):
    with dispositivoAtivo(authorization) as (banco, dispositivoId):
        busca = conferirExecucao(banco,dispositivoId,buscaId,entrada.fencingToken)
        empresas = [empresa.model_dump(exclude_none=True) for empresa in entrada.itens]
        assinatura = resumo(json.dumps(empresas,sort_keys=True,ensure_ascii=False))
        anterior = banco.execute('SELECT assinatura FROM comercial.lote_agente WHERE "buscaId"=%s AND chave=%s',
                                 (buscaId,entrada.chaveLote)).fetchone()
        if anterior:
            if anterior["assinatura"] != assinatura:
                raise HTTPException(409,"A chave do lote já foi usada com outros resultados.")
            return {"recebido":True}
        for empresa in empresas:
            banco.execute("""INSERT INTO comercial.resultado_agente ("buscaId",chave,dados) VALUES (%s,%s,%s)
                ON CONFLICT ("buscaId",chave) DO NOTHING""",(buscaId,chaveEmpresa(empresa),Jsonb(empresa)))
        total = banco.execute('SELECT count(*) AS total FROM comercial.resultado_agente WHERE "buscaId"=%s',(buscaId,)).fetchone()["total"]
        if total > busca["quantidade"]:
            raise HTTPException(422,"O lote ultrapassa a quantidade solicitada.")
        banco.execute('INSERT INTO comercial.lote_agente ("buscaId",chave,assinatura) VALUES (%s,%s,%s)',
                      (buscaId,entrada.chaveLote,assinatura))
        return {"recebido":True}


@rotas.post("/buscas/{buscaId}/finalizar")
def finalizar(buscaId: UUID,entrada: Encerramento,authorization: Autorizacao = None):
    with dispositivoAtivo(authorization) as (banco, dispositivoId):
        busca = conferirExecucao(banco,dispositivoId,buscaId,entrada.fencingToken)
        situacao = "cancelada" if busca["situacao"]=="cancelando" else entrada.situacao
        return banco.execute(f"""UPDATE comercial.busca_agente SET situacao=%s,"leaseAte"=NULL
            WHERE id=%s RETURNING {camposBusca}""",(situacao,buscaId)).fetchone()
