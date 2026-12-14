from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from psycopg import errors, sql
from psycopg.types.json import Jsonb

from backend.services.identidade import (
    CAMPOS_MEMBRO, CARGOS_COMPARTILHAMENTO, CARGOS_DIRETORIA, CARGOS_SUBORDINADOS,
    ErroIdentidade, auditar, autenticar, conectar, emailCorporativo, prepararFoto,
)
from backend.services.tarefas import ESCOPO_GESTAO

rotas = APIRouter(prefix="/api/v1", tags=["Identidade corporativa"])


def membroAtual(authorization: Annotated[str | None, Header()] = None):
    tipo, _, token = (authorization or "").partition(" ")
    if tipo.lower() != "bearer" or not token or not token.isascii() or any(letra.isspace() for letra in token):
        raise ErroIdentidade(401, "sessao_necessaria", "Entre com a conta corporativa.")
    return autenticar(token)


Membro = Annotated[dict, Depends(membroAtual)]
Cargo = Literal[
    "assessor", "assessorComercial", "assessorMarketing", "gerenteComercial", "gerenteMarketing",
    "diretorComercial", "diretorComercialMarketing", "presidente",
]
Nome = Annotated[str, Field(min_length=1,max_length=160)]
Equipe = Annotated[str, Field(min_length=1,max_length=80)]
TipoRecurso = Literal["tarefa","projeto","oportunidade"]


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
    acumulaDiretoriaComercial: bool = False


class Edicao(Entrada):
    cargo: Cargo | None = None
    equipeId: Equipe | None = None
    ativo: bool | None = None
    acumulaDiretoriaComercial: bool | None = None


class Concessao(Entrada):
    tipoRecurso: TipoRecurso
    recursoId: UUID
    membroId: UUID
    permissao: Literal["leitura","comentario","edicao"]
    expiraEm: AwareDatetime | None = None


def exigirGestao(banco, membro, cargos):
    gestor = banco.execute('SELECT id,cargo,"equipeId" FROM comercial.membro WHERE id=%s AND "organizationId"=%s AND ativo FOR SHARE',
                           (membro["id"],membro["organizationId"])).fetchone()
    if not gestor or gestor["cargo"] not in cargos:
        raise ErroIdentidade(403,"acesso_negado","Seu cargo não permite esta ação.")
    return gestor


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
        return banco.execute(f'''SELECT {CAMPOS_MEMBRO} FROM comercial.membro AS pessoa
            WHERE EXISTS (
                SELECT 1 FROM comercial.membro AS gestor
                WHERE gestor.id=%s AND gestor.ativo AND gestor."organizationId"=pessoa."organizationId"
                AND (gestor.cargo='presidente' OR pessoa.id=gestor.id
                     OR (lower(btrim(pessoa."equipeId"))=lower(btrim(gestor."equipeId"))
                         AND (pessoa.ativo OR gestor.cargo=ANY(%s))))
            ) ORDER BY nome,id''', (membro["id"],list(CARGOS_DIRETORIA))).fetchall()


def conferirAcumulo(cargo: Cargo, acumula: bool) -> None:
    if acumula and cargo != "presidente":
        raise ErroIdentidade(422,"acumulo_invalido","O acúmulo da Diretoria Comercial é exclusivo da Presidência.")


@rotas.post("/membros",status_code=201)
def cadastrarMembro(entrada: Cadastro, membro: Membro):
    with conectar() as banco:
        exigirGestao(banco,membro,{"presidente"})
        conferirAcumulo(entrada.cargo, entrada.acumulaDiretoriaComercial)
        try:
            criado = banco.execute(f'''INSERT INTO comercial.membro
                ("organizationId",nome,email,cargo,"equipeId","acumulaDiretoriaComercial")
                VALUES (%s,%s,%s,%s,%s,%s) RETURNING {CAMPOS_MEMBRO}''',
                (membro["organizationId"],entrada.nome,emailCorporativo(entrada.email),entrada.cargo,entrada.equipeId,
                 entrada.acumulaDiretoriaComercial)).fetchone()
        except errors.UniqueViolation as erro:
            raise ErroIdentidade(409,"email_cadastrado","Este e-mail já está cadastrado.") from erro
        auditar(banco,membro,"cadastro de membro",criado["id"])
        return criado


