import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { api, type HistoryRecord, type SelectedLeadFilters } from "../../api";
import { Botao } from "../../components/ui/Botao";
import { ModalComercial } from "../../components/ui/Comercial";
import { useAppStore } from "../../store";
import { CHAVE_OPERACOES_PLANILHAS, exportarRegistros, mensagemFalha } from "./servico";

export function ExportarPlanilha({ fechar, aoExportar, origemInicial }: {
  fechar: () => void;
  aoExportar: () => void;
  origemInicial: "lista" | "historico";
}) {
  const prospectador = useAppStore((estado) => estado.prospectador);
  const consultas = useQueryClient();
  const [origem, alterarOrigem] = useState(origemInicial);
  const [busca, alterarBusca] = useState("");
  const [erro, alterarErro] = useState("");
  const [filtros, alterarFiltros] = useState<SelectedLeadFilters>({
    segmento: "", cidade: "", estado: "", temperatura: "", com_whatsapp: "", com_site: "", prospectador,
  });
  const historico = useQuery({
    queryKey: ["history"],
    queryFn: ({ signal }) => api.get<HistoryRecord[]>("/history", { signal }).then((r) => r.data),
    enabled: origem === "historico",
  });
  const concluidas = historico.data?.filter((item) =>
    item.status === "done" || item.status === "done_with_warnings",
  ) || [];
  const prospeccao = concluidas.find((item) => String(item.id) === busca);
  const exportacao = useMutation({
    mutationFn: () => exportarRegistros(filtros, origem === "historico" ? prospeccao : undefined),
    onMutate: () => alterarErro(""),
    onSuccess: aoExportar,
    onSettled: () => consultas.invalidateQueries({ queryKey: CHAVE_OPERACOES_PLANILHAS }),
    onError: async (falha) => alterarErro(await mensagemFalha(falha, "Não foi possível gerar a planilha.")),
  });
  const definir = (campo: keyof SelectedLeadFilters, valor: string) =>
    alterarFiltros((anteriores) => ({ ...anteriores, [campo]: valor }));

  return <ModalComercial titulo="Exportar registros" fechar={fechar} ocupado={exportacao.isPending} filhos={
    <form className="planilhas-dialogo" onSubmit={(evento) => {
      evento.preventDefault();
      if (!exportacao.isPending && (origem === "lista" || prospeccao)) exportacao.mutate();
    }}>
      <label className="planilhas-campo">
        <span>Origem</span>
        <select value={origem} disabled={exportacao.isPending}
          onChange={(evento) => { alterarErro(""); alterarOrigem(evento.target.value === "historico" ? "historico" : "lista"); }}>
          <option value="lista">Lista Preferencial</option>
          <option value="historico">Histórico de prospecção</option>
        </select>
      </label>
      {origem === "historico" ? (
        <>
          <label className="planilhas-campo">
            <span>Prospecção salva</span>
            <select value={busca} onChange={(evento) => alterarBusca(evento.target.value)} disabled={exportacao.isPending || !concluidas.length} required>
              <option value="">Selecione uma prospecção</option>
              {concluidas.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.keyword} · {item.city}/{item.state} · {new Date(item.created_at).toLocaleDateString("pt-BR")} · {item.leads_found} leads
                </option>
              ))}
            </select>
          </label>
          {historico.isPending && <p role="status">Carregando prospecções…</p>}
          {historico.isError && <p role="alert" className="planilhas-erro">Não foi possível carregar o histórico. <button type="button" onClick={() => void historico.refetch()}>Tentar novamente</button></p>}
          {historico.isSuccess && !concluidas.length && <p>Nenhuma prospecção concluída disponível para exportar.</p>}
        </>
      ) : (
        <fieldset className="planilhas-filtros-exportacao" disabled={exportacao.isPending}>
          <legend>Filtros da Lista Preferencial</legend>
          <label className="planilhas-campo"><span>Segmento</span><input value={filtros.segmento} onChange={(e) => definir("segmento", e.target.value)} /></label>
          <label className="planilhas-campo"><span>Cidade</span><input value={filtros.cidade} onChange={(e) => definir("cidade", e.target.value)} /></label>
          <label className="planilhas-campo"><span>UF</span><input value={filtros.estado} maxLength={2} onChange={(e) => definir("estado", e.target.value.toUpperCase())} /></label>
          <label className="planilhas-campo"><span>Temperatura</span>
            <select value={filtros.temperatura} onChange={(e) => definir("temperatura", e.target.value)}>
              <option value="">Todas</option><option value="quente">Quente</option><option value="morno">Morno</option><option value="frio">Frio</option>
            </select>
          </label>
          <label className="planilhas-campo"><span>WhatsApp</span>
            <select value={filtros.com_whatsapp} onChange={(e) => definir("com_whatsapp", e.target.value)}>
              <option value="">Todos</option><option value="sim">Com WhatsApp</option><option value="nao">Sem WhatsApp</option>
            </select>
          </label>
          <label className="planilhas-campo"><span>Site</span>
            <select value={filtros.com_site} onChange={(e) => definir("com_site", e.target.value)}>
              <option value="">Todos</option><option value="sim">Com site</option><option value="nao">Sem site</option>
            </select>
          </label>
        </fieldset>
      )}
      {erro && <p className="planilhas-erro" role="alert">{erro}</p>}
      <footer className="planilhas-dialogo-acoes">
        <Botao onClick={fechar} disabled={exportacao.isPending}>Cancelar</Botao>
        <Botao type="submit" variante="primario" icone={Download} carregando={exportacao.isPending}
          disabled={origem === "historico" && !prospeccao}>Baixar XLSX</Botao>
      </footer>
    </form>
  } />;
}
