import hashlib
import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import HTTPException

from backend.services.arquivo_documento import validarArquivo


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

    def projetos(self, pagina, busca):
        if self.remoto:
            from backend.services.carteira import consultaRecurso
            consulta = consultaRecurso("projeto")
            valores = [self.ator["id"]]
        else:
            consulta = '''SELECT p.id,p.nome,p.empresaId AS "empresaId",e.nome AS "empresaNome"
                FROM crm_projeto p JOIN crm_empresa e ON p.empresaId=e.id WHERE p.organizationId=?'''
            valores = [self.ator.organizationId]
        consulta = ''' FROM ('''+consulta+''') p LEFT JOIN biblioteca.documento_pasta f ON f.projeto_id=p.id
            WHERE (lower(p.nome) LIKE lower(?) OR lower(p."empresaNome") LIKE lower(?) OR lower(f.servico) LIKE lower(?))'''
        valores += ["%"+busca+"%"]*3
        total = self.executar("SELECT count(*) AS n"+consulta,valores).fetchone()["n"]
        itens=[]
        for linha in self.executar('SELECT p.id,p.nome,p."empresaId",p."empresaNome",f.servico,f.ano'+consulta+' ORDER BY p.nome,p.id LIMIT 25 OFFSET ?',[*valores,(pagina-1)*25]):
            item=dict(linha)
            item["servicoPrestado"]=item.pop("servico")
            item["tituloPasta"]=f'Projeto {item["empresaNome"]} - {item["servicoPrestado"]} - {item["ano"]}' if item["ano"] else None
            itens.append(item)
        return {"itens":itens,"total":total,"pagina":pagina}

    def conferirProjeto(self, projetoId, editar=False):
        if self.remoto:
            from backend.services.carteira import carregar
            carregar(self.banco,self.ator,"projeto",projetoId,editar)
        elif not self.executar("SELECT id FROM crm_projeto WHERE id=? AND organizationId=?", (projetoId,self.ator.organizationId)).fetchone():
            raise HTTPException(404,"Projeto não encontrado.")

    def participantes(self):
        if self.remoto:
            return [dict(linha) for linha in self.executar('SELECT id,nome FROM comercial.membro WHERE ativo AND "organizationId"=? ORDER BY nome,id',(self.ator["organizationId"],))]
        from backend.domain.crm import ContextoLocal
        nomes = {self.ator.nome}
        nomes.update(linha["nome"] for linha in self.executar("""SELECT responsavel AS nome FROM crm_empresa WHERE organizationId=?
            UNION SELECT responsavel FROM crm_projeto WHERE organizationId=? UNION SELECT autorNome FROM crm_evento WHERE organizationId=?""",(self.ator.organizationId,)*3) if linha["nome"])
        return [{"id":ContextoLocal(nome,self.ator.organizationId).actorId,"nome":nome} for nome in sorted(nomes)]

    def apresentar(self, linha):
        item=dict(linha)
        item["participantes"]=[dict(p) for p in self.executar("SELECT membro_id AS id,nome FROM biblioteca.documento_participante WHERE arquivo_id=? ORDER BY nome,membro_id",(item["id"],))]
        return item

    def listar(self, projetoId, pagina, tipo, participante, busca):
        self.conferirProjeto(projetoId)
        consulta=" FROM biblioteca.documento_arquivo a WHERE a.projeto_id=?"
        valores=[projetoId]
        for campo,valor in (("tipo",tipo),("descricao",busca)):
            if valor:
                consulta+=f" AND lower(a.{campo}) LIKE lower(?)"
                valores.append("%"+valor+"%")
        if participante:
            consulta+=" AND EXISTS(SELECT 1 FROM biblioteca.documento_participante p WHERE p.arquivo_id=a.id AND p.membro_id=?)"
            valores.append(participante)
        total=self.executar("SELECT count(*) AS n"+consulta,valores).fetchone()["n"]
        itens=[self.apresentar(linha) for linha in self.executar(CAMPOS+consulta+" ORDER BY a.criado_em DESC,a.id LIMIT 25 OFFSET ?",[*valores,(pagina-1)*25])]
        return {"itens":itens,"total":total,"pagina":pagina}

    def auditar(self, arquivo, acao):
        self.executar("INSERT INTO biblioteca.documento_evento(id,arquivo_id,autor,acao,criado_em) VALUES(?,?,?,?,?)",(str(uuid4()),arquivo,self.autor,acao,datetime.now(timezone.utc).isoformat()))

    def salvar(self, projetoId, entrada):
        self.conferirProjeto(projetoId,True)
        mime, conteudo = validarArquivo(entrada.nomeOriginal,entrada.conteudoBase64)
        assinatura = hashlib.sha256(conteudo+json.dumps(entrada.model_dump(mode="json",exclude={"conteudoBase64"}),sort_keys=True).encode()).hexdigest()
        existente=self.executar(CAMPOS+',a.assinatura FROM biblioteca.documento_arquivo a WHERE a.projeto_id=? AND a.autor=? AND a.chave_envio=?',(projetoId,self.autor,str(entrada.chaveEnvio))).fetchone()
        if existente:
            item=dict(existente)
            if item.pop("assinatura") != assinatura:
                raise HTTPException(409,"Esta confirmação já foi usada com outros dados.")
            return self.apresentar(item)
        membros={str(p["id"]):p["nome"] for p in self.participantes()}
        if any(str(m) not in membros for m in entrada.participantes):
            raise HTTPException(422,"Selecione membros disponíveis nesta organização.")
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
            anterior=self.executar("SELECT grupo,versao FROM biblioteca.documento_arquivo WHERE id=? AND projeto_id=?",(str(entrada.substituiId),projetoId)).fetchone()
            if not anterior:
                raise HTTPException(404,"Versão anterior não encontrada.")
            grupo=anterior["grupo"]
            atual=self.executar("SELECT max(versao) AS n FROM biblioteca.documento_arquivo WHERE grupo=?",(grupo,)).fetchone()["n"]
            if anterior["versao"]!=atual:
                raise HTTPException(409,"Selecione a versão mais recente para substituir.")
            versao=atual+1
        self.executar("""INSERT INTO biblioteca.documento_arquivo(id,projeto_id,nome,tipo,descricao,autor,criado_em,mime,conteudo,assinatura,chave_envio,grupo,versao)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",(arquivo,projetoId,entrada.nomeOriginal,entrada.tipoDocumento,entrada.descricao,self.autor,datetime.now(timezone.utc).isoformat(),mime,conteudo,assinatura,str(entrada.chaveEnvio),grupo,versao))
        for membro in set(map(str,entrada.participantes)):
            self.executar("INSERT INTO biblioteca.documento_participante VALUES(?,?,?)",(arquivo,membro,membros[membro]))
        self.auditar(arquivo,"substituicao" if entrada.substituiId else "envio")
        return self.apresentar(self.executar(CAMPOS+" FROM biblioteca.documento_arquivo a WHERE a.id=?",(arquivo,)).fetchone())

    def baixar(self, arquivo):
        linha=self.executar("SELECT projeto_id FROM biblioteca.documento_arquivo WHERE id=?",(arquivo,)).fetchone()
        if not linha:
            raise HTTPException(404,"Documento não encontrado.")
        self.conferirProjeto(str(linha["projeto_id"]))
        self.auditar(arquivo,"download")
        return self.executar("SELECT nome,mime,conteudo FROM biblioteca.documento_arquivo WHERE id=?",(arquivo,)).fetchone()


CAMPOS='SELECT a.id,a.nome AS "nomeOriginal",a.tipo AS "tipoDocumento",a.descricao,a.versao,a.criado_em AS "criadoEm",a.autor,a.grupo,a.mime,length(a.conteudo) AS tamanho'
