CREATE TABLE comercial.projeto_empresa (
    "projetoId" uuid NOT NULL REFERENCES comercial.projeto(id) ON DELETE CASCADE,
    "empresaId" uuid NOT NULL REFERENCES comercial.crm_empresa(id),
    PRIMARY KEY ("projetoId", "empresaId")
);
CREATE TABLE comercial.projeto_tarefa (
    "projetoId" uuid NOT NULL REFERENCES comercial.projeto(id) ON DELETE CASCADE,
    "tarefaId" uuid NOT NULL REFERENCES comercial.tarefa(id),
    PRIMARY KEY ("projetoId", "tarefaId")
);
