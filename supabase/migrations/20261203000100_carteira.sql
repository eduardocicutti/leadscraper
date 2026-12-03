ALTER TABLE comercial.crm_lead DROP CONSTRAINT crm_lead_situacao_check;
ALTER TABLE comercial.crm_lead ADD CHECK (situacao IN ('novo','analise','qualificado','desqualificado','convertido'));

CREATE TABLE comercial.oportunidade (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "organizationId" text NOT NULL,
    "empresaId" uuid NOT NULL,
    "responsavelId" uuid NOT NULL,
    "leadId" uuid UNIQUE REFERENCES comercial.crm_lead(id),
    titulo text NOT NULL,
    etapa text NOT NULL DEFAULT 'contato' CHECK(etapa IN ('contato','diagnostico','proposta','negociacao','ganho','perdido')),
    "valorCentavos" bigint CHECK ("valorCentavos" >= 0),
    "dataFechamento" date,
    "motivoPerda" text,
    version bigint NOT NULL DEFAULT 1,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    UNIQUE ("organizationId",id,"empresaId"),
    FOREIGN KEY ("organizationId","empresaId") REFERENCES comercial.crm_empresa("organizationId",id),
    FOREIGN KEY ("organizationId","responsavelId") REFERENCES comercial.membro("organizationId",id),
    CHECK(etapa NOT IN ('proposta','negociacao','ganho') OR "valorCentavos" IS NOT NULL),
    CHECK((etapa IN ('ganho','perdido')) = ("dataFechamento" IS NOT NULL)),
    CHECK(etapa <> 'perdido' OR length(trim("motivoPerda")) > 0 AND "motivoPerda" IS NOT NULL)
);
CREATE TABLE comercial.projeto (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "organizationId" text NOT NULL,
    "empresaId" uuid NOT NULL,
    "responsavelId" uuid NOT NULL,
    "oportunidadeId" uuid UNIQUE,
    "tipoProjeto" text NOT NULL CHECK("tipoProjeto" IN ('prospeccao','entrega')),
    nome text NOT NULL,
    escopo text NOT NULL,
    "prazoData" date,
    situacao text NOT NULL DEFAULT 'ativo',
    version bigint NOT NULL DEFAULT 1,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY ("organizationId","empresaId") REFERENCES comercial.crm_empresa("organizationId",id),
    FOREIGN KEY ("organizationId","responsavelId") REFERENCES comercial.membro("organizationId",id),
    FOREIGN KEY ("organizationId","oportunidadeId","empresaId") REFERENCES comercial.oportunidade("organizationId",id,"empresaId"),
    CHECK(("tipoProjeto"='entrega') = ("oportunidadeId" IS NOT NULL))
);
CREATE TABLE comercial.marco (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "projetoId" uuid NOT NULL REFERENCES comercial.projeto(id),
    titulo text NOT NULL,
    "prazoData" date,
    situacao text NOT NULL DEFAULT 'pendente' CHECK(situacao IN ('pendente','concluido')),
    version bigint NOT NULL DEFAULT 1
);
CREATE INDEX marco_projeto ON comercial.marco ("projetoId");
CREATE INDEX oportunidade_carteira ON comercial.oportunidade ("organizationId","responsavelId","updatedAt");
CREATE INDEX projeto_carteira ON comercial.projeto ("organizationId","responsavelId","updatedAt");
