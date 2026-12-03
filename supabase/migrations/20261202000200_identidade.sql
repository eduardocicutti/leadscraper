CREATE TABLE comercial.membro (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "organizationId" text NOT NULL,
    email text NOT NULL UNIQUE CHECK (email = lower(trim(email))),
    "authUserId" uuid UNIQUE,
    nome text NOT NULL CHECK (trim(nome) <> ''),
    cargo text NOT NULL CHECK (cargo IN ('assessorComercial','assessorMarketing','gerenteComercial','gerenteMarketing','diretorComercialMarketing','presidente')),
    "equipeId" text NOT NULL,
    ativo boolean NOT NULL DEFAULT true,
    preferencias jsonb NOT NULL DEFAULT '{"tema":"escuro","densidade":"confortavel","escalaFonte":100}',
    foto bytea,
    UNIQUE ("organizationId",id)
);
CREATE TABLE comercial.concessao (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "organizationId" text NOT NULL,
    "tipoRecurso" text NOT NULL CHECK ("tipoRecurso" IN ('tarefa','projeto','oportunidade')),
    "recursoId" uuid NOT NULL,
    "membroId" uuid NOT NULL,
    permissao text NOT NULL CHECK (permissao IN ('leitura','comentario','edicao')),
    "expiraEm" timestamptz,
    "revogadaEm" timestamptz,
    FOREIGN KEY ("organizationId","membroId") REFERENCES comercial.membro ("organizationId",id)
);
CREATE UNIQUE INDEX concessao_ativa ON comercial.concessao
    ("organizationId","tipoRecurso","recursoId","membroId") WHERE "revogadaEm" IS NULL;

CREATE TABLE comercial.auditoria (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "organizationId" text NOT NULL,
    "membroId" uuid NOT NULL,
    acao text NOT NULL,
    "recursoId" uuid NOT NULL,
    instante timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY ("organizationId","membroId") REFERENCES comercial.membro ("organizationId",id)
);
CREATE INDEX auditoria_organizacao ON comercial.auditoria ("organizationId",id DESC);
