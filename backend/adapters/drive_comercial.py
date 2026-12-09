import json
import os
import re
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener

from backend.services.identidade import SemRedirecionamento


class DriveIndisponivel(Exception):
    pass


def identificador(valor):
    if not isinstance(valor, str) or not re.fullmatch(r"[a-zA-Z0-9_-]+", valor):
        raise DriveIndisponivel("Identificador inválido no Drive.")
    return valor


def chamar(url, metodo="GET", dados=None, token=None, formulario=False):
    corpo = None
    headers = {}
    if token:
        headers["Authorization"] = "Bearer " + token
    if dados is not None:
        corpo = (urlencode(dados) if formulario else json.dumps(dados)).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded" if formulario else "application/json"
    try:
        with build_opener(SemRedirecionamento).open(Request(url, data=corpo, headers=headers, method=metodo), timeout=12) as resposta:
            conteudo = resposta.read()
            return json.loads(conteudo) if conteudo else {}
    except (HTTPError, URLError, ValueError, TimeoutError) as erro:
        raise DriveIndisponivel("Não foi possível confirmar a operação no Drive.") from erro


class DriveComercial:
    def __init__(self):
        parametros = {"client_id": os.environ.get("DRIVE_CLIENT_ID"), "client_secret": os.environ.get("DRIVE_CLIENT_SECRET"),
                      "refresh_token": os.environ.get("DRIVE_REFRESH_TOKEN"), "grant_type": "refresh_token"}
        if not all(parametros.values()):
            raise DriveIndisponivel("Conecte a conta do Comercial.")
        self.token = chamar("https://oauth2.googleapis.com/token", "POST", parametros, formulario=True).get("access_token")
        if not self.token:
            raise DriveIndisponivel("Autorização do Drive indisponível.")
        conta = self.api("about", parametros={"fields":"user(emailAddress)"}).get("user",{}).get("emailAddress","")
        if not conta or conta.casefold() != os.getenv("DRIVE_EMAIL_COMERCIAL","").casefold():
            raise DriveIndisponivel("A conta conectada deve ser a do Comercial.")

    def api(self, caminho, metodo="GET", dados=None, parametros=None):
        url = "https://www.googleapis.com/drive/v3/" + caminho
        if parametros:
            url += "?" + urlencode(parametros)
        return chamar(url, metodo, dados, self.token)

    def localizar(self, pasta, chave, valor):
        consulta = f"trashed=false and '{identificador(pasta)}' in parents and appProperties has {{ key='{chave}' and value='{identificador(valor)}' }}"
        arquivos = self.api("files", parametros={"q": consulta, "fields":"files(id)", "pageSize":2})["files"]
        if len(arquivos) > 1:
            raise DriveIndisponivel("Há mais de um arquivo para o mesmo registro.")
        return identificador(arquivos[0]["id"]) if arquivos else None

    def conferirPastaPrivada(self, pasta):
        dados = self.api("files/"+identificador(pasta), parametros={
            "fields":"mimeType,trashed,ownedByMe,permissions(id,role,type),driveId"})
        permissoes = dados.get("permissions", [])
        if (dados.get("mimeType") != "application/vnd.google-apps.folder" or dados.get("trashed")
            or not dados.get("ownedByMe") or dados.get("driveId") or len(permissoes) != 1
            or permissoes[0].get("role") != "owner"):
            raise DriveIndisponivel("Selecione uma pasta privada da conta do Comercial.")

    def prepararCopia(self, modelo, projeto, solicitacao, titulo):
        raiz = identificador(os.getenv("DRIVE_PASTA_COMERCIAL"))
        self.conferirPastaPrivada(raiz)
        pasta = self.localizar(raiz, "projeto", str(projeto["id"]))
        if not pasta:
            pasta = identificador(self.api("files","POST",{"name":projeto["nome"],"mimeType":"application/vnd.google-apps.folder",
                "parents":[raiz],"appProperties":{"projeto":str(projeto["id"])}})["id"])
        self.conferirPastaPrivada(pasta)
        existente = self.localizar(pasta, "solicitacao", str(solicitacao))
        if existente:
            return existente
        modeloId = identificador(os.getenv("DRIVE_MODELO_"+modelo.upper()))
        propriedades = self.api("files/"+modeloId,parametros={"fields":"mimeType"})
        if propriedades.get("mimeType") != "application/vnd.google-apps.document":
            raise DriveIndisponivel("O modelo precisa ser um documento Google.")
        return identificador(self.api(f"files/{modeloId}/copy","POST",{"name":titulo,"parents":[pasta],
            "appProperties":{"solicitacao":str(solicitacao)}})["id"])

    def permissaoExistente(self, arquivo, email):
        pagina = None
        while True:
            parametros={"fields":"nextPageToken,permissions(id,emailAddress,role,type)","pageSize":100}
            if pagina:
                parametros["pageToken"] = pagina
            resultado=self.api(f"files/{identificador(arquivo)}/permissions",parametros=parametros)
            for item in resultado["permissions"]:
                if item.get("type")=="user" and item.get("emailAddress","").casefold()==email.casefold():
                    return item
            pagina=resultado.get("nextPageToken")
            if not pagina:
                return None

    def compartilhar(self, arquivo, email, permissao):
        cargo={"leitura":"reader","comentario":"commenter","edicao":"writer"}[permissao]
        caminho=f"files/{identificador(arquivo)}/permissions"
        existente=self.permissaoExistente(arquivo,email)
        if existente:
            codigo=identificador(existente["id"])
            if existente["role"]=="owner":
                raise DriveIndisponivel("A conta proprietária não pode ser destinatária.")
            if existente["role"]!=cargo:
                self.api(caminho+"/"+codigo,"PATCH",{"role":cargo})
            return codigo
        return identificador(self.api(caminho,"POST",{"type":"user","role":cargo,"emailAddress":email},
                                      {"sendNotificationEmail":"false","fields":"id"})["id"])

    def revogar(self,arquivo,email):
        existente=self.permissaoExistente(arquivo,email)
        if existente:
            if existente["role"]=="owner":
                raise DriveIndisponivel("A conta proprietária não pode ser revogada.")
            self.api(f"files/{identificador(arquivo)}/permissions/{identificador(existente['id'])}","DELETE")
