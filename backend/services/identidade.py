import json
import os
from io import BytesIO
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

import psycopg
from PIL import Image, ImageOps, UnidentifiedImageError
from psycopg.rows import dict_row


class ErroIdentidade(Exception):
    def __init__(self, status: int, code: str, message: str, fieldErrors=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.fieldErrors = fieldErrors or {}


class SemRedirecionamento(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def conectar():
    return psycopg.connect(os.environ["CRM_POSTGRES_DSN"], row_factory=dict_row)


CAMPOS_MEMBRO = '''id,"organizationId",nome,email,cargo,"equipeId",ativo,preferencias,"acumulaDiretoriaComercial",
                  (foto IS NOT NULL) AS "temFoto"'''

CARGOS_DIRETORIA = {"diretorComercial", "diretorComercialMarketing"}
CARGOS_COMPARTILHAMENTO = CARGOS_DIRETORIA | {"presidente"}
CARGOS_SUBORDINADOS = ("assessor", "assessorComercial", "assessorMarketing", "gerenteComercial", "gerenteMarketing")


def emailCorporativo(email: str) -> str:
    dominio = (os.environ.get("CRM_DOMINIO_EMAIL") or os.environ.get("GOOGLE_WORKSPACE_DOMAIN", "")).strip().lower()
    email = email.strip().lower()
    local, separador, sufixo = email.partition("@")
    if not dominio or not local or not separador or sufixo != dominio or any(letra.isspace() for letra in email):
        raise ErroIdentidade(403, "email_nao_autorizado", "Use a sua conta corporativa autorizada.")
    return email


def validarToken(token: str) -> tuple[UUID, str]:
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    chave = os.environ.get("SUPABASE_PUBLISHABLE_KEY", "")
    if urlsplit(url).scheme != "https" or not chave:
        raise ErroIdentidade(503, "login_indisponivel", "O login corporativo está indisponível.")
    pedido = Request(url + "/auth/v1/user", headers={"Authorization": "Bearer " + token, "apikey": chave})
    try:
        with build_opener(SemRedirecionamento).open(pedido, timeout=8) as resposta:
            usuario = json.load(resposta)
    except HTTPError as erro:
        if erro.code in (401, 403):
            raise ErroIdentidade(401, "sessao_invalida", "Entre novamente com a sua conta corporativa.") from erro
        raise ErroIdentidade(503, "login_indisponivel", "Não foi possível consultar o login corporativo.") from erro
    except (URLError, TimeoutError, ValueError) as erro:
        raise ErroIdentidade(503, "login_indisponivel", "Não foi possível consultar o login corporativo.") from erro
    if not isinstance(usuario, dict) or not usuario.get("email_confirmed_at") or not isinstance(usuario.get("email"), str):
        raise ErroIdentidade(401, "conta_invalida", "Confirme o e-mail da sua conta corporativa.")
    email = emailCorporativo(usuario["email"])
    metadados = usuario.get("app_metadata")
    provedor = metadados.get("provider") if isinstance(metadados, dict) else None
    identidades = usuario.get("identities")
    if not isinstance(identidades, list):
        identidades = []
    for identidade in identidades:
        if not isinstance(identidade, dict) or identidade.get("provider") != provedor:
            continue
        dados = identidade.get("identity_data")
        if not isinstance(dados, dict) or str(dados.get("email", "")).strip().lower() != email:
            continue
        if provedor == "email" or (provedor == "google" and dados.get("email_verified") is True):
            try:
                return UUID(str(usuario["id"])), email
            except (ValueError, KeyError) as erro:
                raise ErroIdentidade(401, "conta_invalida", "Conta corporativa inválida.") from erro
    raise ErroIdentidade(403, "provedor_invalido", "Use uma conta corporativa autorizada.")


def autenticar(token: str) -> dict:
    usuarioId, email = validarToken(token)
    with conectar() as banco:
        membro = banco.execute(
            f'SELECT {CAMPOS_MEMBRO}, "authUserId" FROM comercial.membro WHERE email=%s AND ativo FOR UPDATE',
            (email,),
        ).fetchone()
        if not membro or membro["authUserId"] not in (None, usuarioId):
            raise ErroIdentidade(403, "membro_inativo", "Acesso corporativo não autorizado.")
        if membro.pop("authUserId") is None:
            banco.execute('UPDATE comercial.membro SET "authUserId"=%s WHERE id=%s', (usuarioId, membro["id"]))
        return membro


def auditar(conexao, membro: dict, acao: str, recursoId) -> None:
    conexao.execute(
        'INSERT INTO comercial.auditoria ("organizationId","membroId",acao,"recursoId") VALUES (%s,%s,%s,%s)',
        (membro["organizationId"], membro["id"], acao, recursoId),
    )


def prepararFoto(conteudo: bytes) -> bytes:
    if len(conteudo) > 2 * 1024 * 1024:
        raise ErroIdentidade(413, "foto_grande", "Escolha uma foto de até 2 MB.")
    try:
        with Image.open(BytesIO(conteudo), formats=["JPEG","PNG","WEBP"]) as imagem:
            if imagem.width * imagem.height > 16_000_000:
                raise ValueError("dimensões")
            foto = ImageOps.exif_transpose(imagem)
            foto.thumbnail((512,512))
            resultado = BytesIO()
            foto.convert("RGB").save(resultado, format="PNG")
            return resultado.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as erro:
        raise ErroIdentidade(422, "foto_invalida", "Selecione uma imagem JPG, PNG ou WebP válida.") from erro
