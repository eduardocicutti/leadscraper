import { Download, ExternalLink, MapPin, Save } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { Lead } from "../api";
import { leadKey, useAppStore } from "../store";
import { ConverterLead } from "../features/crm/ConverterLead";
import { idLegadoValido } from "../utils/idLegadoValido";
import { urlHttp } from "../utils/urlHttp";
import { Botao } from "./ui/Botao";
import "../features/prospeccao/prospeccao.css";

function tempBadge(classificacao: string) {
  if (classificacao.includes("Quente")) return "Quente";
  if (classificacao.includes("Morno")) return "Morno";
  return "Frio";
}

function LinkCell({
  href,
  label,
  children,
}: {
  href?: string | null;
  label: string;
  children: React.ReactNode;
}) {
  const url = urlHttp(href);
  if (!url) {
    return <span>—</span>;
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      className="prospeccao-link"
    >
      {children}
    </a>
  );
}

export function LeadsTable() {
  const queryClient = useQueryClient();
  const leads = useAppStore((state) => state.leads);
  const status = useAppStore((state) => state.status);
  const jobId = useAppStore((state) => state.jobId);
  const searchParams = useAppStore((state) => state.searchParams);
  const selectedLeadKeys = useAppStore((state) => state.selectedLeadKeys);
  const toggleLeadSelection = useAppStore((state) => state.toggleLeadSelection);
  const clearLeadSelection = useAppStore((state) => state.clearLeadSelection);

  const selectedLeads = leads.filter((lead) => selectedLeadKeys.includes(leadKey(lead)));
  const podeAdicionarAoCrm =
    status === "done" &&
    leads.some((lead) => idLegadoValido(lead.id) && idLegadoValido(lead.history_id));
  const estaExecutando = status === "pending" || status === "running";

  async function handleDownload() {
    if (!jobId || !searchParams) return;

    if (jobId.startsWith("history:")) {
      const historyId = Number(jobId.slice("history:".length));
      if (!idLegadoValido(historyId)) return;
      const response = await api.get(`/history/${historyId}/download`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `leads_${searchParams.segmento}_${searchParams.cidade}.xlsx`;
      anchor.click();
      URL.revokeObjectURL(url);
      return;
    }

    if (!/^\d+$/.test(jobId)) return;
    const { segmento, cidade, estado, prospectador } = searchParams;
    const query = new URLSearchParams({ segmento, cidade, estado, prospectador }).toString();
    const response = await api.get(`/download/${jobId}?${query}`, {
      responseType: "blob",
    });
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `leads_${searchParams.segmento}_${searchParams.cidade}.xlsx`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function handleSaveSelected() {
    if (selectedLeads.length === 0) return;
    await api.post("/selected-leads", { leads: selectedLeads });
    clearLeadSelection();
    await queryClient.invalidateQueries({ queryKey: ["selected-leads"] });
  }

  const headerClass = "sticky top-0 text-left";
  const cellClass = "px-3 py-2.5 whitespace-nowrap";

  return (
    <section className="painel prospeccao-resultados" aria-labelledby="titulo-resultados-prospeccao">
      <header>
        <h2 id="titulo-resultados-prospeccao">Resultados da extração</h2>
        {(selectedLeads.length > 0 || (status === "done" && jobId)) && <div className="acoes">
          {selectedLeads.length > 0 ? (
            <Botao
              icone={Save}
              onClick={handleSaveSelected}
            >
              Salvar seleção ({selectedLeads.length})
            </Botao>
          ) : null}
          {status === "done" && jobId ? (
            <Botao
              icone={Download}
              onClick={handleDownload}
            >
              Exportar .xlsx
            </Botao>
          ) : null}
        </div>}
      </header>

      {leads.length === 0 ? (
        <div className="estado-vazio">
          <p>
            {estaExecutando
              ? "Os resultados ficam disponíveis ao concluir a extração."
              : status === "done"
                ? "Nenhum lead foi encontrado nesta extração."
                : "Escolha um município e um segmento para iniciar uma busca."}
          </p>
        </div>
      ) : (
        <div className="prospeccao-tabela" role="region" aria-label="Tabela de resultados" tabIndex={0}>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={`${headerClass} w-12`}>Sel.</th>
                <th className={`${headerClass} w-20`}>Temp.</th>
                <th className={`${headerClass} w-16`}>Score</th>
                <th className={`${headerClass} w-[220px]`}>Empresa</th>
                <th className={`${headerClass} w-[150px]`}>Categoria</th>
                <th className={`${headerClass} w-[120px]`}>Porte</th>
                <th className={`${headerClass} w-[140px]`}>Telefone</th>
                <th className={`${headerClass} w-16`}>Nota</th>
                <th className={`${headerClass} w-[70px]`}>Aval.</th>
                <th className={`${headerClass} w-16`}>Site</th>
                <th className={`${headerClass} w-16`}>Maps</th>
                <th className={`${headerClass} w-20`}>WA</th>
                {podeAdicionarAoCrm && <th className={headerClass}>CRM</th>}
              </tr>
            </thead>
            <tbody>
              {leads.map((lead: Lead, index) => {
                const badge = tempBadge(lead.classificacao);
                const key = leadKey(lead);
                const checked = selectedLeadKeys.includes(key);
                const urlWhatsApp = lead.is_whatsapp ? urlHttp(lead.whatsapp_link) : undefined;
                return (
                  <tr
                    key={`${lead.nome}-${lead.url_maps}-${index}`}
                    className="prospeccao-registro"
                  >
                    <td className={cellClass}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleLeadSelection(key)}
                        aria-label={"Selecionar " + lead.nome}
                      />
                    </td>
                    <td className={cellClass}>
                      <span className="prospeccao-classificacao">{badge}</span>
                    </td>
                    <td className={`${cellClass} font-medium tabular-nums`}>
                      {lead.score}
                    </td>
                    <td className={`${cellClass} prospeccao-empresa`}>
                      {lead.nome}
                    </td>
                    <td className={cellClass}>{lead.categoria}</td>
                    <td className={cellClass}>{lead.porte}</td>
                    <td className={cellClass}>
                      {lead.telefone || "—"}
                    </td>
                    <td className={cellClass}>{lead.nota ?? "—"}</td>
                    <td className={cellClass}>{lead.avaliacoes ?? 0}</td>
                    <td className={cellClass}>
                      <LinkCell href={lead.site} label="Abrir site">
                        <ExternalLink className="w-3.5 h-3.5" />
                      </LinkCell>
                    </td>
                    <td className={cellClass}>
                      <LinkCell href={lead.url_maps} label="Abrir Maps">
                        <MapPin className="w-3.5 h-3.5" />
                      </LinkCell>
                    </td>
                    <td className={cellClass}>
                      {urlWhatsApp ? (
                        <a
                          href={urlWhatsApp}
                          target="_blank"
                          rel="noreferrer"
                          className="prospeccao-link"
                        >
                          WhatsApp
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    {podeAdicionarAoCrm && (
                      <td className={cellClass}>
                        {idLegadoValido(lead.id) && idLegadoValido(lead.history_id) ? (
                          <ConverterLead
                            key={`${lead.history_id}:${lead.id}`}
                            leadId={lead.id}
                            historicoId={lead.history_id}
                          />
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
