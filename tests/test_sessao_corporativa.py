import json
import os
from io import BytesIO
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.api.plataforma import criarPlataforma
from backend.services import identidade


def test_sessao_corporativa_exige_convite_e_respeita_revogacao(monkeypatch):
    destino = os.environ.get("CRM_TESTE_POSTGRES_DSN")
    if not destino:
        pytest.skip("Informe o PostgreSQL de homologação.")
    monkeypatch.setenv("CRM_POSTGRES_DSN", destino)
    monkeypatch.setenv("SUPABASE_URL", "https://auth.example.invalid")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "publica-de-teste")
    monkeypatch.setenv("GOOGLE_WORKSPACE_DOMAIN", "example.invalid")
    usuarioId = uuid4()
    email = f"{usuarioId}@example.invalid"
    usuario = {"id": str(usuarioId), "email": email, "email_confirmed_at": "2026-12-07",
               "app_metadata": {"provider": "google"}, "identities": [
                   {"provider": "google", "identity_data": {"email": email, "email_verified": True}}]}

    class ProvedorTeste:
        def open(self, pedido, timeout):
            assert pedido.full_url == "https://auth.example.invalid/auth/v1/user"
            assert pedido.get_header("Authorization") == "Bearer sessao-de-teste"
            return BytesIO(json.dumps(usuario).encode())

    monkeypatch.setattr(identidade, "build_opener", lambda *_: ProvedorTeste())
    with TestClient(criarPlataforma(), headers={"Authorization": "Bearer sessao-de-teste"}) as cliente:
        assert cliente.get("/api/v1/sessao").status_code == 403
        with identidade.conectar() as banco:
            banco.execute('INSERT INTO comercial.membro ("organizationId",nome,email,cargo,"equipeId") VALUES (%s,%s,%s,%s,%s)',
                          (str(usuarioId), "Assessor de teste", email, "assessorComercial", "comercial"))
        try:
            assert cliente.get("/api/v1/sessao").json()["email"] == email
            assert cliente.get("/api/v1/crm/projetos").status_code == 200
            with identidade.conectar() as banco:
                banco.execute("UPDATE comercial.membro SET ativo=false WHERE email=%s", (email,))
            assert cliente.get("/api/v1/crm/projetos").status_code == 403
        finally:
            with identidade.conectar() as banco:
                banco.execute("DELETE FROM comercial.membro WHERE email=%s", (email,))
