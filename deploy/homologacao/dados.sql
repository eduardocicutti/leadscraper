BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM comercial.membro WHERE "organizationId" <> 'adapti-homologacao')
       OR EXISTS (SELECT 1 FROM comercial.crm_empresa WHERE "organizationId" <> 'adapti-homologacao') THEN
        RAISE EXCEPTION 'Use um banco exclusivo de homologação.';
    END IF;
END;
$$;

INSERT INTO comercial.membro (id,"organizationId",email,nome,cargo,"equipeId") VALUES
    ('9ad10000-0000-4000-8000-000000000001','adapti-homologacao','presidencia@homologacao.example.invalid','Presidência Demo','presidente','comercial'),
    ('9ad10000-0000-4000-8000-000000000002','adapti-homologacao','diretoria@homologacao.example.invalid','Diretoria Demo','diretorComercial','comercial'),
    ('9ad10000-0000-4000-8000-000000000003','adapti-homologacao','assessoria@homologacao.example.invalid','Assessoria Demo','assessor','comercial'),
    ('9ad10000-0000-4000-8000-000000000004','adapti-homologacao','marketing@homologacao.example.invalid','Marketing Demo','assessorMarketing','marketing')
ON CONFLICT (id) DO NOTHING;

INSERT INTO comercial.crm_empresa (
    id,"organizationId",nome,"nomeNormalizado",segmento,cidade,"cidadeNormalizada",uf,responsavel,
    "createdBy","updatedBy","createdAt","updatedAt"
) VALUES
    ('9ad20000-0000-4000-8000-000000000001','adapti-homologacao','Empresa Fictícia Aurora','empresa ficticia aurora','Serviços','Vitória','vitoria','ES','9ad10000-0000-4000-8000-000000000003','homologacao','homologacao',now(),now()),
    ('9ad20000-0000-4000-8000-000000000002','adapti-homologacao','Empresa Fictícia Horizonte','empresa ficticia horizonte','Comércio','Vitória','vitoria','ES','9ad10000-0000-4000-8000-000000000004','homologacao','homologacao',now(),now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO comercial.oportunidade (
    id,"organizationId","empresaId","responsavelId",titulo,etapa,"valorCentavos"
) VALUES
    ('9ad30000-0000-4000-8000-000000000001','adapti-homologacao','9ad20000-0000-4000-8000-000000000001','9ad10000-0000-4000-8000-000000000003','Portal de demonstração','proposta',250000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO comercial.projeto (
    id,"organizationId","empresaId","responsavelId","autorId","tipoProjeto",nome,escopo
) VALUES
    ('9ad40000-0000-4000-8000-000000000001','adapti-homologacao','9ad20000-0000-4000-8000-000000000001','9ad10000-0000-4000-8000-000000000003','9ad10000-0000-4000-8000-000000000002','prospeccao','Prospecção de demonstração','Registros fictícios para o ensaio comercial.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO comercial.tarefa (
    id,"organizationId","empresaId","responsavelId","autorId",titulo
) VALUES
    ('9ad50000-0000-4000-8000-000000000001','adapti-homologacao','9ad20000-0000-4000-8000-000000000001','9ad10000-0000-4000-8000-000000000003','9ad10000-0000-4000-8000-000000000002','Revisar proposta fictícia'),
    ('9ad50000-0000-4000-8000-000000000002','adapti-homologacao','9ad20000-0000-4000-8000-000000000002','9ad10000-0000-4000-8000-000000000004','9ad10000-0000-4000-8000-000000000001','Revisar campanha fictícia')
ON CONFLICT (id) DO NOTHING;

COMMIT;
