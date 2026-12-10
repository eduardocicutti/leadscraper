CREATE TABLE comercial.dispositivo_agente (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "organizationId" text NOT NULL,
    "membroId" uuid NOT NULL,
    nome text NOT NULL,
    credencial text NOT NULL UNIQUE,
    "provaNavegador" text NOT NULL,
    "vistoEm" timestamptz NOT NULL DEFAULT now(),
    "revogadoEm" timestamptz,
    FOREIGN KEY ("organizationId", "membroId") REFERENCES comercial.membro ("organizationId", id)
);

CREATE TABLE comercial.pareamento_agente (
    codigo text PRIMARY KEY,
    "organizationId" text NOT NULL,
    "membroId" uuid NOT NULL,
    "provaNavegador" text NOT NULL,
    "expiraEm" timestamptz NOT NULL DEFAULT now() + interval '5 minutes',
    "dispositivoId" uuid REFERENCES comercial.dispositivo_agente(id),
    FOREIGN KEY ("organizationId","membroId") REFERENCES comercial.membro ("organizationId", id)
);

CREATE TABLE comercial.busca_agente (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "dispositivoId" uuid NOT NULL REFERENCES comercial.dispositivo_agente(id),
    "chaveEnvio" text NOT NULL,
    segmento text NOT NULL,
    municipio text NOT NULL,
    uf text NOT NULL,
    quantidade integer NOT NULL CHECK (quantidade BETWEEN 1 AND 500),
    situacao text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente','executando','cancelando','cancelada','concluida','falha')),
    "fencingToken" bigint NOT NULL DEFAULT 0,
    "leaseAte" timestamptz,
    processados integer NOT NULL DEFAULT 0,
    falhas integer NOT NULL DEFAULT 0,
    "criadaEm" timestamptz NOT NULL DEFAULT now(),
    UNIQUE ("dispositivoId","chaveEnvio")
);
CREATE INDEX busca_agente_fila ON comercial.busca_agente ("dispositivoId", situacao, "criadaEm");
CREATE TABLE comercial.lote_agente (
    "buscaId" uuid NOT NULL REFERENCES comercial.busca_agente(id),
    chave text NOT NULL,
    assinatura text NOT NULL,
    PRIMARY KEY ("buscaId", chave)
);
CREATE TABLE comercial.resultado_agente (
    "buscaId" uuid NOT NULL REFERENCES comercial.busca_agente(id),
    chave text NOT NULL,
    dados jsonb NOT NULL,
    PRIMARY KEY ("buscaId", chave)
);
