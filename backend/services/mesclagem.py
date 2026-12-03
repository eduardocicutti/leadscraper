import json
from sqlalchemy import text

from backend.domain.crm import ContextoLocal, ErroCrm, normalizarTexto
from backend.repositories import crm_repository as repositorio
from backend.services.crm_service import agoraUtc, registrarEvento


def mesclarEmpresas(destinoId: str, origemId: str, versaoDestino: int, versaoOrigem: int,
                   camposDaOrigem: list[str], contexto: ContextoLocal) -> dict:
    if destinoId == origemId:
        raise ErroCrm("Selecione duas empresas diferentes.")
    with repositorio.transacao(bloquearEscrita=True) as banco:
        origem = repositorio.buscarEmpresa(banco, origemId, contexto)
        destino = repositorio.buscarEmpresa(banco, destinoId, contexto)
        if origem["arquivada"] or destino["arquivada"]:
            raise ErroCrm("Selecione cadastros ativos.", "CONFLITO", 409)
        if origem["version"] != versaoOrigem or destino["version"] != versaoDestino:
            raise ErroCrm("Atualize os cadastros antes de confirmar.", "CONFLITO", 409)
        parametros = {"org": contexto.organizationId, "origem": origemId, "destino": destinoId}
        qualificacoes = repositorio.consultar(banco,
            "SELECT empresaId, situacao FROM crm_lead WHERE organizationId=:org AND empresaId IN (:origem,:destino)",
            parametros)
        if len(qualificacoes) == 2 and any(linha["empresaId"] == origemId and linha["situacao"] == "convertido" for linha in qualificacoes):
            raise ErroCrm("Preserve como destino o cadastro com a oportunidade convertida. Se ambos tiverem conversão, revise os vínculos primeiro.", "CONFLITO", 409)
        valores = {campo: origem[campo] for campo in camposDaOrigem}
        if "nome" in valores:
            valores["nomeNormalizado"] = normalizarTexto(valores["nome"])
        if "cidade" in valores:
            valores["cidadeNormalizada"] = normalizarTexto(valores["cidade"])
        agora = agoraUtc()
        auditoria = {"origemId": origemId, "destinoId": destinoId, "camposDaOrigem": camposDaOrigem,
                     "cnpjOriginal": origem["cnpj"], "cnpjAnteriorDestino": destino["cnpj"]}
        baixa = {"arquivada": 1, "updatedAt": agora, "updatedBy": contexto.actorId}
        if "cnpj" in valores:
            baixa["cnpj"] = None
        repositorio.atualizar(banco, "crm_empresa", origemId, versaoOrigem, baixa, contexto)
        repositorio.atualizar(banco, "crm_empresa", destinoId, versaoDestino,
                              {**valores, "updatedAt": agora, "updatedBy": contexto.actorId}, contexto)
        for tabela in ("crm_atividade", "crm_contato", "crm_evento", "crm_origem_selecionada", "crm_origem_historico", "crm_oportunidade", "crm_projeto"):
            banco.execute(text(f"UPDATE {tabela} SET empresaId=:destino WHERE empresaId=:origem AND organizationId=:org"), parametros)
        banco.execute(text("UPDATE crm_lead SET empresaId=:destino WHERE empresaId=:origem AND organizationId=:org "
                           "AND NOT EXISTS (SELECT 1 FROM crm_lead WHERE empresaId=:destino)"), parametros)
        registrarEvento(banco, destinoId, "mesclagem", json.dumps(auditoria, ensure_ascii=False), contexto)
        registrarEvento(banco, origemId, "mesclagem", f"Cadastro incorporado à empresa {destinoId}.", contexto)
    return {"empresaId": destinoId, "origemId": origemId}
