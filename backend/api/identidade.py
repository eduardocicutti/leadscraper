from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request, Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from psycopg import errors, sql
from psycopg.types.json import Jsonb

from backend.services.identidade import CAMPOS_MEMBRO, ErroIdentidade, auditar, autenticar, conectar, emailCorporativo, prepararFoto

rotas = APIRouter(prefix="/api/v1", tags=["Identidade corporativa"])


def membroAtual(authorization: Annotated[str | None, Header()] = None):
    tipo, _, token = (authorization or "").partition(" ")
    if tipo.lower() != "bearer" or not token or not token.isascii() or any(letra.isspace() for letra in token):
        raise ErroIdentidade(401, "sessao_necessaria", "Entre com a conta corporativa.")
    return autenticar(token)


Membro = Annotated[dict, Depends(membroAtual)]
Cargo = Literal["assessorComercial","assessorMarketing","gerenteComercial","gerenteMarketing","diretorComercialMarketing","presidente"]
Nome = Annotated[str, Field(min_length=1,max_length=160)]
Equipe = Annotated[str, Field(min_length=1,max_length=80)]


class Entrada(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Preferencias(Entrada):
    tema: Literal["claro","escuro"]
    densidade: Literal["confortavel","compacta"]
    escalaFonte: int = Field(ge=100, le=125)


class Perfil(Entrada):
    nome: Nome
    preferencias: Preferencias


class Cadastro(Entrada):
    nome: Nome
    email: str = Field(min_length=3,max_length=254)
    cargo: Cargo
    equipeId: Equipe


class Edicao(Entrada):
    cargo: Cargo | None = None
    equipeId: Equipe | None = None
    ativo: bool | None = None


class Concessao(Entrada):
    tipoRecurso: Literal["tarefa","projeto","oportunidade"]
    recursoId: UUID
    membroId: UUID
    permissao: Literal["leitura","comentario","edicao"]
    expiraEm: AwareDatetime | None = None


def exigirGestao(banco, membro, cargos):
    gestor = banco.execute('SELECT cargo FROM comercial.membro WHERE id=%s AND "organizationId"=%s AND ativo FOR SHARE',
                           (membro["id"],membro["organizationId"])).fetchone()
    if not gestor or gestor["cargo"] not in cargos:
        raise ErroIdentidade(403,"acesso_negado","Seu cargo não permite esta ação.")


@rotas.get("/sessao")
def sessao(membro: Membro):
    return membro


@rotas.patch("/perfil")
def editarPerfil(entrada: Perfil, membro: Membro):
    with conectar() as banco:
        return banco.execute(f'UPDATE comercial.membro SET nome=%s,preferencias=%s WHERE id=%s AND ativo RETURNING {CAMPOS_MEMBRO}',
                             (entrada.nome,Jsonb(entrada.preferencias.model_dump()),membro["id"])).fetchone()


@rotas.put("/perfil/foto")
async def enviarFoto(request: Request, membro: Membro):
    imagem = bytearray()
    async for parte in request.stream():
        if len(imagem) + len(parte) > 2 * 1024 * 1024:
            raise ErroIdentidade(413,"foto_grande","Escolha uma foto de até 2 MB.")
        imagem.extend(parte)
    foto = prepararFoto(bytes(imagem))
    with conectar() as banco:
        return banco.execute(f'UPDATE comercial.membro SET foto=%s WHERE id=%s AND ativo RETURNING {CAMPOS_MEMBRO}',
                             (foto,membro["id"])).fetchone()


@rotas.get("/perfil/foto")
def obterFoto(membro: Membro):
    with conectar() as banco:
        registro = banco.execute("SELECT foto FROM comercial.membro WHERE id=%s AND ativo", (membro["id"],)).fetchone()
        if not registro or not registro["foto"]:
            raise ErroIdentidade(404,"foto_ausente","Nenhuma foto cadastrada.")
        return Response(registro["foto"],media_type="image/png",headers={"Cache-Control":"private, no-store"})


@rotas.get("/membros")
def listarMembros(membro: Membro):
    with conectar() as banco:
        return banco.execute(f'''SELECT {CAMPOS_MEMBRO} FROM comercial.membro WHERE "organizationId"=%s
            AND (%s IN ('presidente','diretorComercialMarketing') OR id=%s OR ("equipeId"=%s AND ativo))
            ORDER BY nome,id''', (membro["organizationId"],membro["cargo"],membro["id"],membro["equipeId"])).fetchall()


@rotas.post("/membros",status_code=201)
def cadastrarMembro(entrada: Cadastro, membro: Membro):
    with conectar() as banco:
        exigirGestao(banco,membro,{"presidente"})
        try:
            criado = banco.execute(f'''INSERT INTO comercial.membro ("organizationId",nome,email,cargo,"equipeId")
                VALUES (%s,%s,%s,%s,%s) RETURNING {CAMPOS_MEMBRO}''',
                (membro["organizationId"],entrada.nome,emailCorporativo(entrada.email),entrada.cargo,entrada.equipeId)).fetchone()
        except errors.UniqueViolation as erro:
            raise ErroIdentidade(409,"email_cadastrado","Este e-mail já está cadastrado.") from erro
        auditar(banco,membro,"cadastro de membro",criado["id"])
        return criado


@rotas.patch("/membros/{membroId}")
def editarMembro(membroId: UUID, entrada: Edicao, membro: Membro):
    if membroId == membro["id"]:
        raise ErroIdentidade(403,"alteracao_propria","Outro presidente deve alterar seu acesso.")
    with conectar() as banco:
        exigirGestao(banco,membro,{"presidente"})
        registro = banco.execute(f'''UPDATE comercial.membro SET cargo=coalesce(%s,cargo),"equipeId"=coalesce(%s,"equipeId"),
             ativo=coalesce(%s,ativo) WHERE id=%s AND "organizationId"=%s RETURNING {CAMPOS_MEMBRO}''',
             (entrada.cargo,entrada.equipeId,entrada.ativo,membroId,membro["organizationId"])).fetchone()
        if not registro:
            raise ErroIdentidade(404,"membro_ausente","Membro não encontrado.")
        if entrada.ativo is False:
            banco.execute('UPDATE comercial.concessao SET "revogadaEm"=now() WHERE "membroId"=%s AND "revogadaEm" IS NULL',(membroId,))
        auditar(banco,membro,"alteração de acesso do membro",membroId)
        return registro


@rotas.get("/concessoes")
def listarConcessoes(membro: Membro):
    with conectar() as banco:
        exigirGestao(banco,membro,{"presidente","diretorComercialMarketing"})
        return banco.execute('''SELECT id,"tipoRecurso","recursoId","membroId",permissao,"expiraEm" FROM comercial.concessao
            WHERE "organizationId"=%s AND "revogadaEm" IS NULL AND ("expiraEm" IS NULL OR "expiraEm">now())
            ORDER BY id''',(membro["organizationId"],)).fetchall()


def conferirRecurso(banco, membro, tipo, recursoId):
    if not banco.execute("SELECT to_regclass(%s) AS tabela",("comercial."+tipo,)).fetchone()["tabela"]:
        raise ErroIdentidade(404,"recurso_ausente","Recurso não encontrado.")
    tabela = sql.Identifier("comercial",tipo)
    consulta = sql.SQL('''SELECT recurso.id FROM {} recurso JOIN comercial.membro responsavel ON responsavel.id=recurso."responsavelId"
        WHERE recurso.id=%s AND recurso."organizationId"=%s AND (%s='presidente' OR responsavel.id=%s
        OR responsavel.cargo IN ('assessorComercial','assessorMarketing','gerenteComercial','gerenteMarketing')) FOR SHARE OF recurso''').format(tabela)
    if not banco.execute(consulta,(recursoId,membro["organizationId"],membro["cargo"],membro["id"])).fetchone():
        raise ErroIdentidade(404,"recurso_ausente","Recurso não encontrado no seu escopo.")


@rotas.post("/concessoes",status_code=201)
def conceder(entrada: Concessao, membro: Membro):
    if entrada.expiraEm and entrada.expiraEm <= datetime.now(timezone.utc):
        raise ErroIdentidade(422,"expiracao_invalida","Informe uma data futura.")
    with conectar() as banco:
        exigirGestao(banco,membro,{"presidente","diretorComercialMarketing"})
        conferirRecurso(banco,membro,entrada.tipoRecurso,entrada.recursoId)
        if not banco.execute('SELECT id FROM comercial.membro WHERE id=%s AND ativo AND "organizationId"=%s FOR SHARE',
                             (entrada.membroId,membro["organizationId"])).fetchone():
            raise ErroIdentidade(404,"membro_ausente","Destinatário não encontrado.")
        registro = banco.execute('''INSERT INTO comercial.concessao ("organizationId","tipoRecurso","recursoId","membroId",permissao,"expiraEm")
            VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT ("organizationId","tipoRecurso","recursoId","membroId") WHERE "revogadaEm" IS NULL
            DO UPDATE SET permissao=excluded.permissao,"expiraEm"=excluded."expiraEm" RETURNING id''',
            (membro["organizationId"],entrada.tipoRecurso,entrada.recursoId,entrada.membroId,entrada.permissao,entrada.expiraEm)).fetchone()
        auditar(banco,membro,"concessão de "+entrada.permissao,entrada.recursoId)
        return registro


@rotas.delete("/concessoes/{concessaoId}",status_code=204)
def revogar(concessaoId: UUID, membro: Membro):
    with conectar() as banco:
        exigirGestao(banco,membro,{"presidente","diretorComercialMarketing"})
        registro = banco.execute('SELECT "tipoRecurso","recursoId" FROM comercial.concessao WHERE id=%s AND "organizationId"=%s FOR UPDATE',
                                 (concessaoId,membro["organizationId"])).fetchone()
        if not registro:
            raise ErroIdentidade(404,"concessao_ausente","Concessão não encontrada.")
        conferirRecurso(banco,membro,registro["tipoRecurso"],registro["recursoId"])
        banco.execute('UPDATE comercial.concessao SET "revogadaEm"=now() WHERE id=%s',(concessaoId,))
        auditar(banco,membro,"revogação de concessão",registro["recursoId"])
    return Response(status_code=204)


@rotas.get("/auditoria")
def auditoria(membro: Membro):
    with conectar() as banco:
        exigirGestao(banco,membro,{"presidente"})
        return banco.execute('SELECT id,"membroId",acao,"recursoId",instante FROM comercial.auditoria WHERE "organizationId"=%s ORDER BY id DESC LIMIT 100',
                             (membro["organizationId"],)).fetchall()
