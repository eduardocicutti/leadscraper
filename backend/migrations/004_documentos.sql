CREATE TABLE documento_pasta (
    projeto_id TEXT PRIMARY KEY REFERENCES crm_projeto(id),
    servico TEXT NOT NULL, ano INTEGER NOT NULL CHECK(ano BETWEEN 1000 AND 9999)
);
CREATE TABLE documento_arquivo (
    id TEXT PRIMARY KEY, projeto_id TEXT NOT NULL REFERENCES documento_pasta(projeto_id),
    nome TEXT NOT NULL, tipo TEXT NOT NULL, descricao TEXT NOT NULL,
    autor TEXT NOT NULL, criado_em TEXT NOT NULL, mime TEXT NOT NULL,
    conteudo BLOB NOT NULL, assinatura TEXT NOT NULL, chave_envio TEXT NOT NULL,
    grupo TEXT NOT NULL, versao INTEGER NOT NULL CHECK(versao > 0),
    UNIQUE(projeto_id,autor,chave_envio), UNIQUE(grupo,versao)
);
CREATE INDEX documento_por_projeto ON documento_arquivo(projeto_id,criado_em,id);
CREATE TABLE documento_participante (
    arquivo_id TEXT NOT NULL REFERENCES documento_arquivo(id), membro_id TEXT NOT NULL,
    nome TEXT NOT NULL, PRIMARY KEY(arquivo_id,membro_id)
);
CREATE TABLE documento_evento (
    id TEXT PRIMARY KEY, arquivo_id TEXT NOT NULL REFERENCES documento_arquivo(id),
    autor TEXT NOT NULL, acao TEXT NOT NULL, criado_em TEXT NOT NULL
);
