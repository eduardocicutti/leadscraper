import { isAxiosError } from "axios";
import { api, type HistoryRecord, type ImportSelectedLeadsResponse, type SelectedLeadFilters } from "../../api";

export const CHAVE_OPERACOES_PLANILHAS = ["operacoes-planilhas"] as const;

export interface OperacaoPlanilha {
  id: number;
  operacao: "importacao" | "exportacao";
  arquivo: string;
  origem: "lista" | "historico" | "prospeccao";
  referencia: string;
  formato: string;
  status: "concluido" | "erro";
  data: string;
  registros: number;
  linhas_lidas: number | null;
  ignorados: number | null;
  mensagem: string;
}

export const ORIGENS_PLANILHAS = {
  lista: "Lista Preferencial",
  historico: "Histórico de prospecção",
  prospeccao: "Prospecção",
};

export const CAMPOS_PLANILHA = {
  nome: "Nome da empresa",
  categoria: "Segmento",
  telefone: "Telefone / WhatsApp",
  site: "Site",
  url_maps: "Google Maps",
  cidade: "Cidade",
  estado: "UF",
  endereco: "Endereço",
  nota: "Nota no Google",
  avaliacoes: "Avaliações",
  porte: "Porte",
  classificacao: "Temperatura",
  score: "Score",
  prospectador: "Responsável",
  notes: "Observações",
};

export type CampoPlanilha = keyof typeof CAMPOS_PLANILHA;
export type Mapeamento = Record<number, CampoPlanilha>;

interface PlanilhaImportavel {
  filename: string;
  content_base64: string;
  prospectador: string;
}

export interface PreviaPlanilha {
  linhasLidas: number;
  contagem: { validos: number; duplicados: number; invalidos: number } | null;
  colunas: { indice: number; titulo: string; campo: CampoPlanilha | "" }[];
  amostra: Record<"nome" | "telefone" | "categoria" | "cidade", string | null>[];
}

export function listarOperacoes() {
  return api.get<OperacaoPlanilha[]>("/planilhas/operacoes").then((r) => r.data);
}

export async function carregarPlanilha(arquivo: File, prospectador: string): Promise<PlanilhaImportavel> {
  if (!/\.(xlsx|xlsm|xltx|xltm|csv|tsv)$/i.test(arquivo.name)) throw new Error("Selecione um arquivo XLSX, CSV ou TSV.");
  if (!arquivo.size) throw new Error("O arquivo está vazio.");
  if (arquivo.size > 8 * 1024 * 1024) throw new Error("Selecione um arquivo de até 8 MB.");
  const content_base64 = await new Promise<string>((resolver, rejeitar) => {
    const leitor = new FileReader();
    leitor.onload = () => resolver(String(leitor.result).split(",")[1]);
    leitor.onerror = () => rejeitar(new Error("Não foi possível abrir o arquivo."));
    leitor.readAsDataURL(arquivo);
  });
  return { filename: arquivo.name, content_base64, prospectador };
}

export function obterPrevia(planilha: PlanilhaImportavel, mapeamento?: Mapeamento) {
  return api.post<PreviaPlanilha>("/planilhas/previa", { ...planilha, mapeamento }).then((r) => r.data);
}

export function importarPlanilha(planilha: PlanilhaImportavel, mapeamento: Mapeamento) {
  return api.post<ImportSelectedLeadsResponse>("/selected-leads/import-spreadsheet", {
    ...planilha,
    mapeamento,
  }).then((r) => r.data);
}

export async function exportarRegistros(filtros: SelectedLeadFilters, prospeccao?: HistoryRecord) {
  const resposta = prospeccao
    ? await api.get<Blob>(`/history/${prospeccao.id}/download`, { responseType: "blob" })
    : await api.post<Blob>("/selected-leads/export", filtros, { responseType: "blob" });
  const arquivo = String(resposta.headers["content-disposition"] || "").match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const url = URL.createObjectURL(resposta.data);
  const link = document.createElement("a");
  link.href = url;
  link.download = arquivo ? decodeURIComponent(arquivo) : "leads.xlsx";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function mensagemFalha(erro: unknown, padrao: string) {
  if (isAxiosError(erro)) {
    const dados = erro.response?.data;
    if (typeof dados?.error === "string") return dados.error;
    if (dados instanceof Blob) {
      try {
        const resposta = JSON.parse(await dados.text());
        if (typeof resposta.error === "string") return resposta.error;
      } catch {
        return padrao;
      }
    }
    return padrao;
  }
  return erro instanceof Error ? erro.message : padrao;
}
