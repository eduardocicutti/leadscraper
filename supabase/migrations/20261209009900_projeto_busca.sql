CREATE TABLE comercial.projeto_busca (
    "projetoId" uuid NOT NULL REFERENCES comercial.projeto(id) ON DELETE CASCADE,
    "buscaId" uuid NOT NULL REFERENCES comercial.busca_agente(id),
    PRIMARY KEY ("projetoId", "buscaId")
);
