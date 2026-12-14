import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, History, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { api, type HistoryRecord } from "../api";
import { useAppStore } from "../store";
import { idLegadoValido } from "../utils/idLegadoValido";
import { Botao } from "./ui/Botao";
import { ModalComercial } from "./ui/Comercial";
import "./historico.css";

const SITUACOES: Record<HistoryRecord["status"], string> = {
  done: "Concluída",
  done_with_warnings: "Concluída com avisos",
  running: "Em andamento",
  error: "Falhou",
};

function formatDate(value: string) {
  const instante = new Date(value);
  if (!Number.isFinite(instante.getTime())) return "Sem data";
  return instante.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function PastProspectionsPage() {
  const queryClient = useQueryClient();
  const openSavedLeads = useAppStore((state) => state.openSavedLeads);
  const setRefreshJob = useAppStore((state) => state.setRefreshJob);

  const [segmento, setSegmento] = useState("");
  const [cidade, setCidade] = useState("");
  const [estado, setEstado] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [prospeccaoExcluir, definirProspeccaoExcluir] = useState<HistoryRecord | null>(null);
  const statusExecucao = useAppStore((state) => state.status);
  const existeExecucao = statusExecucao === "running" || statusExecucao === "pending";
  const temFiltros = Boolean(segmento || cidade || estado || statusFilter);

  const { data = [], isLoading, isError, refetch } = useQuery({
    queryKey: ["history"],
    queryFn: () => api.get<HistoryRecord[]>("/history").then((r) => r.data),
    refetchInterval: 5000,
  });

  const filtered = useMemo(() => {
    return data.filter((item) => {
      if (segmento && !item.keyword.toLowerCase().includes(segmento.toLowerCase())) {
        return false;
      }
      if (cidade && !item.city.toLowerCase().includes(cidade.toLowerCase())) {
        return false;
      }
      if (estado && item.state !== estado) {
        return false;
      }
      if (statusFilter && item.status !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [data, segmento, cidade, estado, statusFilter]);

  const estados = useMemo(
    () => [...new Set(data.map((item) => item.state).filter(Boolean))].sort(),
    [data],
  );

  const deleteMutation = useMutation({
    mutationFn: (id: number) => {
      if (!idLegadoValido(id)) throw new Error("Prospecção inválida.");
      return api.delete(`/history/${id}`);
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ["history"] });
      setSelectedIds((anteriores) => anteriores.filter((item) => item !== id));
      definirProspeccaoExcluir(null);
    },
  });

  const acaoHistorico = useMutation({
    mutationFn: async (acao: { tipo: "abrir" | "baixar" | "reler"; item: HistoryRecord } | { tipo: "reler-selecao" }) => {
      if (acao.tipo === "reler-selecao") return handleBatchRefresh();
      if (acao.tipo === "abrir") return handleOpen(acao.item);
      if (acao.tipo === "baixar") return handleDownload(acao.item);
      return handleRefresh(acao.item);
    },
  });

  async function handleOpen(item: HistoryRecord) {
    if (!idLegadoValido(item.id)) return;
    const response = await api.get(`/history/${item.id}`);
    openSavedLeads(
      {
        segmento: response.data.keyword,
        cidade: response.data.city,
        estado: response.data.state,
        prospectador: response.data.prospectador,
      },
      response.data.leads,
      item.id,
      response.data.status === "done_with_warnings",
    );
  }

  async function handleDownload(item: HistoryRecord) {
    if (!idLegadoValido(item.id)) return;
    const response = await api.get(`/history/${item.id}/download`, {
      responseType: "blob",
    });
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `leads_${item.keyword}_${item.city}.xlsx`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function handleRefresh(item: HistoryRecord) {
    if (!idLegadoValido(item.id)) return;
    const response = await api.post<{ job_id: string }>(`/history/${item.id}/refresh`);
    setRefreshJob(response.data.job_id);
  }

  async function handleBatchRefresh() {
    if (selectedIds.length === 0) return;
    const response = await api.post<{ job_id: string }>("/history/refresh-batch", {
      history_ids: selectedIds,
    });
    setRefreshJob(response.data.job_id);
  }

  function toggleSelect(id: number) {
    if (!idLegadoValido(id)) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  return (
    <div className="historico-pagina">
      <section className="painel historico-filtros" aria-label="Filtrar prospecções">
        <label className="campo">
          Segmento
          <input type="search" value={segmento} onChange={(e) => setSegmento(e.target.value)} placeholder="Buscar segmento" />
        </label>
        <label className="campo">
          Cidade
          <input type="search" value={cidade} onChange={(e) => setCidade(e.target.value)} placeholder="Buscar cidade" />
        </label>
        <label className="campo">
          Estado
          <select value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="">Todos</option>
            {estados.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
          </select>
        </label>
        <label className="campo">
          Situação
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">Todas</option>
            {Object.entries(SITUACOES).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
          </select>
        </label>
        <Botao
          variante="discreto"
          disabled={!temFiltros}
          onClick={() => { setSegmento(""); setCidade(""); setEstado(""); setStatusFilter(""); }}
        >
          Limpar filtros
        </Botao>
      </section>

      {isError && (
        <div className="aviso historico-mensagem" role="alert">
          <p>Não foi possível carregar o histórico. Verifique a conexão com o agente local.</p>
          <Botao onClick={() => void refetch()}>Tentar novamente</Botao>
        </div>
      )}
      {acaoHistorico.isError && (
        <p className="aviso" role="alert">
          Não foi possível concluir a ação. Confira a conexão com o agente local e tente novamente.
        </p>
      )}
      {acaoHistorico.isSuccess && acaoHistorico.variables.tipo.startsWith("reler") && (
        <p className="aviso" role="status">Releitura iniciada. Acompanhe a execução no Agente local.</p>
      )}

      <section className="painel historico-registros" aria-labelledby="historico-registros">
        <div className="historico-registros-cabecalho">
          <div>
            <h2 id="historico-registros">Prospecções registradas</h2>
            {!isLoading && (!isError || data.length > 0) && (
              <p role="status">{filtered.length.toLocaleString("pt-BR")} {filtered.length === 1 ? "prospecção" : "prospecções"}</p>
            )}
          </div>
          {selectedIds.length > 0 && (
            <Botao
              variante="primario"
              icone={RefreshCw}
              disabled={existeExecucao || acaoHistorico.isPending}
              carregando={acaoHistorico.isPending && acaoHistorico.variables.tipo === "reler-selecao"}
              onClick={() => acaoHistorico.mutate({ tipo: "reler-selecao" })}
            >
              Reler seleção ({selectedIds.length.toLocaleString("pt-BR")})
            </Botao>
          )}
        </div>

        {isLoading ? (
          <p className="historico-estado" role="status">Carregando prospecções…</p>
        ) : filtered.length === 0 ? (
          (!isError || data.length > 0) && (
            <div className="historico-estado">
              <History size={22} aria-hidden="true" />
              <p>{temFiltros ? "Nenhuma prospecção corresponde aos filtros." : "As prospecções concluídas aparecerão aqui."}</p>
            </div>
          )
        ) : (
          <div className="historico-tabela" role="region" aria-label="Tabela de prospecções" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col"><span className="sr-only">Selecionar</span></th>
                  <th scope="col">Segmento</th>
                  <th scope="col">Cidade</th>
                  <th scope="col">UF</th>
                  <th scope="col" className="historico-numero">Leads</th>
                  <th scope="col">Situação</th>
                  <th scope="col">Data</th>
                  <th scope="col">Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const selecionada = selectedIds.includes(item.id);
                  const carregandoAbertura = acaoHistorico.isPending
                    && acaoHistorico.variables.tipo === "abrir"
                    && acaoHistorico.variables.item.id === item.id;
                  const nomeProspeccao = item.keyword + " em " + item.city;
                  return (
                    <tr key={item.id} data-selecionada={selecionada}>
                      <td>
                        <input type="checkbox" aria-label={"Selecionar " + nomeProspeccao}
                          checked={selecionada} onChange={() => toggleSelect(item.id)} />
                      </td>
                      <th scope="row">{item.keyword}</th>
                      <td>{item.city}</td>
                      <td>{item.state}</td>
                      <td className="historico-numero">{item.leads_found.toLocaleString("pt-BR")}</td>
                      <td><span className="historico-situacao" data-situacao={item.status}>{SITUACOES[item.status] ?? "Desconhecida"}</span></td>
                      <td className="historico-data">{formatDate(item.created_at)}</td>
                      <td>
                        <div className="historico-acoes">
                          <Botao aria-label={"Abrir " + nomeProspeccao} carregando={carregandoAbertura}
                            disabled={acaoHistorico.isPending}
                            onClick={() => acaoHistorico.mutate({ tipo: "abrir", item })}>Abrir</Botao>
                          <Botao icone={Download} aria-label={"Exportar " + nomeProspeccao} title="Exportar"
                            disabled={acaoHistorico.isPending}
                            onClick={() => acaoHistorico.mutate({ tipo: "baixar", item })} />
                          <Botao icone={RefreshCw} aria-label={"Reler " + nomeProspeccao} title="Reler leads"
                            disabled={existeExecucao || acaoHistorico.isPending}
                            onClick={() => acaoHistorico.mutate({ tipo: "reler", item })} />
                          <Botao icone={Trash2} aria-label={"Excluir " + nomeProspeccao} title="Excluir"
                            className="historico-excluir" disabled={acaoHistorico.isPending}
                            onClick={() => { deleteMutation.reset(); definirProspeccaoExcluir(item); }} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {prospeccaoExcluir && (
        <ModalComercial titulo="Excluir prospecção" fechar={() => definirProspeccaoExcluir(null)} ocupado={deleteMutation.isPending}
          filhos={
            <div className="historico-confirmacao">
              <p>Excluir a prospecção <strong>{prospeccaoExcluir.keyword}</strong> em <strong>{prospeccaoExcluir.city} · {prospeccaoExcluir.state}</strong> do histórico?</p>
              {deleteMutation.isError && <p role="alert">Não foi possível excluir a prospecção. Tente novamente.</p>}
              <div className="acoes">
                <Botao disabled={deleteMutation.isPending} onClick={() => definirProspeccaoExcluir(null)}>Cancelar</Botao>
                <Botao className="historico-excluir" icone={Trash2} carregando={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(prospeccaoExcluir.id)}>Excluir prospecção</Botao>
              </div>
            </div>
          }
        />
      )}
    </div>
  );
}
