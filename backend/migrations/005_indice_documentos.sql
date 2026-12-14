ALTER TABLE documento_arquivo ADD COLUMN nome_exibido TEXT;
ALTER TABLE documento_arquivo ADD COLUMN revisao_metadados INTEGER NOT NULL DEFAULT 1;
ALTER TABLE documento_arquivo ADD COLUMN excluido_em TEXT;

CREATE INDEX documento_indice_disponivel ON documento_arquivo(criado_em DESC, id)
    WHERE excluido_em IS NULL;
