import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.api import templates
from backend.api.identidade import membroAtual
from backend.api.plataforma import criarPlataforma
from backend.services.identidade import conectar


@pytest.mark.parametrize("motivo", ["inativo", "mudancaDeCargo"])
def test_copia_compartilhamento_parcial_retentativa_e_revogacao(monkeypatch,motivo):
    dsn=os.getenv("CRM_TESTE_POSTGRES_DSN")
    if not dsn:
        pytest.skip("Requer PostgreSQL de homologação.")
    monkeypatch.setenv("CRM_POSTGRES_DSN",dsn)
    org=str(uuid4())
    empresa=uuid4()
    with conectar() as banco:
        def criarMembro(nome):
            return banco.execute('INSERT INTO comercial.membro ("organizationId",nome,email,cargo,"equipeId") VALUES (%s,%s,%s,%s,%s) RETURNING *',
                (org,nome,nome+org+"@example.invalid","presidente","comercial")).fetchone()
        autor=criarMembro("autor")
        convidado=criarMembro("convidado")
        banco.execute('INSERT INTO comercial.crm_empresa (id,"organizationId",nome,"nomeNormalizado",responsavel,"createdBy","updatedBy","createdAt","updatedAt") VALUES (%s,%s,%s,%s,%s,%s,%s,now(),now())',
            (empresa,org,"Empresa","empresa",str(autor["id"]),"teste","teste"))
        projeto=banco.execute('INSERT INTO comercial.projeto ("organizationId","empresaId","tipoProjeto",nome,escopo,"responsavelId") VALUES (%s,%s,%s,%s,%s,%s) RETURNING id',
            (org,empresa,"prospeccao","Projeto","Estudo",autor["id"])).fetchone()["id"]

    class DriveTeste:
        copias=0
        falhar=True
        acessos=set()

        def prepararCopia(self,*args):
            self.copias+=1
            return "arquivo"

        def compartilhar(self,arquivo,email,permissao):
            if self.falhar and email==convidado["email"]:
                raise templates.DriveIndisponivel("teste")
            self.acessos.add(email)
            return "permissao"

        def revogar(self,arquivo,email):
            self.acessos.discard(email)

    drive=DriveTeste()
    monkeypatch.setattr(templates,"DriveComercial",lambda:drive)
    app=criarPlataforma()
    app.dependency_overrides[membroAtual]=lambda:autor
    pedido={"projetoId":str(projeto),"solicitacaoId":str(uuid4()),"titulo":"Proposta",
            "destinatarios":[{"membroId":str(convidado["id"]),"permissao":"edicao"}]}
    try:
        with TestClient(app) as cliente:
            rota="/api/v1/templates/proposta/copias"
            assert cliente.post(rota,json=pedido).json()["estado"]=="parcial"
            drive.falhar=False
            assert cliente.post(rota,json=pedido).json()["estado"]=="compartilhado"
            assert cliente.post(rota,json={**pedido,"titulo":"Outro pedido"}).status_code==409
            assert drive.copias==1
            assert cliente.patch("/api/v1/membros/"+str(convidado["id"]),json={"ativo":False} if motivo=="inativo" else {"cargo":"assessorMarketing","equipeId":"marketing"}).status_code==200
            assert cliente.post("/api/v1/templates/reconciliar").json()=={"revogados":1,"pendentes":0}
            assert drive.acessos=={autor["email"]}
    finally:
        with conectar() as banco:
            banco.execute('DELETE FROM comercial.destinatario_template WHERE "copiaId"=%s',(pedido["solicitacaoId"],))
            banco.execute('DELETE FROM comercial.copia_template WHERE id=%s',(pedido["solicitacaoId"],))
            for tabela in ("auditoria","projeto","crm_empresa","membro"):
                banco.execute(f'DELETE FROM comercial.{tabela} WHERE "organizationId"=%s',(org,))


@pytest.mark.parametrize("extra", [{"type":"domain","role":"reader"}, {"type":"user","role":"writer"}, {"type":"anyone","role":"reader"}])
def test_recusa_pasta_com_acesso_herdavel(extra):
    from backend.adapters.drive_comercial import DriveComercial
    drive = DriveComercial.__new__(DriveComercial)
    drive.api = lambda *args, **kwargs: {"mimeType":"application/vnd.google-apps.folder","ownedByMe":True,
                                         "permissions":[{"type":"user","role":"owner"},extra]}
    with pytest.raises(templates.DriveIndisponivel):
        drive.conferirPastaPrivada("pasta")
