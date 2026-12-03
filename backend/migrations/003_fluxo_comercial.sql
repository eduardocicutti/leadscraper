ALTER TABLE crm_lead RENAME TO crm_lead_anterior;
CREATE TABLE crm_lead (
    id TEXT PRIMARY KEY,
    empresaId TEXT NOT NULL UNIQUE REFERENCES crm_empresa(id),
    organizationId TEXT NOT NULL,
    situacao TEXT NOT NULL DEFAULT 'novo' CHECK (situacao IN ('novo','analise','qualificado','convertido','desqualificado')),
    motivo TEXT NOT NULL DEFAULT '',
    createdBy TEXT NOT NULL,
    updatedBy TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1
);
INSERT INTO crm_lead SELECT id,empresaId,organizationId,situacao,motivo,createdBy,updatedBy,createdAt,updatedAt,version FROM crm_lead_anterior;
DROP TABLE crm_lead_anterior;
CREATE TABLE crm_oportunidade (
    id TEXT PRIMARY KEY, organizationId TEXT NOT NULL, empresaId TEXT NOT NULL REFERENCES crm_empresa(id),
    leadId TEXT UNIQUE REFERENCES crm_lead(id), titulo TEXT NOT NULL, responsavel TEXT NOT NULL,
    etapa TEXT NOT NULL CHECK (etapa IN ('contato','diagnostico','proposta','negociacao','ganho','perdido')),
    valorCentavos INTEGER CHECK (valorCentavos >= 0), dataFechamento TEXT, motivoPerda TEXT NOT NULL DEFAULT '',
    createdBy TEXT NOT NULL, updatedBy TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, version INTEGER NOT NULL
);
CREATE INDEX oportunidade_quadro ON crm_oportunidade(organizationId,etapa,updatedAt);
CREATE TABLE crm_projeto (
    id TEXT PRIMARY KEY, organizationId TEXT NOT NULL, empresaId TEXT NOT NULL REFERENCES crm_empresa(id),
    oportunidadeId TEXT UNIQUE REFERENCES crm_oportunidade(id), nome TEXT NOT NULL, escopo TEXT NOT NULL,
    responsavel TEXT NOT NULL, tipoProjeto TEXT NOT NULL CHECK (tipoProjeto IN ('entrega','prospeccao')),
    situacao TEXT NOT NULL CHECK(situacao IN ('planejado','em_andamento','concluido','cancelado')), prazoData TEXT,
    createdBy TEXT NOT NULL, updatedBy TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, version INTEGER NOT NULL
);
CREATE INDEX projeto_empresa ON crm_projeto(organizationId,empresaId);
CREATE TABLE crm_marco (
    id TEXT PRIMARY KEY, organizationId TEXT NOT NULL, projetoId TEXT NOT NULL REFERENCES crm_projeto(id),
    titulo TEXT NOT NULL, prazoData TEXT, situacao TEXT NOT NULL CHECK(situacao IN ('pendente','concluido')),
    createdBy TEXT NOT NULL, updatedBy TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, version INTEGER NOT NULL
);
CREATE INDEX marco_projeto ON crm_marco(organizationId,projetoId);
CREATE TABLE crm_projeto_vinculo (
    projetoId TEXT NOT NULL REFERENCES crm_projeto(id), tipo TEXT NOT NULL CHECK(tipo IN ('empresa','atividade','busca')),
    registroId TEXT NOT NULL, nome TEXT NOT NULL, createdBy TEXT NOT NULL, createdAt TEXT NOT NULL,
    PRIMARY KEY(projetoId,tipo,registroId)
);
