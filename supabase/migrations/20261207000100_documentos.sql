CREATE TABLE comercial.documento_pasta (
    projeto_id UUID PRIMARY KEY REFERENCES comercial.projeto(id),
    servico TEXT NOT NULL, ano INTEGER NOT NULL CHECK(ano BETWEEN 1000 AND 9999)
);
CREATE TABLE comercial.documento_arquivo (
    id TEXT PRIMARY KEY, projeto_id UUID NOT NULL REFERENCES comercial.documento_pasta(projeto_id),
    nome TEXT NOT NULL, tipo TEXT NOT NULL, descricao TEXT NOT NULL,
    autor TEXT NOT NULL, criado_em TEXT NOT NULL, mime TEXT NOT NULL,
    conteudo BYTEA NOT NULL, assinatura TEXT NOT NULL, chave_envio TEXT NOT NULL,
    grupo TEXT NOT NULL, versao INTEGER NOT NULL CHECK(versao > 0),
    UNIQUE(projeto_id,autor,chave_envio), UNIQUE(grupo,versao)
);
CREATE INDEX documento_por_projeto ON comercial.documento_arquivo(projeto_id,criado_em,id);
CREATE TABLE comercial.documento_participante (
    arquivo_id TEXT NOT NULL REFERENCES comercial.documento_arquivo(id), membro_id TEXT NOT NULL,
    nome TEXT NOT NULL, PRIMARY KEY(arquivo_id,membro_id)
);
CREATE TABLE comercial.documento_evento (
    id TEXT PRIMARY KEY, arquivo_id TEXT NOT NULL REFERENCES comercial.documento_arquivo(id),
    autor TEXT NOT NULL, acao TEXT NOT NULL, criado_em TEXT NOT NULL
);
