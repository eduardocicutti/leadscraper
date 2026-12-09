import hashlib
import os
import secrets
import shutil
import socket
import sqlite3
import subprocess
from contextlib import closing, contextmanager
from pathlib import Path
from uuid import uuid4

import pytest


RAIZ = Path(__file__).resolve().parents[1]


def criarAmostra(arquivo):
    empresa = str(uuid4())
    instante = "2026-12-02T14:00:00+00:00"
    autoria = dict(createdBy="assessor", updatedBy="assessor", createdAt=instante, updatedAt=instante)
    vinculo = dict(empresaId=empresa, organizationId="adapti-teste")
    with closing(sqlite3.connect(arquivo)) as banco:
        banco.execute("PRAGMA foreign_keys=ON")
        for migracao in sorted((RAIZ / "backend/migrations").glob("*.sql")):
            banco.executescript(migracao.read_text(encoding="utf-8"))

        def inserir(tabela, **valores):
            campos = ", ".join(valores)
            parametros = ", ".join("?" for campo in valores)
            banco.execute(f"INSERT INTO {tabela} ({campos}) VALUES ({parametros})", tuple(valores.values()))

        inserir("crm_empresa", id=empresa, organizationId="adapti-teste", nome="São Lucas",
                nomeNormalizado="sao lucas", arquivada=1, responsavel="assessor", **autoria)
        inserir("crm_contato", id=str(uuid4()), nome="Vitória", nomeNormalizado="vitoria",
                telefone="(27) 99999-1111", telefoneNormalizado="5527999991111", **autoria, **vinculo)
        inserir("crm_lead", id=str(uuid4()), situacao="qualificado", **autoria, **vinculo)
        inserir("crm_atividade", id=str(uuid4()), titulo="Retorno", tipo="ligacao", situacao="pendente",
                prazoData="2026-12-03", responsavel="assessor", autorNome="Comercial", **autoria, **vinculo)
        inserir("crm_evento", id=str(uuid4()), tipo="cadastro", descricao="Origem de teste",
                autorId="assessor", autorNome="Comercial", createdAt=instante, **vinculo)
        inserir("crm_origem_selecionada", selectedId=7, nomeOriginal="São Lucas",
                createdBy="assessor", createdAt=instante, **vinculo)
        inserir("crm_origem_historico", id=str(uuid4()), historicoId=1, leadId=2, historicoCriadoEm="2026-12-01 12:00:00",
                nomeOriginal="São Lucas", urlMapsOriginal="", createdBy="assessor", createdAt=instante, **vinculo)
        banco.commit()


def test_migracao_reenvio_conflito_e_restauracao(tmp_path):
    executaveis = os.environ.get("CRM_TESTE_POSTGRES_BIN")
    if not executaveis:
        pytest.skip("Informe CRM_TESTE_POSTGRES_BIN para executar o ensaio em PostgreSQL temporário")
    import psycopg
    from scripts.transferir_crm import TABELAS_CRM, transferirCrm

    pasta = Path(executaveis)
    senha = secrets.token_urlsafe(32)
    caminhoSenha = tmp_path / "credencial"
    caminhoSenha.write_text(senha, encoding="ascii")
    with socket.socket() as reserva:
        reserva.bind(("127.0.0.1", 0))
        porta = reserva.getsockname()[1]
    cluster = tmp_path / "origem"
    subprocess.run([pasta / "initdb", "-D", cluster, "-U", "ensaio", "--encoding=UTF8",
                    "--locale=C", "--auth=scram-sha-256", f"--pwfile={caminhoSenha}"], check=True)
    caminhoSenha.unlink()

    @contextmanager
    def executarBanco(diretorio):
        controle = [pasta / "pg_ctl", "-D", diretorio, "-w"]
        subprocess.run([*controle, "-l", tmp_path / "postgres.log", "-o", f"-h 127.0.0.1 -p {porta}", "start"], check=True)
        try:
            with psycopg.connect(host="127.0.0.1", port=porta, user="ensaio",
                                 password=senha, dbname="postgres", autocommit=True) as conexao:
                yield conexao
        finally:
            subprocess.run([*controle, "-m", "fast", "stop"], check=True)

    arquivo = tmp_path / "amostra.db"
    criarAmostra(arquivo)
    assinatura = hashlib.sha256(arquivo.read_bytes()).digest()
    esperado = {tabela: 1 for tabela in TABELAS_CRM}
    from io import BytesIO
    from pypdf import PdfWriter
    from backend.services.documentos import Biblioteca
    from backend.api.documentos import UploadDocumento
    import base64
    from psycopg.rows import dict_row

    projetoId = str(uuid4())
    memoria = BytesIO()
    escritor = PdfWriter()
    escritor.add_blank_page(width=200,height=200)
    escritor.write(memoria)
    assinaturaDocumento = hashlib.sha256(memoria.getvalue()).digest()
    with executarBanco(cluster) as banco:
        for migracao in sorted((RAIZ / "supabase/migrations").glob("*.sql")):
            banco.execute(migracao.read_text(encoding="utf-8"))
        assert transferirCrm(arquivo, banco) == esperado
        assert transferirCrm(arquivo, banco) == esperado
        banco.execute("UPDATE comercial.crm_evento SET descricao='Alteração após importação'")
        with pytest.raises(ValueError, match="Conflito"):
            transferirCrm(arquivo, banco)
        assert banco.execute("SELECT descricao FROM comercial.crm_evento").fetchone() == ("Alteração após importação",)
        banco.execute("UPDATE comercial.crm_evento SET descricao='Origem de teste'")
        with banco.cursor(row_factory=dict_row) as cursor:
            membro = cursor.execute("""INSERT INTO comercial.membro ("organizationId",nome,email,cargo,"equipeId")
                VALUES ('adapti-teste','Assessor','ensaio@example.invalid','presidente','comercial') RETURNING *""").fetchone()
            cursor.execute("""INSERT INTO comercial.projeto (id,"organizationId","empresaId","responsavelId","tipoProjeto",nome,escopo)
                SELECT %s,"organizationId",id,%s,'prospeccao','Projeto ensaio','Validação' FROM comercial.crm_empresa""",
                (projetoId,membro["id"]))
            with banco.transaction():
                biblioteca = Biblioteca(cursor,membro,True)
                documento = biblioteca.salvar(projetoId,UploadDocumento(nomeOriginal="amostra.pdf",conteudoBase64=base64.b64encode(memoria.getvalue()).decode(),
                    descricao="Relatório sintético",tipoDocumento="Relatório",participantes=[membro["id"]],chaveEnvio=uuid4(),ano=2026,servicoPrestado="Consultoria"))
    restaurado = tmp_path / "restaurado"
    shutil.copytree(cluster, restaurado)
    with executarBanco(restaurado) as banco:
        for tabela in TABELAS_CRM:
            assert banco.execute(f"SELECT count(*) FROM comercial.{tabela}").fetchone() == (1,)
        # a repetição confere todos os campos e vínculos do banco restaurado
        assert transferirCrm(arquivo, banco) == esperado
        with banco.cursor(row_factory=dict_row) as cursor:
            biblioteca = Biblioteca(cursor,membro,True)
            recuperados = biblioteca.listar(projetoId,1,"","", "")
            assert recuperados["itens"] == [documento]
            assert hashlib.sha256(biblioteca.baixar(documento["id"])["conteudo"]).digest() == assinaturaDocumento
    assert hashlib.sha256(arquivo.read_bytes()).digest() == assinatura
