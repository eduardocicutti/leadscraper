import argparse
import os
import sqlite3
from contextlib import closing
from datetime import date, datetime
from pathlib import Path
from uuid import UUID


import psycopg
from psycopg import sql


TABELAS_CRM = (
    "crm_empresa", "crm_contato", "crm_lead", "crm_atividade",
    "crm_evento", "crm_origem_selecionada", "crm_origem_historico",
)
CAMPOS_INSTANTE = {"createdAt", "updatedAt", "concluidaEm"}


def valorComTipo(campo: str, valor):
    if valor is None:
        return None
    if campo in {"id", "empresaId"}:
        return UUID(valor)
    if campo == "arquivada":
        if valor not in (0, 1):
            raise ValueError("Indicador de arquivamento inválido")
        return bool(valor)
    if campo == "prazoData":
        return date.fromisoformat(valor)
    if campo in CAMPOS_INSTANTE:
        instante = datetime.fromisoformat(valor)
        if instante.tzinfo is None:

            raise ValueError(f"Fuso ausente em {campo}")

        return instante
    return valor


def transferirCrm(origem: Path, destino: psycopg.Connection) -> dict[str, int]:
    """Importa o CRM de uma cópia SQLite consistente em uma única transação."""
    contagens = {}
    with closing(sqlite3.connect(origem.resolve().as_uri() + "?mode=ro", uri=True)) as leitura:
        leitura.execute("BEGIN")
        with destino.transaction():
            for tabela in TABELAS_CRM:
                campos = [linha[1] for linha in leitura.execute(f'PRAGMA table_info("{tabela}")')]
                colunasDestino = destino.execute(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_schema='comercial' AND table_name=%s", (tabela,)
                ).fetchall()
                if not campos or set(campos) != {coluna for coluna, in colunasDestino}:
                    raise ValueError(f"Colunas incompatíveis em {tabela}")
                tabelaSql = sql.Identifier("comercial", tabela)
                camposSql = sql.SQL(", ").join(map(sql.Identifier, campos))
                parametros = sql.SQL(", ").join(sql.Placeholder() for campo in campos)
                chave = ["organizationId", "selectedId"] if tabela == "crm_origem_selecionada" else ["id"]
                criterio = sql.SQL(" AND ").join(
                    sql.SQL("{} = %s").format(sql.Identifier(campo)) for campo in chave
                )
                inserir = sql.SQL("INSERT INTO {} ({}) VALUES ({}) ON CONFLICT DO NOTHING").format(
                    tabelaSql, camposSql, parametros
                )
                conferir = sql.SQL("SELECT {} FROM {} WHERE {} FOR SHARE").format(camposSql, tabelaSql, criterio)
                nomesSqlite = ", ".join('"' + campo + '"' for campo in campos)
                contagens[tabela] = 0
                for registro in leitura.execute(f'SELECT {nomesSqlite} FROM "{tabela}"'):
                    valores = tuple(valorComTipo(campo, valor) for campo, valor in zip(campos, registro))
                    destino.execute(inserir, valores)
                    chaveRegistro = tuple(valores[campos.index(campo)] for campo in chave)
                    if destino.execute(conferir, chaveRegistro).fetchone() != valores:
                        raise ValueError(f"Conflito de conteúdo em {tabela}. Transferência cancelada.")
                    contagens[tabela] += 1
    return contagens


if __name__ == "__main__":
    argumentos = argparse.ArgumentParser(description="Transfere as sete tabelas CRM de uma cópia SQLite.")
    argumentos.add_argument("origem", type=Path)
    opcoes = argumentos.parse_args()
    with psycopg.connect(os.environ["CRM_POSTGRES_DSN"]) as destino:
        print(transferirCrm(opcoes.origem, destino))
