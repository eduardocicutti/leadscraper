import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from threading import Event, Lock, Thread

from backend.adapters.conexao_agente import ConexaoPlataforma, FalhaPlataforma
from backend.adapters.credencial_windows import transformarCredencial
from backend.core.logging import logger


intervaloRenovacao = 15


class ColetorLocal:
    def __init__(self):
        self.navegador = None
        self.scraper = None

    def abrir(self, busca):
        if self.navegador is None:
            from backend.adapters.browser_factory import create_browser
            from backend.scrapers.google_maps import GoogleMapsScraper

            self.navegador = create_browser()
            self.navegador.launch()
            self.scraper = GoogleMapsScraper(self.navegador, busca["id"])

    def listar(self, busca):
        self.abrir(busca)
        return self.scraper.collect_place_urls(busca["segmento"], busca["municipio"], busca["uf"], busca["quantidade"])

    def extrair(self, busca, url):
        self.abrir(busca)
        lead = self.scraper.extract_lead(url, busca["segmento"], busca["municipio"], busca["uf"], "")
        limites = {"nome": 500, "telefone": 128, "site": 2048, "endereco": 500}
        return {chave: str(lead[chave]).strip()[:limite] for chave, limite in limites.items() if lead.get(chave)} | {
            "municipio": busca["municipio"], "uf": busca["uf"], "segmento": busca["segmento"],
        }

    def fechar(self):
        try:
            if self.navegador is not None:
                self.navegador.close()
        finally:
            self.navegador = self.scraper = None