@rotas.patch("/membros/{membroId}")
def editarMembro(membroId: UUID, entrada: Edicao, membro: Membro):
    proprioMembro = membroId == membro["id"]
    if proprioMembro and entrada.model_fields_set != {"acumulaDiretoriaComercial"}:
        raise ErroIdentidade(403,"alteracao_propria","Outro presidente deve alterar seu acesso.")
    with conectar() as banco:
        if proprioMembro:
            banco.execute('SELECT id FROM comercial.membro WHERE id=%s FOR UPDATE', (membroId,))
        exigirGestao(banco,membro,{"presidente"})
        anterior = banco.execute('''SELECT cargo,"equipeId","acumulaDiretoriaComercial" FROM comercial.membro
            WHERE id=%s AND "organizationId"=%s FOR UPDATE''', (membroId, membro["organizationId"])).fetchone()
        if not anterior:
            raise ErroIdentidade(404,"membro_ausente","Membro não encontrado.")
        cargo = entrada.cargo or anterior["cargo"]
        acumula = entrada.acumulaDiretoriaComercial
        if acumula is None:
            acumula = cargo == "presidente" and anterior["acumulaDiretoriaComercial"]
        conferirAcumulo(cargo, acumula)
        registro = banco.execute(f'''UPDATE comercial.membro SET cargo=%s,"equipeId"=coalesce(%s,"equipeId"),
             "acumulaDiretoriaComercial"=%s, ativo=coalesce(%s,ativo) WHERE id=%s RETURNING {CAMPOS_MEMBRO}''',
             (cargo,entrada.equipeId,acumula,entrada.ativo,membroId)).fetchone()
        mudouSetor = registro["equipeId"].strip().lower() != anterior["equipeId"].strip().lower()
        if entrada.ativo is False or mudouSetor or (cargo != anterior["cargo"] and cargo not in CARGOS_SUBORDINADOS):
            banco.execute('UPDATE comercial.concessao SET "revogadaEm"=now() WHERE "membroId"=%s AND "revogadaEm" IS NULL',(membroId,))
        auditar(banco,membro,"alteração de acesso do membro",membroId)
        return registro


@rotas.get("/concessoes")
def listarConcessoes(membro: Membro):
    with conectar() as banco:
        exigirGestao(banco,membro,CARGOS_COMPARTILHAMENTO)
        return banco.execute(f'''SELECT acesso.id,acesso."tipoRecurso",acesso."recursoId",acesso."membroId",
                   acesso.permissao,acesso."expiraEm",recurso.nome AS "recursoNome"
            FROM comercial.concessao acesso
            JOIN comercial.membro gestor ON gestor.id=%s AND gestor."organizationId"=acesso."organizationId"
            JOIN comercial.membro destinatario ON destinatario.id=acesso."membroId"
            LEFT JOIN LATERAL (
                SELECT "responsavelId",titulo AS nome FROM comercial.tarefa
                WHERE acesso."tipoRecurso"='tarefa' AND id=acesso."recursoId" AND "organizationId"=acesso."organizationId"
                UNION ALL
                SELECT "responsavelId",titulo FROM comercial.oportunidade
                WHERE acesso."tipoRecurso"='oportunidade' AND id=acesso."recursoId" AND "organizationId"=acesso."organizationId"
                UNION ALL
                SELECT "responsavelId",nome FROM comercial.projeto
                WHERE acesso."tipoRecurso"='projeto' AND id=acesso."recursoId" AND "organizationId"=acesso."organizationId"
            ) recurso ON true
            LEFT JOIN comercial.membro responsavel ON responsavel.id=recurso."responsavelId"
            WHERE acesso."revogadaEm" IS NULL AND (acesso."expiraEm" IS NULL OR acesso."expiraEm">now())
            AND (gestor.cargo='presidente' OR (
                destinatario.ativo AND destinatario.cargo=ANY(%s)
                AND lower(btrim(gestor."equipeId"))=lower(btrim(destinatario."equipeId"))
                AND {ESCOPO_GESTAO}
            )) ORDER BY acesso.id''', (membro["id"],list(CARGOS_SUBORDINADOS))).fetchall()


@rotas.get("/concessoes/recursos")
def listarRecursosCompartilhaveis(membro: Membro, tipo: TipoRecurso,
                                 busca: Annotated[str, Query(max_length=200)] = ""):
    with conectar() as banco:
        exigirGestao(banco,membro,CARGOS_COMPARTILHAMENTO)
        consulta = sql.SQL('''SELECT recurso.id,recurso.{nome} AS nome
            FROM {tabela} recurso
            JOIN comercial.membro responsavel ON responsavel.id=recurso."responsavelId"
            JOIN comercial.membro gestor ON gestor.id=%s AND gestor."organizationId"=recurso."organizationId"
            WHERE {escopo} AND position(lower(%s) IN lower(recurso.{nome}))>0
            ORDER BY nome,recurso.id LIMIT 100''').format(
                nome=sql.Identifier("nome" if tipo == "projeto" else "titulo"),
                tabela=sql.Identifier("comercial", tipo),
                escopo=sql.SQL(ESCOPO_GESTAO),
            )
        return banco.execute(consulta,(membro["id"],busca.strip())).fetchall()


