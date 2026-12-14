import { useMutation, useQuery } from "@tanstack/react-query";
import { api, type HistoryDetail, type HistoryRecord } from "../api";
import { useAppStore } from "../store";
import { idLegadoValido } from "../utils/idLegadoValido";
import { Botao } from "./ui/Botao";
import "./historico.css";

function formatRelative(value: string) {
  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  if (!Number.isFinite(diff)) return "Sem data";
  const minutes = Math.max(0, Math.floor(diff / 60000));

  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes}min`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours}h`;

  const days = Math.floor(hours / 24);
  return `há ${days}d`;
}

export function HistoryPanel() {
  const currentParams = useAppStore((state) => state.searchParams);
  const openSavedLeads = useAppStore((state) => state.openSavedLeads);
  const historico = useQuery({
    queryKey: ["history"],
    queryFn: () => api.get<HistoryRecord[]>("/history").then((response) => response.data),
    refetchInterval: 5000,
  });
  const abertura = useMutation({ mutationFn: handleOpen });

  async function handleOpen(item: HistoryRecord) {
    if (!idLegadoValido(item.id)) return;
    const response = await api.get<HistoryDetail>(`/history/${item.id}`);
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

  return (
    <section className="painel historico-recente" aria-label="Prospecções recentes">
      <h2>Prospecções recentes</h2>
      {historico.isPending && <p role="status">Carregando prospecções…</p>}
      {historico.isError && <div className="historico-mensagem" role="alert">
        <p>Não foi possível carregar o histórico.</p>
        <Botao onClick={() => void historico.refetch()}>Tentar novamente</Botao>
      </div>}
      {abertura.isError && <p role="alert">Não foi possível abrir a prospecção. Tente novamente.</p>}
      {historico.data?.length === 0 ? (
        <p>Nenhuma extração registrada.</p>
      ) : (
        <ul>
          {historico.data?.map((item) => {
            const active =
              currentParams?.segmento === item.keyword &&
              currentParams?.cidade === item.city &&
              currentParams?.estado === item.state;

            return (
              <li key={item.id}>
                <button type="button" aria-current={active || undefined} disabled={abertura.isPending}
                  onClick={() => abertura.mutate(item)}>
                  <strong>{item.keyword} · {item.city}</strong>
                  <span>{item.leads_found.toLocaleString("pt-BR")} leads · {formatRelative(item.created_at)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
