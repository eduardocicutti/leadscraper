from __future__ import annotations

import hashlib
import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Literal
from uuid import UUID, uuid4

from fastapi import HTTPException

from backend.services.arquivo_documento import validarArquivo

if TYPE_CHECKING:
    from backend.api.documentos import EditarDocumento, UploadDocumento


OrdemDocumentos = Literal["dataDesc", "dataAsc", "nomeAsc", "nomeDesc"]
EXPRESSAO_NOME = "coalesce(a.nome_exibido, a.nome)"


def normalizarConsulta(expressao: str) -> str:
    return (
        f"lower(translate({expressao},"
        "'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç',"
        "'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'))"
    )


ORDENS = {
    "dataDesc": "a.criado_em DESC",
    "dataAsc": "a.criado_em ASC",
    "nomeAsc": f"{normalizarConsulta(EXPRESSAO_NOME)} ASC",
    "nomeDesc": f"{normalizarConsulta(EXPRESSAO_NOME)} DESC",
}


def traduzir(valor: str, origem: str, destino: str) -> str:
    return valor.translate(str.maketrans(origem, destino))


def apresentarPasta(projeto: dict, servico: str | None, ano: int | None) -> dict:
    return {
        **projeto, "servicoPrestado": servico, "ano": ano,
        "tituloPasta": f'Projeto {projeto["empresaNome"]} - {servico} - {ano}' if ano else None,
    }


@contextmanager
def biblioteca(ator, escrita=False):
    if isinstance(ator, dict):
        from backend.services.tarefas import conexaoAtiva
        with conexaoAtiva(ator) as banco:
            yield Biblioteca(banco, ator, True)
    else:
        from backend.repositories import database
        database.ensure_db_ready()
        with database.db_lock, closing(sqlite3.connect(database.db_file_path)) as banco, banco:
            banco.row_factory = sqlite3.Row
            banco.create_function("translate", 3, traduzir, deterministic=True)
            banco.execute("PRAGMA foreign_keys=ON")
            banco.execute("BEGIN IMMEDIATE" if escrita else "BEGIN")
            yield Biblioteca(banco, ator, False)


