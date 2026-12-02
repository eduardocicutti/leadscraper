CREATE SCHEMA comercial;
REVOKE ALL ON SCHEMA comercial FROM PUBLIC;

CREATE TABLE comercial.crm_empresa (
    id UUID PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    nome TEXT NOT NULL,
    "nomeNormalizado" TEXT NOT NULL,
    cnpj TEXT,
    segmento TEXT NOT NULL DEFAULT '',
    cidade TEXT NOT NULL DEFAULT '',
    "cidadeNormalizada" TEXT NOT NULL DEFAULT '',
    uf TEXT NOT NULL DEFAULT '',
    site TEXT NOT NULL DEFAULT '',
    "urlMaps" TEXT NOT NULL DEFAULT '',
    responsavel TEXT NOT NULL,
    arquivada BOOLEAN NOT NULL DEFAULT FALSE,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    version BIGINT NOT NULL DEFAULT 1,
    UNIQUE ("organizationId", id),
    UNIQUE ("organizationId", cnpj)
);
CREATE INDEX crm_empresa_busca ON comercial.crm_empresa("organizationId", "nomeNormalizado");
CREATE INDEX crm_empresa_responsavel ON comercial.crm_empresa("organizationId", responsavel);
CREATE TABLE comercial.crm_contato (
    id UUID PRIMARY KEY,
    "empresaId" UUID NOT NULL,
    "organizationId" TEXT NOT NULL,
    nome TEXT NOT NULL,
    "nomeNormalizado" TEXT NOT NULL,
    cargo TEXT NOT NULL DEFAULT '',
    telefone TEXT NOT NULL DEFAULT '',
    "telefoneNormalizado" TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    version BIGINT NOT NULL DEFAULT 1,
    FOREIGN KEY ("organizationId", "empresaId") REFERENCES comercial.crm_empresa("organizationId", id)
);
CREATE INDEX crm_contato_telefone ON comercial.crm_contato("organizationId", "telefoneNormalizado");
CREATE INDEX crm_contato_empresa ON comercial.crm_contato("organizationId", "empresaId");
CREATE TABLE comercial.crm_lead (
    id UUID PRIMARY KEY,
    "empresaId" UUID NOT NULL UNIQUE,
    "organizationId" TEXT NOT NULL,
    situacao TEXT NOT NULL DEFAULT 'novo' CHECK (situacao IN ('novo','analise','qualificado','desqualificado')),
    motivo TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    version BIGINT NOT NULL DEFAULT 1,
    FOREIGN KEY ("organizationId", "empresaId") REFERENCES comercial.crm_empresa("organizationId", id)
);
CREATE TABLE comercial.crm_atividade (
    id UUID PRIMARY KEY,
    "empresaId" UUID NOT NULL,
    "organizationId" TEXT NOT NULL,
    titulo TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('ligacao','whatsapp','email','reuniao','tarefa','lembrete')),
    situacao TEXT NOT NULL CHECK (situacao IN ('pendente','concluida','cancelada')),
    descricao TEXT NOT NULL DEFAULT '',
    resultado TEXT NOT NULL DEFAULT '',
    responsavel TEXT NOT NULL,
    "prazoData" DATE,
    "concluidaEm" TIMESTAMPTZ,
    "autorNome" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    version BIGINT NOT NULL DEFAULT 1,
    FOREIGN KEY ("organizationId", "empresaId") REFERENCES comercial.crm_empresa("organizationId", id)
);
CREATE INDEX crm_atividade_empresa ON comercial.crm_atividade("organizationId", "empresaId", "createdAt");
CREATE INDEX crm_atividade_prazo ON comercial.crm_atividade("organizationId", situacao, "prazoData");
CREATE TABLE comercial.crm_evento (
    id UUID PRIMARY KEY,
    "empresaId" UUID NOT NULL,
    "organizationId" TEXT NOT NULL,
    tipo TEXT NOT NULL,
    descricao TEXT NOT NULL,
    "autorId" TEXT NOT NULL,
    "autorNome" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL,
    FOREIGN KEY ("organizationId", "empresaId") REFERENCES comercial.crm_empresa("organizationId", id)
);
CREATE INDEX crm_evento_empresa ON comercial.crm_evento("organizationId", "empresaId", "createdAt");
CREATE TABLE comercial.crm_origem_selecionada (
    "selectedId" BIGINT NOT NULL,
    PRIMARY KEY ("organizationId", "selectedId"),
    "empresaId" UUID NOT NULL,
    "organizationId" TEXT NOT NULL,
    "nomeOriginal" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL,
    FOREIGN KEY ("organizationId", "empresaId") REFERENCES comercial.crm_empresa("organizationId", id)
);

CREATE TABLE comercial.crm_origem_historico (
    id UUID PRIMARY KEY,
    "empresaId" UUID NOT NULL,
    "organizationId" TEXT NOT NULL,
    "historicoId" BIGINT NOT NULL,
    "leadId" BIGINT NOT NULL,
    "historicoCriadoEm" TEXT NOT NULL,
    "nomeOriginal" TEXT NOT NULL,
    "urlMapsOriginal" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL,
    UNIQUE ("organizationId", "historicoId", "leadId", "historicoCriadoEm"),
    FOREIGN KEY ("organizationId", "empresaId") REFERENCES comercial.crm_empresa("organizationId", id)
);