def conferirRecurso(banco, membro, tipo, recursoId):
    tabela = sql.Identifier("comercial",tipo)
    consulta = sql.SQL('''SELECT recurso.id FROM {} recurso JOIN comercial.membro responsavel ON responsavel.id=recurso."responsavelId"
        JOIN comercial.membro gestor ON gestor.id=%s AND gestor."organizationId"=recurso."organizationId"
        WHERE recurso.id=%s AND {} FOR SHARE OF recurso,responsavel''').format(tabela, sql.SQL(ESCOPO_GESTAO))
    if not banco.execute(consulta,(membro["id"],recursoId)).fetchone():
        raise ErroIdentidade(404,"recurso_ausente","Recurso não encontrado no seu escopo.")


def conferirDestinatario(banco, membro, membroId: UUID) -> None:
    destinatario = banco.execute('''SELECT destinatario.id FROM comercial.membro destinatario
        JOIN comercial.membro gestor ON gestor.id=%s AND gestor."organizationId"=destinatario."organizationId"
        WHERE destinatario.id=%s AND destinatario.ativo AND destinatario.cargo=ANY(%s)
        AND (gestor.cargo='presidente' OR lower(btrim(gestor."equipeId"))=lower(btrim(destinatario."equipeId")))
        FOR SHARE OF destinatario''', (membro["id"],membroId,list(CARGOS_SUBORDINADOS))).fetchone()
    if not destinatario:
        raise ErroIdentidade(404,"membro_ausente","Destinatário não encontrado no seu escopo.")


@rotas.post("/concessoes",status_code=201)
def conceder(entrada: Concessao, membro: Membro):
    if entrada.expiraEm and entrada.expiraEm <= datetime.now(timezone.utc):
        raise ErroIdentidade(422,"expiracao_invalida","Informe uma data futura.")
    with conectar() as banco:
        exigirGestao(banco,membro,CARGOS_COMPARTILHAMENTO)
        conferirRecurso(banco,membro,entrada.tipoRecurso,entrada.recursoId)
        conferirDestinatario(banco,membro,entrada.membroId)
        registro = banco.execute('''INSERT INTO comercial.concessao ("organizationId","tipoRecurso","recursoId","membroId",permissao,"expiraEm")
            VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT ("organizationId","tipoRecurso","recursoId","membroId") WHERE "revogadaEm" IS NULL
            DO UPDATE SET permissao=excluded.permissao,"expiraEm"=excluded."expiraEm" RETURNING id''',
            (membro["organizationId"],entrada.tipoRecurso,entrada.recursoId,entrada.membroId,entrada.permissao,entrada.expiraEm)).fetchone()
        auditar(banco,membro,"concessão de "+entrada.permissao,entrada.recursoId)
        return registro


@rotas.delete("/concessoes/{concessaoId}",status_code=204)
def revogar(concessaoId: UUID, membro: Membro):
    with conectar() as banco:
        gestor = exigirGestao(banco,membro,CARGOS_COMPARTILHAMENTO)
        registro = banco.execute('SELECT "tipoRecurso","recursoId","membroId" FROM comercial.concessao WHERE id=%s AND "organizationId"=%s',
                                 (concessaoId,membro["organizationId"])).fetchone()
        if not registro:
            raise ErroIdentidade(404,"concessao_ausente","Concessão não encontrada.")
        if gestor["cargo"] != "presidente":
            conferirRecurso(banco,membro,registro["tipoRecurso"],registro["recursoId"])
            conferirDestinatario(banco,membro,registro["membroId"])
        revogada = banco.execute('UPDATE comercial.concessao SET "revogadaEm"=now() WHERE id=%s AND "revogadaEm" IS NULL RETURNING id',
                                  (concessaoId,)).fetchone()
        if revogada:
            auditar(banco,membro,"revogação de concessão",registro["recursoId"])
    return Response(status_code=204)


@rotas.get("/auditoria")
def auditoria(membro: Membro):
    with conectar() as banco:
        exigirGestao(banco,membro,{"presidente"})
        return banco.execute('SELECT id,"membroId",acao,"recursoId",instante FROM comercial.auditoria WHERE "organizationId"=%s ORDER BY id DESC LIMIT 100',
                             (membro["organizationId"],)).fetchall()
