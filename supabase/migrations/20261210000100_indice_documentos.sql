ALTER TABLE comercial.documento_arquivo
    ADD COLUMN nome_exibido TEXT,
    ADD COLUMN revisao_metadados INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN excluido_em TEXT;

CREATE INDEX documento_indice_disponivel ON comercial.documento_arquivo(criado_em DESC, id)
    WHERE excluido_em IS NULL;
