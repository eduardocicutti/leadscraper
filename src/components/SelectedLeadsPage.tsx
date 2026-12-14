import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, ExternalLink, MapPin, RefreshCw, Send, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  type MessageTemplateResponse,
  type SelectedLead,
  type SelectedLeadFilters,
} from "../api";
import { useAppStore } from "../store";
import { AssistenteImportacao } from "../features/planilhas/AssistenteImportacao";
import { CHAVE_OPERACOES_PLANILHAS } from "../features/planilhas/servico";
import { ConverterLead } from "../features/crm/ConverterLead";
import { idLegadoValido } from "../utils/idLegadoValido";
import { urlHttp } from "../utils/urlHttp";
import { Botao } from "./ui/Botao";
import { ModalComercial } from "./ui/Comercial";
import "./leads.css";

const TEMPLATE_VARS = ["empresa", "segmento", "cidade", "estado", "prospectador"];

function temperaturaDoLead(classificacao: string) {
  if (classificacao.includes("Quente")) {
    return { rotulo: "Quente", classe: "quente" };
  }
  if (classificacao.includes("Morno")) {
    return { rotulo: "Morno", classe: "morno" };
  }
  return { rotulo: "Frio", classe: "frio" };
}

function invalidTemplateVars(template: string): string[] {
  const used = [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  return [...new Set(used.filter((name) => !TEMPLATE_VARS.includes(name)))];
}

const formatoNumero = new Intl.NumberFormat("pt-BR");

function limparRascunhoSalvo(rascunhos: Record<number, string>, id: number, salvo?: string) {
  if (rascunhos[id] !== salvo) return rascunhos;
  const restantes = { ...rascunhos };
  delete restantes[id];
  return restantes;
}

export function SelectedLeadsPage() {
  const queryClient = useQueryClient();
  const prospectador = useAppStore((state) => state.prospectador);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const botaoImportar = useRef<HTMLButtonElement>(null);
  const botaoRemover = useRef<HTMLButtonElement>(null);
  const tituloLista = useRef<HTMLHeadingElement>(null);

  const [segmento, setSegmento] = useState("");
  const [cidade, setCidade] = useState("");
  const [estado, setEstado] = useState("");
  const [temperatura, setTemperatura] = useState("");
  const [comWhatsapp, setComWhatsapp] = useState("");
  const [comSite, setComSite] = useState("");
  const [templateSegmento, setTemplateSegmento] = useState("");
  const [template, setTemplate] = useState("");
  const [templateDirty, setTemplateDirty] = useState(false);
  const [editingNotes, setEditingNotes] = useState<Record<number, string>>({});
  const [editingMessages, setEditingMessages] = useState<Record<number, string>>({});
  const [arquivoImportado, selecionarArquivoImportado] = useState<File>();
  const [leadParaRemover, selecionarLeadParaRemover] = useState<SelectedLead>();
  const [leadRemovido, definirLeadRemovido] = useState("");

  const { data: leads = [], isLoading, isError, refetch } = useQuery({
    queryKey: ["selected-leads"],
    queryFn: () => api.get<SelectedLead[]>("/selected-leads").then((r) => r.data),
  });

  const templateQuery = useQuery({
    queryKey: ["message-template", templateSegmento],
    queryFn: () =>
      api
        .get<{ template: string }>("/selected-leads/message-template", {
          params: templateSegmento ? { segmento: templateSegmento } : {},
        })
        .then((r) => r.data.template),
  });

  useEffect(() => {
    if (templateQuery.data !== undefined && !templateDirty) {
      setTemplate(templateQuery.data);
    }
  }, [templateQuery.data, templateDirty]);

  const displayTemplate = template;

  const invalidVars = useMemo(
    () => invalidTemplateVars(displayTemplate || ""),
    [displayTemplate],
  );

  const filtered = useMemo(() => {
    return leads.filter((lead) => {
      if (segmento && !(lead.segmento || lead.categoria).toLowerCase().includes(segmento.toLowerCase())) {
        return false;
      }
      if (cidade && !lead.cidade.toLowerCase().includes(cidade.toLowerCase())) {
        return false;
      }
      if (estado && lead.estado !== estado) {
        return false;
      }
      if (temperatura === "quente" && !lead.classificacao.includes("Quente")) {
        return false;
      }
      if (temperatura === "morno" && !lead.classificacao.includes("Morno")) {
        return false;
      }
      if (temperatura === "frio" && !lead.classificacao.includes("Frio")) {
        return false;
      }
      if (comWhatsapp === "sim" && !lead.is_whatsapp) {
        return false;
      }
      if (comWhatsapp === "nao" && lead.is_whatsapp) {
        return false;
      }
      if (comSite === "sim" && !lead.site) {
        return false;
      }
      if (comSite === "nao" && lead.site) {
        return false;
      }
      return true;
    });
  }, [leads, segmento, cidade, estado, temperatura, comWhatsapp, comSite]);

  const estados = useMemo(
    () => [...new Set(leads.map((l) => l.estado).filter(Boolean))].sort(),
    [leads],
  );

  const segmentos = useMemo(
    () => [...new Set(leads.map((l) => l.segmento || l.categoria).filter(Boolean))].sort(),
    [leads],
  );

  const activeFilters: SelectedLeadFilters = {
    segmento,
    cidade,
    estado,
    temperatura,
    com_whatsapp: comWhatsapp,
    com_site: comSite,
    prospectador,
  };
  const temFiltros = Boolean(segmento || cidade || estado || temperatura || comWhatsapp || comSite);

  const refreshMutation = useMutation({
    mutationFn: ({ mensagem, segmentoDoModelo }: { mensagem: string; segmentoDoModelo: string }) =>
      api
        .post<MessageTemplateResponse>("/selected-leads/refresh-links", {
          template: mensagem,
          segmento: segmentoDoModelo || undefined,
        })
        .then((r) => r.data),
    onSuccess: (resposta, { mensagem, segmentoDoModelo }) => {
      const modeloAtualizado = segmentoDoModelo ? mensagem : resposta.template;
      setTemplate(modeloAtualizado);
      setTemplateDirty(false);
      queryClient.setQueryData(["message-template", segmentoDoModelo], modeloAtualizado);
      queryClient.setQueryData(["selected-leads"], resposta.leads);
    },
  });

  const exportMutation = useMutation({
    mutationFn: () =>
      api.post("/selected-leads/export", activeFilters, { responseType: "blob" }),
    onSuccess: (response) => {
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "lista_preferencial_filtrada.xlsx";
      anchor.click();
      URL.revokeObjectURL(url);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: CHAVE_OPERACOES_PLANILHAS }),
  });

  const saveLeadMutation = useMutation({
    scope: { id: "edicao-leads-selecionados" },
    mutationFn: ({
      id,
      notes,
      custom_message,
    }: {
      id: number;
      notes?: string;
      custom_message?: string;
    }) => {
      if (!idLegadoValido(id)) throw new Error("Lead inválido.");
      return api.patch<SelectedLead>(`/selected-leads/${id}`, { notes, custom_message });
    },
    onSuccess: ({ data: leadSalvo }, edicao) => {
      queryClient.setQueryData<SelectedLead[]>(["selected-leads"], (atuais) =>
        atuais?.map((lead) => lead.id === leadSalvo.id ? leadSalvo : lead),
      );
      void queryClient.invalidateQueries({ queryKey: ["selected-leads"] });
      if (edicao.notes !== undefined) {
        setEditingNotes((rascunhos) => limparRascunhoSalvo(rascunhos, edicao.id, edicao.notes));
      }
      if (edicao.custom_message !== undefined) {
        setEditingMessages((rascunhos) => limparRascunhoSalvo(rascunhos, edicao.id, edicao.custom_message));
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => {
      if (!idLegadoValido(id)) throw new Error("Lead inválido.");
      return api.delete(`/selected-leads/${id}`);
    },
    onSuccess: () => {
      definirLeadRemovido(leadParaRemover?.nome ?? "");
      selecionarLeadParaRemover(undefined);
      queryClient.invalidateQueries({ queryKey: ["selected-leads"] });
      requestAnimationFrame(() => tituloLista.current?.focus({ preventScroll: true }));
    },
  });

  function handleTemplateChange(value: string) {
    setTemplate(value);
    setTemplateDirty(true);
  }

  function getNotes(lead: SelectedLead) {
    return editingNotes[lead.id] ?? lead.notes;
  }

  function getCustomMessage(lead: SelectedLead) {
    return editingMessages[lead.id] ?? lead.custom_message ?? "";
  }

  function handleNotesBlur(lead: SelectedLead) {
    const notes = getNotes(lead);
    if (notes !== lead.notes) {
      saveLeadMutation.mutate({ id: lead.id, notes });
    }
  }

  function handleMessageBlur(lead: SelectedLead) {
    const custom_message = getCustomMessage(lead);
    if (custom_message !== (lead.custom_message ?? "")) {
      saveLeadMutation.mutate({ id: lead.id, custom_message });
    }
  }

  function handleImportChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    selecionarArquivoImportado(file);
    event.target.value = "";
  }

  function limparFiltros() {
    setSegmento("");
    setCidade("");
    setEstado("");
    setTemperatura("");
    setComWhatsapp("");
    setComSite("");
  }

  function fecharConfirmacao() {
    selecionarLeadParaRemover(undefined);
    requestAnimationFrame(() => botaoRemover.current?.focus());
  }

  return (
    <div className="leads">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xlsm,.xltx,.xltm,.csv,.tsv"
        onChange={handleImportChange}
        hidden
      />

      <section className="leads-lista" aria-labelledby="leads-titulo">
        <header className="leads-cabecalho">
          <div>
            <h2 id="leads-titulo" ref={tituloLista} tabIndex={-1}>Lista Preferencial</h2>
            {!isLoading && !isError && (
              <p className="leads-contagem" role="status">
                {temFiltros
                  ? `${formatoNumero.format(filtered.length)} de ${formatoNumero.format(leads.length)} leads`
                  : `${formatoNumero.format(leads.length)} ${leads.length === 1 ? "lead" : "leads"}`}
              </p>
            )}
          </div>
          <div className="leads-acoes">
            <Botao variante="primario" icone={Upload} onClick={(evento) => {
              botaoImportar.current = evento.currentTarget;
              fileInputRef.current?.click();
            }}>
              Importar planilha
            </Botao>
            <Botao
              icone={Download}
              carregando={exportMutation.isPending}
              onClick={() => exportMutation.mutate()}
            >
              {exportMutation.isPending ? "Exportando…" : "Exportar filtro"}
            </Botao>
          </div>
        </header>

        <details className="leads-modelo">
          <summary>
            <span>Mensagem base</span>
            <ChevronDown size={17} aria-hidden="true" />
          </summary>
          <div className="leads-modelo-corpo">
            <div className="leads-modelo-controles">
              <label className="leads-campo">
                <span>Modelo de mensagem</span>
                <select
                  value={templateSegmento}
                  disabled={refreshMutation.isPending}
                  onChange={(evento) => {
                    setTemplateSegmento(evento.target.value);
                    setTemplateDirty(false);
                    refreshMutation.reset();
                  }}
                  className="leads-entrada"
                >
                  <option value="">Modelo global</option>
                  {segmentos.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <Botao
                variante="primario"
                icone={RefreshCw}
                carregando={refreshMutation.isPending}
                disabled={templateQuery.isPending || templateQuery.isError || invalidVars.length > 0}
                onClick={() => refreshMutation.mutate({ mensagem: displayTemplate, segmentoDoModelo: templateSegmento })}
              >
                {refreshMutation.isPending ? "Atualizando…" : "Atualizar links"}
              </Botao>
            </div>
            {templateQuery.isError && (
              <div className="leads-feedback" role="alert">
                Não foi possível carregar a mensagem base.
                <Botao onClick={() => void templateQuery.refetch()}>Tentar novamente</Botao>
              </div>
            )}
            <label className="leads-campo">
              <span>Mensagem usada nos links de WhatsApp</span>
              <textarea
                className="leads-entrada"
                value={displayTemplate}
                onChange={(evento) => {
                  handleTemplateChange(evento.target.value);
                  refreshMutation.reset();
                }}
                rows={4}
                disabled={templateQuery.isPending || refreshMutation.isPending}
                aria-describedby="leads-variaveis"
                aria-invalid={invalidVars.length > 0 || undefined}
                aria-errormessage={invalidVars.length ? "leads-variaveis-invalidas" : undefined}
              />
            </label>
            <p className="leads-variaveis" id="leads-variaveis">
              <span>Variáveis disponíveis</span>
              {TEMPLATE_VARS.map((variavel) => <code key={variavel}>{`{${variavel}}`}</code>)}
            </p>
            {invalidVars.length > 0 && (
              <p className="leads-erro" id="leads-variaveis-invalidas" role="alert">
                Variáveis inválidas {invalidVars.map((variavel) => `{${variavel}}`).join(", ")}.
              </p>
            )}
            {refreshMutation.isError && <p className="leads-erro" role="alert">Não foi possível atualizar os links. Tente novamente.</p>}
            {refreshMutation.isSuccess && <p className="leads-sucesso" role="status">Links atualizados.</p>}
            <p className="leads-metadado">Prospectador atual · {prospectador}</p>
          </div>
        </details>

        <div className="leads-filtros" role="group" aria-label="Filtrar leads">
          <label className="leads-campo">
            <span>Segmento</span>
            <input
              value={segmento}
              onChange={(evento) => setSegmento(evento.target.value)}
              placeholder="Ex.: Academias"
              className="leads-entrada"
            />
          </label>
          <label className="leads-campo">
            <span>Cidade</span>
            <input
              value={cidade}
              onChange={(evento) => setCidade(evento.target.value)}
              placeholder="Buscar cidade"
              className="leads-entrada"
            />
          </label>
          <label className="leads-campo">
            <span>UF</span>
            <select value={estado} onChange={(evento) => setEstado(evento.target.value)} className="leads-entrada">
              <option value="">Todas</option>
              {estados.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
            </select>
          </label>
          <label className="leads-campo">
            <span>Temperatura</span>
            <select value={temperatura} onChange={(evento) => setTemperatura(evento.target.value)} className="leads-entrada">
              <option value="">Todas</option>
              <option value="quente">Quente</option>
              <option value="morno">Morno</option>
              <option value="frio">Frio</option>
            </select>
          </label>
          <label className="leads-campo">
            <span>WhatsApp</span>
            <select value={comWhatsapp} onChange={(evento) => setComWhatsapp(evento.target.value)} className="leads-entrada">
              <option value="">Todos</option>
              <option value="sim">Com WhatsApp</option>
              <option value="nao">Sem WhatsApp</option>
            </select>
          </label>
          <label className="leads-campo">
            <span>Site</span>
            <select value={comSite} onChange={(evento) => setComSite(evento.target.value)} className="leads-entrada">
              <option value="">Todos</option>
              <option value="sim">Com site</option>
              <option value="nao">Sem site</option>
            </select>
          </label>
          <Botao variante="discreto" onClick={limparFiltros} disabled={!temFiltros}>
            Limpar filtros
          </Botao>
        </div>

        {exportMutation.isError && <p className="leads-aviso leads-erro" role="alert">Não foi possível exportar os leads. Tente novamente.</p>}
        {saveLeadMutation.isError && <p className="leads-aviso leads-erro" role="alert">Não foi possível salvar a edição. Selecione o campo e saia dele para tentar de novo.</p>}
        {leadRemovido && <p className="leads-aviso leads-sucesso" role="status">{leadRemovido} foi removido da Lista Preferencial.</p>}
        {isError && leads.length > 0 && (
          <div className="leads-aviso leads-feedback" role="alert">
            Não foi possível atualizar a lista.
            <Botao onClick={() => void refetch()}>Tentar novamente</Botao>
          </div>
        )}

        {isLoading ? (
          <div className="leads-estado" role="status">Carregando leads…</div>
        ) : isError && leads.length === 0 ? (
          <div className="leads-estado" role="alert">
            <strong>Não foi possível carregar os leads.</strong>
            <p>Verifique a conexão com o agente local.</p>
            <Botao onClick={() => void refetch()}>Tentar novamente</Botao>
          </div>
        ) : filtered.length === 0 ? (
          <div className="leads-estado">
            {leads.length > 0 ? (
              <>
                <strong>Nenhum lead corresponde aos filtros.</strong>
                <p>Altere ou limpe os filtros para ver outros registros.</p>
              </>
            ) : (
              <>
                <strong>Sua Lista Preferencial está vazia.</strong>
                <p>Importe uma planilha ou salve leads a partir da Prospecção.</p>
              </>
            )}
          </div>
        ) : (
          <div className="leads-rolagem" tabIndex={0} role="region" aria-label="Tabela de leads">
            <table className="leads-tabela" role="table" aria-label="Leads selecionados">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader" className="leads-coluna-empresa">Empresa</th>
                  <th scope="col" role="columnheader" className="leads-coluna-temperatura">Temperatura</th>
                  <th scope="col" role="columnheader" className="leads-coluna-contato">Contato</th>
                  <th scope="col" role="columnheader" className="leads-coluna-notas">Notas</th>
                  <th scope="col" role="columnheader" className="leads-coluna-mensagem">Mensagem personalizada</th>
                  <th scope="col" role="columnheader" className="leads-coluna-acoes">Ações</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {filtered.map((lead) => {
                  const classificacao = temperaturaDoLead(lead.classificacao);
                  const site = urlHttp(lead.site);
                  const urlMaps = urlHttp(lead.url_maps);
                  const urlWhatsApp = lead.is_whatsapp ? urlHttp(lead.whatsapp_link) : undefined;
                  const localidade = [lead.cidade, lead.estado].filter(Boolean).join(", ");
                  return (
                    <tr role="row" key={lead.id}>
                      <th scope="row" role="rowheader" className="leads-empresa">
                        <strong>{lead.nome}</strong>
                        <span>{[lead.categoria, localidade].filter(Boolean).join(" · ")}</span>
                      </th>
                      <td role="cell" className="leads-classificacao">
                        <span className={`leads-temperatura leads-temperatura--${classificacao.classe}`}>
                          {classificacao.rotulo}
                        </span>
                      </td>
                      <td role="cell">
                        <div className="leads-contato">
                          <span className="leads-telefone">{lead.telefone || "Sem telefone"}</span>
                          {site && (
                            <a
                              href={site}
                              target="_blank"
                              rel="noreferrer"
                              className="leads-link leads-link--icone"
                              aria-label={`Abrir site de ${lead.nome}`}
                              title="Abrir site"
                            >
                              <ExternalLink size={15} aria-hidden="true" />
                            </a>
                          )}
                          {urlMaps && (
                            <a
                              href={urlMaps}
                              target="_blank"
                              rel="noreferrer"
                              className="leads-link leads-link--icone"
                              aria-label={`Ver ${lead.nome} no Maps`}
                              title="Ver no Maps"
                            >
                              <MapPin size={16} aria-hidden="true" />
                            </a>
                          )}
                          {!urlWhatsApp && <span className="leads-sem-whatsapp">Sem WhatsApp</span>}
                        </div>
                      </td>
                      <td role="cell" className="leads-edicao">
                        <label>
                          <span className="leads-rotulo-movel" aria-hidden="true">Notas</span>
                          <input
                            className="leads-entrada"
                            aria-label={`Notas de ${lead.nome}`}
                            value={getNotes(lead)}
                            onChange={(evento) => setEditingNotes((rascunhos) => ({
                              ...rascunhos,
                              [lead.id]: evento.target.value,
                            }))}
                            onBlur={() => handleNotesBlur(lead)}
                            placeholder="Adicionar nota"
                          />
                        </label>
                      </td>
                      <td role="cell" className="leads-edicao">
                        <label>
                          <span className="leads-rotulo-movel" aria-hidden="true">Mensagem personalizada</span>
                          <input
                            className="leads-entrada"
                            aria-label={`Mensagem personalizada de ${lead.nome}`}
                            value={getCustomMessage(lead)}
                            onChange={(evento) => setEditingMessages((rascunhos) => ({
                              ...rascunhos,
                              [lead.id]: evento.target.value,
                            }))}
                            onBlur={() => handleMessageBlur(lead)}
                            placeholder="Usa a mensagem base"
                          />
                        </label>
                      </td>
                      <td role="cell" className="leads-registro-acoes">
                        <div className="leads-acoes-registro">
                          <ConverterLead leadId={lead.id} />
                          {urlWhatsApp && (
                            <a
                              href={urlWhatsApp}
                              target="_blank"
                              rel="noreferrer"
                              className="leads-link leads-link--icone leads-whatsapp"
                              aria-label={`Enviar mensagem para ${lead.nome} no WhatsApp`}
                              title="Enviar no WhatsApp"
                            >
                              <Send size={16} aria-hidden="true" />
                            </a>
                          )}
                          <Botao
                            variante="discreto"
                            icone={Trash2}
                            className="leads-remover"
                            aria-label={`Remover ${lead.nome}`}
                            title="Remover lead"
                            onClick={(evento) => {
                              botaoRemover.current = evento.currentTarget;
                              deleteMutation.reset();
                              definirLeadRemovido("");
                              selecionarLeadParaRemover(lead);
                            }}
                          />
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

      {arquivoImportado && (
        <AssistenteImportacao arquivo={arquivoImportado} fechar={() => {
          selecionarArquivoImportado(undefined);
          requestAnimationFrame(() => botaoImportar.current?.focus());
        }} />
      )}
      {leadParaRemover && (
        <ModalComercial
          titulo="Remover lead"
          ocupado={deleteMutation.isPending}
          fechar={fecharConfirmacao}
          filhos={
            <div className="leads-confirmacao">
              <p>Remover <strong>{leadParaRemover.nome}</strong> da Lista Preferencial?</p>
              {deleteMutation.isError && <p className="leads-erro" role="alert">Não foi possível remover este lead. Tente novamente.</p>}
              <div className="leads-acoes">
                <Botao autoFocus disabled={deleteMutation.isPending} onClick={fecharConfirmacao}>Cancelar</Botao>
                <Botao
                  className="leads-confirmar-remocao"
                  icone={Trash2}
                  carregando={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(leadParaRemover.id)}
                >
                  Remover lead
                </Botao>
              </div>
            </div>
          }
        />
      )}
    </div>
  );
}
