CREATE TABLE comercial.tarefa (
    id uuid PRIMARY KEY,
    "organizationId" text NOT NULL,
    "responsavelId" uuid NOT NULL,
    "autorId" uuid NOT NULL,
    "empresaId" uuid,
    titulo text NOT NULL CHECK (length(trim(titulo)) BETWEEN 1 AND 160),
    descricao text NOT NULL DEFAULT '' CHECK (length(descricao) <= 2000),
    situacao text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente','concluida','cancelada')),
    "prazoData" date,
    "criadaEm" timestamptz NOT NULL DEFAULT now(),
    versao bigint NOT NULL DEFAULT 1 CHECK (versao > 0),
    FOREIGN KEY ("organizationId","responsavelId") REFERENCES comercial.membro ("organizationId",id),
    FOREIGN KEY ("organizationId","autorId") REFERENCES comercial.membro ("organizationId",id),
    FOREIGN KEY ("organizationId","empresaId") REFERENCES comercial.crm_empresa ("organizationId",id)
);
CREATE INDEX tarefa_responsavel ON comercial.tarefa ("organizationId","responsavelId",situacao);
CREATE INDEX tarefa_prazo ON comercial.tarefa ("organizationId","prazoData",id);
