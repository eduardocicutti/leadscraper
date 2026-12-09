CREATE TABLE comercial.copia_template (
    id uuid PRIMARY KEY,
    "projetoId" uuid NOT NULL REFERENCES comercial.projeto(id),
    "autorId" uuid NOT NULL REFERENCES comercial.membro(id),
    modelo text NOT NULL,
    titulo text NOT NULL,
    assinatura text NOT NULL,
    "arquivoDrive" text UNIQUE
);
CREATE INDEX copia_template_projeto ON comercial.copia_template ("projetoId");
CREATE TABLE comercial.destinatario_template (
    "copiaId" uuid NOT NULL REFERENCES comercial.copia_template(id),
    "membroId" uuid NOT NULL REFERENCES comercial.membro(id),
    permissao text NOT NULL CHECK (permissao IN ('leitura','comentario','edicao')),
    estado text NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente','confirmado','revogar','revogado')),
    "permissaoDrive" text,
    PRIMARY KEY ("copiaId","membroId")
);
CREATE FUNCTION comercial.revogar_copias_membro() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.ativo AND NOT NEW.ativo THEN
        UPDATE comercial.destinatario_template SET estado='revogar' WHERE "membroId"=NEW.id AND estado IN ('pendente','confirmado');
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER revogar_copias_membro AFTER UPDATE OF ativo ON comercial.membro
FOR EACH ROW EXECUTE FUNCTION comercial.revogar_copias_membro();
