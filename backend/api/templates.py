import hashlib
import json
import os
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import Field, model_validator

from backend.adapters.drive_comercial import DriveComercial, DriveIndisponivel
from backend.api.identidade import Entrada, Membro, exigirGestao
from backend.services.carteira import carregar, consultaRecurso
from backend.services.identidade import CARGOS_COMPARTILHAMENTO, auditar
from backend.services.tarefas import ESCOPO_GESTAO, conexaoAtiva


rotas = APIRouter(prefix="/api/v1/templates", tags=["Templates corporativos"])
MODELOS = {"proposta":"Proposta comercial", "requisitos":"Definição de requisitos"}
Modelo = Literal["proposta","requisitos"]


class Destinatario(Entrada):
    membroId: UUID
    permissao: Literal["leitura","comentario","edicao"]


class PedidoCopia(Entrada):
    solicitacaoId: UUID
    projetoId: UUID
    titulo: str = Field(min_length=1,max_length=180)
    destinatarios: list[Destinatario] = Field(max_length=50)

    @model_validator(mode="after")
    def conferir(self):
        if len({item.membroId for item in self.destinatarios}) != len(self.destinatarios):
            raise ValueError("Selecione cada membro uma vez.")
        return self


@rotas.get("")
def modelos(membro:Membro):
    configurado=all(os.getenv(chave) for chave in ("DRIVE_CLIENT_ID","DRIVE_CLIENT_SECRET","DRIVE_REFRESH_TOKEN","DRIVE_EMAIL_COMERCIAL","DRIVE_PASTA_COMERCIAL"))
    return {"itens":[{"id":chave,"nome":nome,"disponivel":configurado and bool(os.getenv("DRIVE_MODELO_"+chave.upper()))} for chave,nome in MODELOS.items()]}


def resumo(banco,copia):
    pessoas=banco.execute('SELECT "membroId",permissao,estado FROM comercial.destinatario_template WHERE "copiaId"=%s ORDER BY "membroId"',(copia["id"],)).fetchall()
    arquivo=copia["arquivoDrive"]
    estado="parcial" if not arquivo or any(p["estado"] in ("pendente","revogar") for p in pessoas) else "compartilhado" if pessoas else "privado"
    return {"id":copia["id"],"titulo":copia["titulo"],"url":f"https://docs.google.com/document/d/{arquivo}/edit" if arquivo else None,"estado":estado,"destinatarios":pessoas,"projetoId":copia["projetoId"]}


@rotas.get("/copias")
def listar(projetoId:UUID,membro:Membro):
    with conexaoAtiva(membro) as banco:
        carregar(banco,membro,"projeto",projetoId)
        copias=banco.execute('SELECT id,titulo,"arquivoDrive","projetoId" FROM comercial.copia_template WHERE "projetoId"=%s ORDER BY titulo,id',(projetoId,)).fetchall()
        return {"itens":[resumo(banco,copia) for copia in copias]}


@rotas.post("/{modelo}/copias")
def copiar(modelo:Modelo,entrada:PedidoCopia,membro:Membro):
    assinatura=hashlib.sha256(json.dumps([modelo,entrada.titulo,sorted((str(p.membroId),p.permissao) for p in entrada.destinatarios)],ensure_ascii=False).encode()).hexdigest()
    with conexaoAtiva(membro) as banco:
        projeto=carregar(banco,membro,"projeto",entrada.projetoId,editar=True)
        banco.execute('INSERT INTO comercial.copia_template (id,"projetoId","autorId",modelo,titulo,assinatura) VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING',
                      (entrada.solicitacaoId,entrada.projetoId,membro["id"],modelo,entrada.titulo,assinatura))
        copia=banco.execute('SELECT * FROM comercial.copia_template WHERE id=%s FOR UPDATE',(entrada.solicitacaoId,)).fetchone()
        if (copia["assinatura"],copia["projetoId"],copia["autorId"])!=(assinatura,entrada.projetoId,membro["id"]):
            raise HTTPException(409,"Solicitação já utilizada com outros dados.")
        convidados={item.membroId:item.permissao for item in entrada.destinatarios}
        convidados[membro["id"]]="edicao"
        for pessoaId,permissao in sorted(convidados.items()):
            pessoa=banco.execute('SELECT * FROM comercial.membro WHERE id=%s AND ativo AND "organizationId"=%s FOR SHARE',(pessoaId,membro["organizationId"])).fetchone()
            if not pessoa:
                raise HTTPException(403,"Destinatário indisponível.")
            acesso=carregar(banco,pessoa,"projeto",entrada.projetoId)
            if permissao=="comentario" and not acesso["podeEditar"]:
                comentario=banco.execute('''SELECT 1 FROM comercial.concessao WHERE "membroId"=%s AND "recursoId"=%s
                    AND "tipoRecurso"='projeto' AND permissao='comentario' AND "revogadaEm" IS NULL
                    AND ("expiraEm" IS NULL OR "expiraEm">now())''',(pessoaId,entrada.projetoId)).fetchone()
                if not comentario:
                    raise HTTPException(403,"O destinatário precisa de acesso de comentário ao projeto.")
            if permissao=="edicao" and not acesso["podeEditar"]:
                raise HTTPException(403,"O destinatário precisa de acesso de edição ao projeto.")
            if pessoa["email"].casefold()!=os.getenv("DRIVE_EMAIL_COMERCIAL","").casefold():
                banco.execute('INSERT INTO comercial.destinatario_template ("copiaId","membroId",permissao) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING',(copia["id"],pessoaId,permissao))
        try:
            drive=DriveComercial()
            if not copia["arquivoDrive"]:
                copia["arquivoDrive"]=drive.prepararCopia(modelo,projeto,copia["id"],entrada.titulo)
                banco.execute('UPDATE comercial.copia_template SET "arquivoDrive"=%s WHERE id=%s',(copia["arquivoDrive"],copia["id"]))
                auditar(banco,membro,"criação de cópia Google Docs",copia["id"])
        except DriveIndisponivel as erro:
            raise HTTPException(503,str(erro)) from erro
        for pessoa in banco.execute('SELECT d."membroId",d.permissao,m.email FROM comercial.destinatario_template d JOIN comercial.membro m ON m.id=d."membroId" WHERE d."copiaId"=%s AND d.estado=\'pendente\' ORDER BY m.id',(copia["id"],)).fetchall():
            try:
                codigo=drive.compartilhar(copia["arquivoDrive"],pessoa["email"],pessoa["permissao"])
            except DriveIndisponivel:
                continue
            banco.execute('UPDATE comercial.destinatario_template SET estado=\'confirmado\',"permissaoDrive"=%s WHERE "copiaId"=%s AND "membroId"=%s',(codigo,copia["id"],pessoa["membroId"]))
        return resumo(banco,copia)


