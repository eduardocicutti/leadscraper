import base64
import os
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter

from backend.api.app import create_app
from backend.api.identidade import membroAtual
from backend.api.plataforma import criarPlataforma
from backend.services.identidade import conectar


def conteudoPdf():
    memoria = BytesIO()
    escritor = PdfWriter()
    escritor.add_blank_page(width=80,height=80)
    escritor.write(memoria)
    return memoria.getvalue()


def conteudoDocx():
    memoria=BytesIO()
    with ZipFile(memoria,"w") as documento:
        documento.writestr("[Content_Types].xml",'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        documento.writestr("_rels/.rels",'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        documento.writestr("word/document.xml",'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>')
    return memoria.getvalue()


@pytest.fixture(params=["desktop","corporativo"])
def ambiente(request, tmp_path, monkeypatch):
    nome="Projeto ABC"
    if request.param=="desktop":
        monkeypatch.setenv("DB_PATH",str(tmp_path/"teste.db"))
        with TestClient(create_app(),base_url="http://127.0.0.1") as cliente:
            empresa=cliente.post("/api/v1/crm/empresas",json={"nome":"ABC","responsavel":"Mariana"}).json()["id"]
            projeto=cliente.post("/api/v1/crm/projetos",json={"tipoProjeto":"prospeccao","nome":nome,"empresaId":empresa,"responsavel":"Mariana","escopo":"Levantamento"}).json()["id"]
            yield cliente,projeto,None
        return
    destino=os.environ.get("CRM_TESTE_POSTGRES_DSN")
    if not destino:
        pytest.skip("Requer PostgreSQL de homologação.")
    monkeypatch.setenv("CRM_POSTGRES_DSN",destino)
    org,empresa,projeto=map(str,(uuid4(),uuid4(),uuid4()))
    with conectar() as banco:
        def novoMembro(cargo):
            return banco.execute('INSERT INTO comercial.membro ("organizationId",nome,email,cargo,"equipeId") VALUES (%s,%s,%s,%s,%s) RETURNING *',(org,cargo,str(uuid4())+"@example.invalid",cargo,"equipe")).fetchone()
        membro=novoMembro("presidente")
        visitante=novoMembro("assessorComercial")
        banco.execute('INSERT INTO comercial.crm_empresa(id,"organizationId",nome,"nomeNormalizado",responsavel,"createdBy","updatedBy","createdAt","updatedAt") VALUES(%s,%s,%s,%s,%s,%s,%s,now(),now())',(empresa,org,"ABC","abc",str(membro["id"]),"teste","teste"))
        banco.execute('INSERT INTO comercial.projeto(id,"organizationId","empresaId","responsavelId","tipoProjeto",nome,escopo) VALUES(%s,%s,%s,%s,%s,%s,%s)',(projeto,org,empresa,membro["id"],"prospeccao",nome,"Levantamento"))
    aplicativo=criarPlataforma()
    aplicativo.dependency_overrides[membroAtual]=lambda:membro
    try:
        with TestClient(aplicativo) as cliente:
            yield cliente,projeto,lambda:aplicativo.dependency_overrides.update({membroAtual:lambda:visitante})
    finally:
        with conectar() as banco:
            for tabela in ("documento_evento","documento_participante"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE arquivo_id IN (SELECT id FROM comercial.documento_arquivo WHERE projeto_id=%s)',(projeto,))
            for tabela in ("documento_arquivo","documento_pasta"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE projeto_id=%s',(projeto,))
            for tabela in ("projeto","crm_empresa","membro"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE "organizationId"=%s',(org,))


def test_importar_arquivos_com_versao_acesso_e_reenvio(ambiente):
    cliente,projeto,entrarComoVisitante=ambiente
    prefixo="/api/v1/documentos"
    projetos=cliente.get(prefixo+"/projetos",params={"busca":"Projeto ABC"})
    assert projetos.status_code==200,projetos.text
    membros=cliente.get(prefixo+"/participantes").json()
    participante=membros[0]["id"]
    pdf=conteudoPdf()
    rota=f"{prefixo}/projetos/{projeto}/arquivos"
    pedido=dict(nomeOriginal="Relatório.pdf",conteudoBase64=base64.b64encode(pdf).decode(),tipoDocumento="Proposta",descricao="Documento de avaliação",participantes=[participante],chaveEnvio=str(uuid4()))
    assert cliente.post(rota,json=pedido).status_code==422
    pedido.update(ano=2026,servicoPrestado="Consultoria")
    for alteracao in ({"participantes":[]},{"descricao":"  "},{"descricao":"X"*501},{"participantes":[str(uuid4())]},{"nomeOriginal":"falso.docx"}):
        assert cliente.post(rota,json={**pedido,**alteracao}).status_code==422
    resposta=cliente.post(rota,json=pedido)
    assert resposta.status_code==201,resposta.text
    primeiro=resposta.json()
    assert cliente.post(rota,json=pedido).json()["id"]==primeiro["id"]
    assert cliente.post(rota,json={**pedido,"descricao":"Outro"}).status_code==409
    pastas=cliente.get(prefixo+"/projetos").json()["itens"]
    assert next(p for p in pastas if p["id"]==projeto)["tituloPasta"]=="Projeto ABC - Consultoria - 2026"
    pedido.update(nomeOriginal="Relatório.docx",conteudoBase64=base64.b64encode(conteudoDocx()).decode(),chaveEnvio=str(uuid4()),substituiId=primeiro["id"])
    del pedido["ano"],pedido["servicoPrestado"]
    segunda=cliente.post(rota,json=pedido)
    assert segunda.status_code==201,segunda.text
    assert segunda.json()["grupo"]==primeiro["grupo"] and segunda.json()["versao"]==2
    assert cliente.get(rota,params={"participanteId":participante,"busca":"avaliação","tipoDocumento":"Proposta"}).json()["total"]==2
    assert cliente.get(rota,params={"busca":"ausente"}).json()["total"]==0
    caminho=f'{prefixo}/arquivos/{primeiro["id"]}/download'
    assert cliente.get(caminho).content==pdf
    if entrarComoVisitante:
        entrarComoVisitante()
        assert cliente.get(caminho).status_code==404
        assert cliente.get(rota).status_code==404
