import os

import pytest

from backend.adapters.conexao_agente import ConexaoPlataforma, FalhaPlataforma
from backend.adapters.credencial_windows import transformarCredencial
from backend.services.agente_local import AgenteLocal


class Plataforma:
    def __init__(self):
        self.busca = {"id": "busca1", "segmento": "Oficina", "municipio": "Viçosa", "uf": "MG",
                      "quantidade": 2, "fencingToken": 1}
        self.cancelar = False
        self.cair = False
        self.vencido = False
        self.lotes = {}
        self.fim = None

    def enviar(self, rota, dados, credencial=None):
        if rota == "/conectar":
            return {"dispositivoId": "local1", "credencial": "credencial-de-teste"}
        assert credencial == "credencial-de-teste"
        if rota == "/claim":
            return {"busca": self.busca if not self.fim else None}
        if rota.endswith("/heartbeat"):
            if self.vencido:
                self.vencido = False
                self.busca["fencingToken"] += 1
                raise FalhaPlataforma(409)
            return {"cancelamentoSolicitado": self.cancelar}
        if rota.endswith("/lotes"):
            self.lotes[dados["chaveLote"]] = dados["itens"]
            if self.cair:
                self.cair = False
                raise OSError("Confirmação perdida.")
        if rota.endswith("/finalizar"):
            self.fim = dados["situacao"]
        return {}


class Coletor:
    def listar(self, busca):
        return ["empresa-a", "empresa-b"]

    def extrair(self, busca, url):
        return {"nome": url}

    def fechar(self):
        pass


def agente(caminho, plataforma):
    return AgenteLocal(caminho, "https://plataforma.example", Coletor(), plataforma, lambda dados, _: dados)


def test_retoma_envio_sem_duplicar_apos_reinicio_e_perda_de_lease(tmp_path):
    plataforma = Plataforma()
    caminho = tmp_path / "fila.db"
    primeiro = agente(caminho, plataforma)
    primeiro.parear("codigo", "Meu computador")
    for _ in range(3):
        primeiro.ciclo()
    assert primeiro.diagnostico()["pendentes"] == 1
    plataforma.cair = True
    with pytest.raises(OSError):
        primeiro.ciclo()
    segundo = agente(caminho, plataforma)
    plataforma.vencido = True
    for _ in range(12):
        segundo.ciclo()
    assert plataforma.fim == "concluida"
    assert list(plataforma.lotes.values()) == [[{"nome": "empresa-a"}], [{"nome": "empresa-b"}]]
    assert segundo.diagnostico()["pendentes"] == 0


def test_cancelamento_impede_novos_envios(tmp_path):
    plataforma = Plataforma()
    local = agente(tmp_path / "fila.db", plataforma)
    local.parear("codigo", "Notebook")
    for _ in range(3):
        local.ciclo()
    plataforma.cancelar = True
    local.ciclo()
    assert plataforma.fim == "cancelada"
    assert not plataforma.lotes
    assert local.desconectar()["estado"] == "desconectado"


@pytest.mark.skipif(os.name != "nt", reason="DPAPI do Windows")
def test_windows_protege_credencial():
    original = b"teste-do-agente"
    protegido = transformarCredencial(original, True)
    assert original not in protegido
    assert transformarCredencial(protegido, False) == original


def test_cliente_exige_https_fora_do_loopback():
    with pytest.raises(ValueError):
        ConexaoPlataforma("http://plataforma.example")

def test_confirma_finalizacao_perdida_e_recebe_busca_seguinte(tmp_path):
    class ConfirmacaoPerdida(Plataforma):
        def enviar(self, rota, dados, credencial=None):
            if rota.endswith("/heartbeat") and self.fim:
                raise FalhaPlataforma(409)
            resposta = super().enviar(rota, dados, credencial)
            if rota.endswith("/finalizar") and self.busca["id"] == "busca1":
                raise OSError("Confirmação da conclusão perdida.")
            return resposta

    plataforma = ConfirmacaoPerdida()
    local = agente(tmp_path / "fila.db", plataforma)
    local.parear("codigo", "Notebook")
    with pytest.raises(OSError):
        for _ in range(12):
            local.ciclo()
    local.ciclo()
    assert not local.ciclo()
    plataforma.busca["id"] = "busca2"
    plataforma.fim = None
    for _ in range(12):
        local.ciclo()
    assert plataforma.fim == "concluida"
    assert len(plataforma.lotes) == 4


def test_renova_concessao_enquanto_o_coletor_esta_ocupado(tmp_path, monkeypatch):
    from threading import Event
    from backend.services import agente_local

    renovada = Event()
    coletando = Event()
    class PlataformaComPulso(Plataforma):
        def enviar(self, rota, dados, credencial=None):
            if rota.endswith("/heartbeat") and coletando.is_set():
                renovada.set()
            return super().enviar(rota, dados, credencial)

    class ColetaDemorada(Coletor):
        def listar(self, busca):
            coletando.set()
            assert renovada.wait(2)
            return super().listar(busca)

    monkeypatch.setattr(agente_local, "intervaloRenovacao", 0.01)
    local = agente(tmp_path / "fila.db", PlataformaComPulso())
    local.coletor = ColetaDemorada()
    local.parear("codigo", "Notebook")
    local.ciclo()
    local.ciclo()
    assert renovada.is_set()
