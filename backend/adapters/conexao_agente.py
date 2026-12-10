import json
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class FalhaPlataforma(Exception):
    def __init__(self, status: int):
        self.status = status
        super().__init__(f"A plataforma respondeu com HTTP {status}.")


class BloquearRedirecionamento(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ConexaoPlataforma:
    def __init__(self, endereco):
        partes = urlsplit(endereco)
        local = partes.scheme == "http" and partes.hostname in {"localhost", "127.0.0.1", "::1"}
        if (not local and partes.scheme != "https") or not partes.hostname or partes.username is not None or partes.query or partes.fragment:
            raise ValueError("Configure CRM_PLATAFORMA_URL com o endereço HTTPS da plataforma.")
        self.endereco = endereco.rstrip("/") + "/api/v1/agentes"
        self.cliente = build_opener(BloquearRedirecionamento())

    def enviar(self, rota, dados, credencial=None):
        cabecalhos = {"Content-Type": "application/json"}
        if credencial:
            cabecalhos["Authorization"] = "Bearer " + credencial
        pedido = Request(self.endereco + rota, data=json.dumps(dados).encode(), headers=cabecalhos, method="POST")
        try:
            with self.cliente.open(pedido, timeout=12) as resposta:
                return json.loads(resposta.read(1_048_576) or b"{}")
        except HTTPError as erro:
            raise FalhaPlataforma(erro.code) from None