class Biblioteca:
    def __init__(self, banco, ator, remoto):
        self.banco = banco
        self.ator = ator
        self.remoto = remoto
        self.autor = str(ator["id"]) if remoto else ator.actorId

    def executar(self, comando, valores=()):
        esquema = "comercial." if self.remoto else ""
        comando = comando.replace("biblioteca.", esquema)
        if self.remoto:
            comando = comando.replace("?", "%s")
        return self.banco.execute(comando, valores)

    def consultaProjetos(self) -> tuple[str, tuple]:
        if self.remoto:
            from backend.services.carteira import consultaRecurso
            return consultaRecurso("projeto"), (self.ator["id"],)
        return ('''SELECT p.id,p.nome,p.empresaId AS "empresaId",e.nome AS "empresaNome", true AS "podeEditar"
            FROM crm_projeto p JOIN crm_empresa e ON p.empresaId=e.id WHERE p.organizationId=?''',
            (self.ator.organizationId,))

    def projetos(self, pagina, busca):
        consulta, valores = self.consultaProjetos()
        consulta = ''' FROM ('''+consulta+''') p LEFT JOIN biblioteca.documento_pasta f ON f.projeto_id=p.id
            WHERE (lower(p.nome) LIKE lower(?) OR lower(p."empresaNome") LIKE lower(?) OR lower(f.servico) LIKE lower(?))'''
        valores += ("%"+busca+"%",)*3
        total = self.executar("SELECT count(*) AS n"+consulta,valores).fetchone()["n"]
        campos = 'SELECT p.id,p.nome,p."empresaId",p."empresaNome",p."podeEditar",f.servico,f.ano'
        linhas = self.executar(campos+consulta+' ORDER BY p.nome,p.id LIMIT 25 OFFSET ?', (*valores, (pagina-1)*25))
        itens = [apresentarPasta(
            {campo: linha[campo] for campo in ("id", "nome", "empresaId", "empresaNome")}
            | {"podeEditar": bool(linha["podeEditar"])},
            linha["servico"], linha["ano"],
        ) for linha in linhas]
        return {"itens":itens,"total":total,"pagina":pagina}

    def conferirProjeto(self, projetoId, editar=False):
        if self.remoto:
            from backend.services.carteira import carregar
            return carregar(self.banco,self.ator,"projeto",projetoId,editar)
        consulta, valores = self.consultaProjetos()
        projeto = self.executar(consulta+" AND p.id=?", (*valores, projetoId)).fetchone()
        if not projeto:
            raise HTTPException(404,"Projeto não encontrado.")
        return projeto

    def pastaProjeto(self, projeto) -> dict:
        pasta = self.executar(
            "SELECT servico,ano FROM biblioteca.documento_pasta WHERE projeto_id=?", (projeto["id"],),
        ).fetchone()
        return apresentarPasta(
            {campo: projeto[campo] for campo in ("id", "nome", "empresaId", "empresaNome")}
            | {"podeEditar": bool(projeto["podeEditar"])},
            pasta["servico"] if pasta else None, pasta["ano"] if pasta else None,
        )

    def participantes(self):
        if self.remoto:
            return [dict(linha) for linha in self.executar('SELECT id,nome FROM comercial.membro WHERE ativo AND "organizationId"=? ORDER BY nome,id',(self.ator["organizationId"],))]
        from backend.domain.crm import ContextoLocal
        nomes = {self.ator.nome}
        nomes.update(linha["nome"] for linha in self.executar("""SELECT responsavel AS nome FROM crm_empresa WHERE organizationId=?
            UNION SELECT responsavel FROM crm_projeto WHERE organizationId=? UNION SELECT autorNome FROM crm_evento WHERE organizationId=?""",(self.ator.organizationId,)*3) if linha["nome"])
        return [{"id":ContextoLocal(nome,self.ator.organizationId).actorId,"nome":nome} for nome in sorted(nomes)]

    def apresentarArquivos(self, linhas, pasta: dict | None = None) -> list[dict]:
        itens = [dict(linha, participantes=[]) for linha in linhas]
        if not itens:
            return itens
        itensPorId = {item["id"]: item for item in itens}
        marcadores = ", ".join("?" for item in itens)
        consulta = f"""
            SELECT arquivo_id, membro_id AS id, nome FROM biblioteca.documento_participante
            WHERE arquivo_id IN ({marcadores}) ORDER BY nome, membro_id
        """
        for participante in self.executar(consulta, tuple(itensPorId)):
            itensPorId[participante["arquivo_id"]]["participantes"].append({
                "id": participante["id"], "nome": participante["nome"],
            })
        for item in itens:
            if pasta is not None:
                item.update(projetoId=pasta["id"], projetoNome=pasta["nome"],
                            empresaId=pasta["empresaId"], empresaNome=pasta["empresaNome"],
                            podeEditar=pasta["podeEditar"])
            item["podeEditar"] = bool(item["podeEditar"])
            item["projeto"] = pasta if pasta is not None else apresentarPasta({
                "id": item["projetoId"], "nome": item["projetoNome"], "empresaId": item["empresaId"],
                "empresaNome": item["empresaNome"], "podeEditar": item["podeEditar"],
            }, item.pop("servico"), item.pop("ano"))
        return itens

    def indice(
        self, pagina: int, tamanho: int, busca: str, tipoDocumento: str, projetoId: UUID | None,
        participanteId: UUID | None, ordem: OrdemDocumentos,
    ) -> dict:
        consulta, valores = self.consultaProjetos()
        consulta = f"""
            FROM biblioteca.documento_arquivo a JOIN ({consulta}) p ON p.id=a.projeto_id
            JOIN biblioteca.documento_pasta pasta ON pasta.projeto_id=a.projeto_id
            WHERE a.excluido_em IS NULL
        """
        tiposDocumento = [
            linha["tipo"] for linha in self.executar(
                f"SELECT DISTINCT a.tipo{consulta} ORDER BY a.tipo", valores,
            )
        ]
        if projetoId is not None:
            consulta += " AND a.projeto_id=?"
            valores += (str(projetoId),)
        if tipoDocumento.strip():
            consulta += f" AND {normalizarConsulta('a.tipo')}={normalizarConsulta('?')}"
            valores += (tipoDocumento.strip(),)
        if participanteId is not None:
            consulta += FILTRO_PARTICIPANTE
            valores += (str(participanteId),)
        termo = busca.strip()
        if termo:
            conter = "strpos" if self.remoto else "instr"
            campos = (EXPRESSAO_NOME, "a.nome", "p.nome", 'p."empresaNome"', "a.descricao")
            expressoes = [
                f"{conter}({normalizarConsulta(campo)}, {normalizarConsulta('?')})>0"
                for campo in campos
            ]
            consulta += " AND (" + " OR ".join(expressoes) + ")"
            valores += (termo,) * len(campos)
        total = self.executar("SELECT count(*) AS total"+consulta, valores).fetchone()["total"]
        camposProjeto = (',p.id AS "projetoId",p.nome AS "projetoNome",p."empresaId",p."empresaNome",'
                         'p."podeEditar",pasta.servico,pasta.ano')
        linhas = self.executar(
            CAMPOS + camposProjeto + consulta + f" ORDER BY {ORDENS[ordem]},a.id LIMIT ? OFFSET ?",
            (*valores, tamanho, (pagina - 1) * tamanho),
        )
        return {"itens": self.apresentarArquivos(linhas), "total": total, "pagina": pagina,
                "tamanhoPagina": tamanho, "tiposDocumento": tiposDocumento}

    def listar(self, projetoId, pagina, tipo, participante, busca):
        projeto = self.conferirProjeto(projetoId)
        consulta=" FROM biblioteca.documento_arquivo a WHERE a.projeto_id=? AND a.excluido_em IS NULL"
        valores=[projetoId]
        for campo,valor in (("tipo",tipo),("descricao",busca)):
            if valor:
                consulta+=f" AND lower(a.{campo}) LIKE lower(?)"
                valores.append("%"+valor+"%")
        if participante:
            consulta+=FILTRO_PARTICIPANTE
            valores.append(participante)
        total=self.executar("SELECT count(*) AS n"+consulta,valores).fetchone()["n"]
        linhas = self.executar(
            CAMPOS+consulta+" ORDER BY a.criado_em DESC,a.id LIMIT 25 OFFSET ?", (*valores, (pagina-1)*25),
        ).fetchall()
        itens = self.apresentarArquivos(linhas, self.pastaProjeto(projeto))
        return {"itens":itens,"total":total,"pagina":pagina}

    def auditar(self, arquivo, acao):
        self.executar("INSERT INTO biblioteca.documento_evento(id,arquivo_id,autor,acao,criado_em) VALUES(?,?,?,?,?)",(str(uuid4()),arquivo,self.autor,acao,datetime.now(timezone.utc).isoformat()))

    def validarParticipantes(self, participantes: list[UUID], arquivo: str | None = None) -> dict[str, str]:
        membros = {}
        if arquivo is not None:
            membros = {linha["membro_id"]: linha["nome"] for linha in self.executar(
                "SELECT membro_id,nome FROM biblioteca.documento_participante WHERE arquivo_id=?", (arquivo,),
            )}
        membros.update({str(p["id"]): p["nome"] for p in self.participantes()})
        selecionados = dict.fromkeys(map(str, participantes))
        if any(membro not in membros for membro in selecionados):
            raise HTTPException(422, "Selecione membros disponíveis nesta organização.")
        return {membro: membros[membro] for membro in selecionados}

    def gravarParticipantes(self, arquivo: str, participantes: dict[str, str]) -> None:
        for membro, nome in participantes.items():
            self.executar("INSERT INTO biblioteca.documento_participante VALUES(?,?,?)", (arquivo, membro, nome))

    def apresentarArquivo(self, arquivo: str, projeto) -> dict:
        linha = self.executar(CAMPOS + " FROM biblioteca.documento_arquivo a WHERE a.id=?", (arquivo,)).fetchone()
        return self.apresentarArquivos([linha], self.pastaProjeto(projeto))[0]

    def salvar(self, projetoId: str, entrada: UploadDocumento) -> dict:
        projeto = self.conferirProjeto(projetoId, True)
        mime, conteudo = validarArquivo(entrada.nomeOriginal,entrada.conteudoBase64)
        camposAssinatura = {"conteudoBase64"}
        # mantem a assinatura dos uploads anteriores ao campo nome exibido
        if entrada.nomeExibido is None:
            camposAssinatura.add("nomeExibido")
        dadosEnvio = entrada.model_dump(mode="json", exclude=camposAssinatura)
        assinatura = hashlib.sha256(conteudo + json.dumps(dadosEnvio, sort_keys=True).encode()).hexdigest()
        existente = self.executar(
            """SELECT id,assinatura,excluido_em FROM biblioteca.documento_arquivo
                WHERE projeto_id=? AND autor=? AND chave_envio=?""",
            (projetoId,self.autor,str(entrada.chaveEnvio)),
        ).fetchone()
        if existente:
            if existente["excluido_em"]:
                raise HTTPException(409, "O documento deste envio foi excluído.")
            if existente["assinatura"] != assinatura:
                raise HTTPException(409,"Esta confirmação já foi usada com outros dados.")
            return self.apresentarArquivo(existente["id"], projeto)
        participantes = self.validarParticipantes(entrada.participantes)
        pasta=self.executar("SELECT servico,ano FROM biblioteca.documento_pasta WHERE projeto_id=?",(projetoId,)).fetchone()
        if not pasta:
            if not entrada.servicoPrestado or not entrada.ano:
                raise HTTPException(422,"Informe o serviço prestado e o ano do projeto.")
            self.executar("INSERT INTO biblioteca.documento_pasta(projeto_id,servico,ano) VALUES(?,?,?)",(projetoId,entrada.servicoPrestado,entrada.ano))
        elif (entrada.servicoPrestado and entrada.servicoPrestado!=pasta["servico"]) or (entrada.ano and entrada.ano!=pasta["ano"]):
            raise HTTPException(409,"Confira os dados atuais da pasta do projeto.")
        arquivo=str(uuid4())
        grupo,versao=arquivo,1
        if entrada.substituiId:
            anterior = self.executar(
                """SELECT grupo,versao FROM biblioteca.documento_arquivo
                    WHERE id=? AND projeto_id=? AND excluido_em IS NULL""",
                (str(entrada.substituiId), projetoId),
            ).fetchone()
            if not anterior:
                raise HTTPException(404,"Versão anterior não encontrada.")
            grupo=anterior["grupo"]
            versoes = self.executar(
                """SELECT max(versao) AS ultima,
                    max(CASE WHEN excluido_em IS NULL THEN versao END) AS "ultimaDisponivel"
                    FROM biblioteca.documento_arquivo WHERE grupo=?""", (grupo,),
            ).fetchone()
            if anterior["versao"] != versoes["ultimaDisponivel"]:
                raise HTTPException(409,"Selecione a versão mais recente para substituir.")
            versao=versoes["ultima"]+1
        self.executar("""INSERT INTO biblioteca.documento_arquivo(
            id,projeto_id,nome,nome_exibido,tipo,descricao,autor,criado_em,mime,conteudo,assinatura,chave_envio,grupo,versao)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (arquivo, projetoId, entrada.nomeOriginal, entrada.nomeExibido, entrada.tipoDocumento, entrada.descricao,
             self.autor, datetime.now(timezone.utc).isoformat(), mime, conteudo, assinatura, str(entrada.chaveEnvio), grupo, versao),
        )
        self.gravarParticipantes(arquivo, participantes)
        self.auditar(arquivo,"substituicao" if entrada.substituiId else "envio")
        return self.apresentarArquivo(arquivo, projeto)

    def projetoDoArquivo(self, arquivo: str, editar: bool = False):
        linha = self.executar(
            "SELECT projeto_id FROM biblioteca.documento_arquivo WHERE id=? AND excluido_em IS NULL",
            (arquivo,),
        ).fetchone()
        if not linha:
            raise HTTPException(404, "Documento não encontrado.")
        return self.conferirProjeto(str(linha["projeto_id"]), editar)

    def editar(self, arquivo: str, entrada: EditarDocumento) -> dict:
        projeto = self.projetoDoArquivo(arquivo, editar=True)
        participantes = self.validarParticipantes(entrada.participantes, arquivo)
        alteracao = self.executar(
            """UPDATE biblioteca.documento_arquivo
                SET nome_exibido=?, tipo=?, descricao=?, revisao_metadados=revisao_metadados+1
                WHERE id=? AND excluido_em IS NULL AND revisao_metadados=?""",
            (entrada.nomeExibido, entrada.tipoDocumento, entrada.descricao, arquivo, entrada.revisaoMetadados),
        )
        if alteracao.rowcount != 1:
            raise HTTPException(409, "O documento mudou. Reabra a edição para conferir os dados atuais.")
        self.executar("DELETE FROM biblioteca.documento_participante WHERE arquivo_id=?", (arquivo,))
        self.gravarParticipantes(arquivo, participantes)
        self.auditar(arquivo, "edicao")
        return self.apresentarArquivo(arquivo, projeto)

    def excluir(self, arquivo: str) -> None:
        self.projetoDoArquivo(arquivo, editar=True)
        # preserva a trilha de auditoria e a numeracao; remove os bytes e dados de exibicao
        exclusao = self.executar(
            """UPDATE biblioteca.documento_arquivo SET
                    excluido_em=?, conteudo=?, nome='', nome_exibido=NULL, tipo='', descricao=''
                WHERE id=? AND excluido_em IS NULL""",
            (datetime.now(timezone.utc).isoformat(), b"", arquivo),
        )
        if exclusao.rowcount != 1:
            raise HTTPException(404, "Documento não encontrado.")
        self.executar("DELETE FROM biblioteca.documento_participante WHERE arquivo_id=?", (arquivo,))
        self.auditar(arquivo, "exclusao")

    def baixar(self, arquivo: str):
        self.projetoDoArquivo(arquivo)
        linha = self.executar(
            "SELECT nome,mime,conteudo FROM biblioteca.documento_arquivo WHERE id=? AND excluido_em IS NULL",
            (arquivo,),
        ).fetchone()
        if not linha:
            raise HTTPException(404, "Documento não encontrado.")
        self.auditar(arquivo, "download")
        return linha


CAMPOS = f'''SELECT a.id,a.nome AS "nomeOriginal",{EXPRESSAO_NOME} AS "nomeExibido",
    a.tipo AS "tipoDocumento",a.descricao,a.versao,a.criado_em AS "criadoEm",a.autor,a.grupo,a.mime,
    length(a.conteudo) AS tamanho,a.revisao_metadados AS "revisaoMetadados"'''
FILTRO_PARTICIPANTE = """ AND EXISTS(SELECT 1 FROM biblioteca.documento_participante participante
    WHERE participante.arquivo_id=a.id AND participante.membro_id=?)"""