@rotas.post("/reconciliar")
def reconciliar(membro:Membro):
    with conexaoAtiva(membro) as banco:
        exigirGestao(banco,membro,CARGOS_COMPARTILHAMENTO)
        escopo = consultaRecurso("projeto").replace("gestor.id=%s", 'gestor.id=d."membroId"')
        projetosDaGestao = f'''SELECT projeto.id FROM comercial.projeto projeto
            JOIN comercial.membro responsavel ON responsavel.id=projeto."responsavelId"
            JOIN comercial.membro gestor ON gestor.id=%s AND gestor."organizationId"=projeto."organizationId"
            WHERE {ESCOPO_GESTAO}'''
        banco.execute(f'''UPDATE comercial.destinatario_template d SET estado='revogar'
            FROM comercial.copia_template c JOIN comercial.projeto p ON p.id=c."projetoId"
            WHERE c.id=d."copiaId" AND p.id IN ({projetosDaGestao}) AND d.estado IN ('pendente','confirmado')
            AND NOT EXISTS (SELECT 1 FROM ({escopo}) autorizado WHERE autorizado.id=p.id
               AND (d.permissao='leitura' OR autorizado."podeEditar" OR
                   (d.permissao='comentario' AND EXISTS (SELECT 1 FROM comercial.concessao g
                    WHERE g."membroId"=d."membroId" AND g."tipoRecurso"='projeto' AND g."recursoId"=p.id
                    AND g.permissao='comentario' AND g."revogadaEm" IS NULL AND (g."expiraEm" IS NULL OR g."expiraEm">now())))))''',
            (membro["id"],))
        pendentes=banco.execute(f'''SELECT d."copiaId",d."membroId",c."arquivoDrive",m.email FROM comercial.destinatario_template d
            JOIN comercial.copia_template c ON c.id=d."copiaId" JOIN comercial.membro m ON m.id=d."membroId"
            WHERE c."projetoId" IN ({projetosDaGestao}) AND d.estado='revogar'
            LIMIT 100 FOR UPDATE OF d SKIP LOCKED''',(membro["id"],)).fetchall()
        concluidos=0
        try:
            drive=DriveComercial() if pendentes else None
            for item in pendentes:
                if item["arquivoDrive"]:
                    drive.revogar(item["arquivoDrive"],item["email"])
                banco.execute('UPDATE comercial.destinatario_template SET estado=\'revogado\' WHERE "copiaId"=%s AND "membroId"=%s',(item["copiaId"],item["membroId"]))
                concluidos+=1
        except DriveIndisponivel:
            pass
        restantes=banco.execute(f'''SELECT count(*) AS total FROM comercial.destinatario_template d
            JOIN comercial.copia_template c ON c.id=d."copiaId"
            WHERE c."projetoId" IN ({projetosDaGestao}) AND d.estado='revogar' ''',
            (membro["id"],)).fetchone()["total"]
        return {"revogados":concluidos,"pendentes":restantes}
