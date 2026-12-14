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
            outraEmpresa = cliente.post("/api/v1/crm/empresas", json={"nome":"São Lucas","responsavel":"Mariana"}).json()["id"]
            outroProjeto = cliente.post("/api/v1/crm/projetos", json={"tipoProjeto":"prospeccao","nome":"Expansão","empresaId":outraEmpresa,"responsavel":"Mariana","escopo":"Levantamento"}).json()["id"]
            yield cliente,projeto,outroProjeto,None
        return
    destino=os.environ.get("CRM_TESTE_POSTGRES_DSN")
    if not destino:
        pytest.skip("Requer PostgreSQL de homologação.")
    monkeypatch.setenv("CRM_POSTGRES_DSN",destino)
    org,empresa,projeto,outraEmpresa,outroProjeto=map(str,(uuid4(),uuid4(),uuid4(),uuid4(),uuid4()))
    with conectar() as banco:
        def novoMembro(cargo):
            return banco.execute('INSERT INTO comercial.membro ("organizationId",nome,email,cargo,"equipeId") VALUES (%s,%s,%s,%s,%s) RETURNING *',(org,cargo,str(uuid4())+"@example.invalid",cargo,"equipe")).fetchone()
        membro=novoMembro("presidente")
        visitante=novoMembro("assessorComercial")
        for empresaId, nomeEmpresa, projetoId, nomeProjeto in (
            (empresa, "ABC", projeto, nome), (outraEmpresa, "São Lucas", outroProjeto, "Expansão"),
        ):
            banco.execute('INSERT INTO comercial.crm_empresa(id,"organizationId",nome,"nomeNormalizado",responsavel,"createdBy","updatedBy","createdAt","updatedAt") VALUES(%s,%s,%s,%s,%s,%s,%s,now(),now())',(empresaId,org,nomeEmpresa,nomeEmpresa.lower(),str(membro["id"]),"teste","teste"))
            banco.execute('INSERT INTO comercial.projeto(id,"organizationId","empresaId","responsavelId","tipoProjeto",nome,escopo) VALUES(%s,%s,%s,%s,%s,%s,%s)',(projetoId,org,empresaId,membro["id"],"prospeccao",nomeProjeto,"Levantamento"))
    aplicativo=criarPlataforma()
    aplicativo.dependency_overrides[membroAtual]=lambda:membro

    def entrarComoVisitante(permissao=None):
        if permissao:
            with conectar() as banco:
                banco.execute('''INSERT INTO comercial.concessao
                    ("organizationId","tipoRecurso","recursoId","membroId",permissao)
                    VALUES(%s,'projeto',%s,%s,%s)
                    ON CONFLICT ("organizationId","tipoRecurso","recursoId","membroId")
                    WHERE "revogadaEm" IS NULL DO UPDATE SET permissao=excluded.permissao''',
                    (org, projeto, visitante["id"], permissao))
        aplicativo.dependency_overrides[membroAtual] = lambda: visitante

    try:
        with TestClient(aplicativo) as cliente:
            yield cliente,projeto,outroProjeto,entrarComoVisitante
    finally:
        with conectar() as banco:
            for tabela in ("documento_evento","documento_participante"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE arquivo_id IN (SELECT id FROM comercial.documento_arquivo WHERE projeto_id IN (%s,%s))',(projeto,outroProjeto))
            for tabela in ("documento_arquivo","documento_pasta"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE projeto_id IN (%s,%s)',(projeto,outroProjeto))
            for tabela in ("concessao","projeto","crm_empresa","membro"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE "organizationId"=%s',(org,))


def test_importar_arquivos_com_versao_acesso_e_reenvio(ambiente):
    cliente,projeto,_,entrarComoVisitante=ambiente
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


def test_indice_edicao_e_exclusao_de_documentos(ambiente):
    cliente, projeto, outroProjeto, entrarComoVisitante = ambiente
    prefixo = "/api/v1/documentos"
    indice = prefixo + "/arquivos"
    pessoas = cliente.get(prefixo + "/participantes").json()
    primeiroMembro, outroMembro = [pessoa["id"] for pessoa in pessoas[:2]]
    pdf = conteudoPdf()

    def consultar(**parametros):
        resposta = cliente.get(indice, params=parametros)
        assert resposta.status_code == 200, resposta.text
        return resposta.json()

    def enviar(projetoId, nomeOriginal, nomeExibido, tipoDocumento, participante):
        caminho = f"{prefixo}/projetos/{projetoId}/arquivos"
        pedido = dict(nomeOriginal=nomeOriginal, nomeExibido=nomeExibido,
                      conteudoBase64=base64.b64encode(pdf).decode(), tipoDocumento=tipoDocumento,
                      descricao="Documento sintético", participantes=[participante], chaveEnvio=str(uuid4()),
                      ano=2026, servicoPrestado="Consultoria")
        resposta = cliente.post(caminho, json=pedido)
        assert resposta.status_code == 201, resposta.text
        return resposta.json(), pedido, caminho

    primeiro, pedidoOriginal, caminhoProjeto = enviar(projeto, "Relatório.pdf", None, "Relatório", primeiroMembro)
    segundo, _, caminhoOutroProjeto = enviar(outroProjeto, "Original.pdf", "Ação técnica", "Proposta", outroMembro)
    assert primeiro["nomeExibido"] == "Relatório.pdf"
    assert primeiro["projeto"]["tituloPasta"] == "Projeto ABC - Consultoria - 2026"
    assert segundo["nomeOriginal"] == "Original.pdf"
    assert consultar()["tiposDocumento"] == ["Proposta", "Relatório"]
    assert consultar(busca="SÃO LUCAS")["itens"][0]["id"] == segundo["id"]
    assert consultar(busca="expansao")["itens"][0]["projetoId"] == outroProjeto
    assert consultar(busca="acao tecnica")["itens"][0]["nomeOriginal"] == "Original.pdf"
    assert consultar(busca="original.pdf")["total"] == 1
    assert consultar(busca="sintetico")["total"] == 2
    assert consultar(busca="%")["total"] == 0
    assert consultar(tipoDocumento="RELATORIO")["itens"][0]["id"] == primeiro["id"]
    assert consultar(projetoId=projeto)["total"] == 1
    assert consultar(projetoId=projeto, participanteId=outroMembro)["total"] == 0
    assert consultar(participanteId=outroMembro)["itens"][0]["id"] == segundo["id"]
    assert consultar(ordem="dataAsc")["itens"][0]["id"] == primeiro["id"]
    assert consultar(ordem="dataDesc")["itens"][0]["id"] == segundo["id"]
    pagina = consultar(ordem="nomeAsc", tamanho=1)
    assert (pagina["total"], pagina["pagina"], pagina["tamanhoPagina"]) == (2, 1, 1)
    assert pagina["itens"][0]["id"] == segundo["id"]
    assert consultar(ordem="nomeAsc", tamanho=1, pagina=2)["itens"][0]["id"] == primeiro["id"]
    assert consultar(ordem="nomeDesc")["itens"][0]["id"] == primeiro["id"]

    caminhoArquivo = f'{indice}/{primeiro["id"]}'
    edicao = dict(nomeExibido="Apresentação", tipoDocumento="Apresentação", descricao="Texto revisado",
                  participantes=[outroMembro], revisaoMetadados=primeiro["revisaoMetadados"])
    for alteracao in ({"descricao": "  "}, {"participantes": []}, {"participantes": [str(uuid4())]}):
        assert cliente.patch(caminhoArquivo, json={**edicao, **alteracao}).status_code == 422
    resposta = cliente.patch(caminhoArquivo, json=edicao)
    assert resposta.status_code == 200, resposta.text
    editado = resposta.json()
    assert editado["revisaoMetadados"] == primeiro["revisaoMetadados"] + 1
    assert editado["nomeExibido"] == edicao["nomeExibido"]
    assert editado["nomeOriginal"] == primeiro["nomeOriginal"]
    assert editado["versao"] == primeiro["versao"]
    assert editado["participantes"][0]["id"] == outroMembro
    assert consultar(busca="apresentacao")["itens"][0]["descricao"] == edicao["descricao"]
    assert cliente.patch(caminhoArquivo, json=edicao).status_code == 409
    assert cliente.get(caminhoArquivo + "/download").content == pdf

    if entrarComoVisitante:
        entrarComoVisitante("leitura")
        permitidos = consultar()
        assert permitidos["tiposDocumento"] == ["Apresentação"]
        assert [item["id"] for item in permitidos["itens"]] == [primeiro["id"]]
        assert permitidos["itens"][0]["podeEditar"] is False
        assert consultar(projetoId=outroProjeto)["total"] == 0
        assert cliente.get(caminhoArquivo + "/download").status_code == 200
        assert cliente.patch(caminhoArquivo, json=edicao).status_code == 403
        assert cliente.delete(caminhoArquivo).status_code == 403
        assert cliente.delete(f'{indice}/{segundo["id"]}').status_code == 404

    if entrarComoVisitante:
        entrarComoVisitante("edicao")
    pedidoVersao = {**pedidoOriginal, "chaveEnvio": str(uuid4()), "substituiId": primeiro["id"]}
    versao = cliente.post(caminhoProjeto, json=pedidoVersao)
    assert versao.status_code == 201, versao.text
    assert versao.json()["versao"] == 2
    caminhoVersao = f'{indice}/{versao.json()["id"]}'
    assert cliente.delete(caminhoVersao).status_code == 204
    assert cliente.get(caminhoVersao + "/download").status_code == 404
    assert cliente.post(caminhoProjeto, json=pedidoVersao).status_code == 409
    assert consultar(projetoId=projeto)["total"] == 1
    novaVersao = cliente.post(caminhoProjeto, json={**pedidoVersao, "chaveEnvio": str(uuid4())})
    assert novaVersao.status_code == 201, novaVersao.text
    assert novaVersao.json()["versao"] == 3
    assert cliente.delete(caminhoArquivo).status_code == 204
    assert cliente.delete(caminhoArquivo).status_code == 404
    assert cliente.get(caminhoProjeto).json()["total"] == 1
    assert cliente.get(caminhoArquivo + "/download").status_code == 404
    if not entrarComoVisitante:
        assert cliente.get(caminhoOutroProjeto).json()["total"] == 1