class AgenteLocal:
    def __init__(self, caminho, endereco, coletor=None, plataforma=None, proteger=transformarCredencial):
        self.caminho = caminho
        self.endereco = endereco.rstrip("/")
        self.plataforma = plataforma
        self.proteger = proteger
        self.coletor = coletor or ColetorLocal()
        self.trava = Lock()
        self.parar = Event()
        self.acordar = Event()
        self.thread = None
        self.erro = None
        self.revogado = False
        with self.banco() as banco:
            banco.executescript("""
                CREATE TABLE IF NOT EXISTS dispositivo (
                    id TEXT PRIMARY KEY, nome TEXT NOT NULL, credencial BLOB NOT NULL, endereco TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS trabalho (
                    id TEXT PRIMARY KEY, busca TEXT NOT NULL, urls TEXT, indice INTEGER DEFAULT 0,
                    falhas INTEGER DEFAULT 0, fim TEXT
                );
                CREATE TABLE IF NOT EXISTS envios (
                    buscaId TEXT NOT NULL, chave TEXT PRIMARY KEY, item TEXT NOT NULL
                );
            """)

    @contextmanager
    def banco(self):
        conexao = sqlite3.connect(self.caminho, timeout=5)
        conexao.row_factory = sqlite3.Row
        try:
            with conexao:
                yield conexao
        finally:
            conexao.close()

    def cliente(self):
        return self.plataforma or ConexaoPlataforma(self.endereco)

    def diagnostico(self):
        with self.banco() as banco:
            perfil = banco.execute("SELECT id, nome FROM dispositivo").fetchone()
            pendentes = banco.execute("SELECT count(*) FROM envios").fetchone()[0]
        estado = "desconectado"
        if perfil:
            estado = "revogado" if self.revogado else ("aguardando" if self.erro else "conectado")
        return {"estado": estado, "dispositivoId": perfil["id"] if perfil else None,
                "nome": perfil["nome"] if perfil else None, "versaoProtocolo": 1,
                "pendentes": pendentes, "erro": self.erro}

    def parear(self, codigo, nome):
        with self.trava, self.banco() as banco:
            if banco.execute("SELECT 1 FROM dispositivo").fetchone():
                raise ValueError("Desconecte o dispositivo antes de parear novamente.")
            self.proteger(b"verificar", True)
            resposta = self.cliente().enviar("/conectar", {"codigo": codigo, "nome": nome, "versaoProtocolo": 1})
            segredo = self.proteger(resposta["credencial"].encode(), True)
            banco.execute("INSERT INTO dispositivo VALUES (?, ?, ?, ?)", (resposta["dispositivoId"], nome, segredo, self.endereco))
            self.erro = None
            self.revogado = False
        self.acordar.set()
        return self.diagnostico()

    def credencial(self, perfil):
        if perfil["endereco"] != self.endereco:
            raise ValueError("O dispositivo estÃ¡ vinculado a outro endereÃ§o de plataforma.")
        return self.proteger(perfil["credencial"], False).decode()

    def desconectar(self):
        with self.trava, self.banco() as banco:
            perfil = banco.execute("SELECT * FROM dispositivo").fetchone()
            if perfil:
                try:
                    self.cliente().enviar("/desconectar", {}, self.credencial(perfil))
                except FalhaPlataforma as erro:
                    if erro.status != 401:
                        raise
            for tabela in ("envios", "trabalho", "dispositivo"):
                banco.execute("DELETE FROM " + tabela)
            self.revogado = False
            self.erro = None
        return self.diagnostico()

    def ciclo(self):
        with self.trava, self.banco() as banco:
            perfil = banco.execute("SELECT * FROM dispositivo").fetchone()
            if not perfil or self.revogado:
                self.coletor.fechar()
                return False
            credencial = self.credencial(perfil)
            cliente = self.cliente()
            def enviar(rota, dados):
                return cliente.enviar(rota, dados, credencial)

            trabalho = banco.execute("SELECT * FROM trabalho WHERE json_extract(busca, '$.fencingToken') IS NOT NULL").fetchone()
            if not trabalho:
                busca = enviar("/claim", {})["busca"]
                self.erro = None
                if not busca:
                    self.coletor.fechar()
                    return False
                banco.execute("""INSERT INTO trabalho(id,busca) VALUES (?,?)
                    ON CONFLICT(id) DO UPDATE SET busca=excluded.busca""", (busca["id"], json.dumps(busca)))
                return True
            busca = json.loads(trabalho["busca"])
            prefixo = "/buscas/" + str(busca["id"])
            vinculo = {"fencingToken": busca["fencingToken"]}
            try:
                pulso = enviar(prefixo + "/heartbeat", vinculo | {"processados": trabalho["indice"], "falhas": trabalho["falhas"]})
                self.erro = None
                fim = "cancelada" if pulso["cancelamentoSolicitado"] else trabalho["fim"]
                lote = banco.execute("SELECT * FROM envios WHERE buscaId=?", (busca["id"],)).fetchone()
                if lote and fim != "cancelada":
                    enviar(prefixo + "/lotes", vinculo | {"chaveLote": lote["chave"], "itens": [json.loads(lote["item"])]})
                    banco.execute("DELETE FROM envios WHERE chave=?", (lote["chave"],))
                elif fim:
                    enviar(prefixo + "/finalizar", vinculo | {"situacao": fim})
                    if fim == "cancelada":
                        busca["fencingToken"] = None
                        banco.execute("UPDATE trabalho SET busca=?,fim=NULL WHERE id=?", (json.dumps(busca), busca["id"]))
                    else:
                        banco.execute("DELETE FROM trabalho WHERE id=?", (busca["id"],))
                    self.coletor.fechar()
                else:
                    with self.renovarDuranteColeta(enviar, prefixo, vinculo, trabalho):
                        self.processar(banco, busca, trabalho)
            except FalhaPlataforma as erro:
                if erro.status != 409:
                    raise
                busca["fencingToken"] = None
                banco.execute("UPDATE trabalho SET busca=? WHERE id=?", (json.dumps(busca), busca["id"]))
                self.coletor.fechar()
            return True

    @contextmanager
    def renovarDuranteColeta(self, enviar, prefixo, vinculo, trabalho):
        concluido = Event()
        def renovar():
            while not concluido.wait(intervaloRenovacao):
                try:
                    resposta = enviar(prefixo + "/heartbeat", vinculo | {
                        "processados": trabalho["indice"], "falhas": trabalho["falhas"],
                    })
                except (OSError, FalhaPlataforma, ValueError):
                    return
                if resposta.get("cancelamentoSolicitado"):
                    return
        renovacao = Thread(target=renovar, name="renovar-execucao", daemon=True)
        renovacao.start()
        try:
            yield
        finally:
            concluido.set()
            renovacao.join()

    def processar(self, banco, busca, trabalho):
        buscaId = busca["id"]
        if trabalho["urls"] is None:
            try:
                urls = list(dict.fromkeys(self.coletor.listar(busca)))[:busca["quantidade"]]
            except Exception:
                banco.execute("UPDATE trabalho SET fim='falha' WHERE id=?", (buscaId,))
            else:
                banco.execute("UPDATE trabalho SET urls=? WHERE id=?", (json.dumps(urls), buscaId))
            return
        urls = json.loads(trabalho["urls"])
        indice = trabalho["indice"]
        if indice >= len(urls):
            fim = "falha" if indice and indice == trabalho["falhas"] else "concluida"
            banco.execute("UPDATE trabalho SET fim=? WHERE id=?", (fim, buscaId))
            return
        try:
            item = self.coletor.extrair(busca, urls[indice])
            if not item.get("nome"):
                raise ValueError("Estabelecimento sem nome.")
        except Exception:
            banco.execute("UPDATE trabalho SET falhas=falhas+1 WHERE id=?", (buscaId,))
        else:
            chave = f"{buscaId}-{indice}"
            banco.execute("INSERT INTO envios VALUES (?,?,?)", (buscaId, chave, json.dumps(item)))
        banco.execute("UPDATE trabalho SET indice=indice+1 WHERE id=?", (buscaId,))

    def executar(self):
        try:
            while not self.parar.is_set():
                try:
                    ativo = self.ciclo()
                except FalhaPlataforma as erro:
                    self.revogado = erro.status == 401
                    self.erro = "Dispositivo revogado." if self.revogado else str(erro)
                    ativo = False
                except (OSError, ValueError, KeyError, sqlite3.Error):
                    self.erro = "Confira a conexÃ£o com a plataforma e a configuraÃ§Ã£o do agente."
                    ativo = False
                except Exception:
                    logger.exception("Falha no ciclo do agente local.")
                    self.erro = "Falha ao executar a coleta no dispositivo."
                    ativo = False
                if not ativo:
                    self.acordar.wait(5)
                    self.acordar.clear()
        finally:
            self.coletor.fechar()

    def iniciar(self):
        self.thread = Thread(target=self.executar, name="agente-local", daemon=True)
        self.thread.start()

    def encerrar(self):
        self.parar.set()
        self.acordar.set()
        if self.thread:
            self.thread.join()


def criarAgenteLocal():
    pasta = Path(os.getenv("DB_PATH", "banco.db")).resolve().parent
    return AgenteLocal(pasta / "agente-local.db", os.getenv("CRM_PLATAFORMA_URL", ""))
