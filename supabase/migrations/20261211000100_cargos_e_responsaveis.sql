ALTER TABLE comercial.membro
    DROP CONSTRAINT membro_cargo_check,
    ADD CONSTRAINT membro_cargo_check CHECK (cargo IN (
        'assessor', 'assessorComercial', 'assessorMarketing', 'gerenteComercial', 'gerenteMarketing',
        'diretorComercial', 'diretorComercialMarketing', 'presidente'
    )),
    ADD COLUMN "acumulaDiretoriaComercial" boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT membro_acumulo_presidencia CHECK (NOT "acumulaDiretoriaComercial" OR cargo = 'presidente');

ALTER TABLE comercial.projeto
    ADD COLUMN "autorId" uuid,
    ADD FOREIGN KEY ("organizationId", "autorId") REFERENCES comercial.membro ("organizationId", id);
