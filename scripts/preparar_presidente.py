import argparse

from backend.services.identidade import auditar, conectar, emailCorporativo


def prepararPresidente(organizacao: str, nome: str, email: str):
    with conectar() as banco:
        banco.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))",(organizacao,))
        if banco.execute('SELECT id FROM comercial.membro WHERE "organizationId"=%s',(organizacao,)).fetchone():
            raise ValueError("A organização já possui membros.")
        membro = banco.execute('''INSERT INTO comercial.membro ("organizationId",nome,email,cargo,"equipeId")
            VALUES (%s,%s,%s,'presidente','direcao') RETURNING id,"organizationId"''',
            (organizacao,nome,emailCorporativo(email))).fetchone()
        auditar(banco,membro,"cadastro inicial da presidência",membro["id"])


if __name__ == "__main__":
    argumentos = argparse.ArgumentParser()
    argumentos.add_argument("organizacao")
    argumentos.add_argument("nome")
    argumentos.add_argument("email")
    entrada = argumentos.parse_args()
    prepararPresidente(entrada.organizacao,entrada.nome,entrada.email)
