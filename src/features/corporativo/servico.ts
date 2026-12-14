import { createClient } from "@supabase/supabase-js";

export const modoCorporativo = import.meta.env.VITE_MODO === "corporativo";
export const cargos = {
  presidente: "Presidente da Adapti", diretorComercial: "Diretor Comercial",
  gerenteComercial: "Gerente Comercial", assessor: "Assessor",
  assessorComercial: "Assessor Comercial", assessorMarketing: "Assessor Marketing",
  gerenteMarketing: "Gerente Marketing", diretorComercialMarketing: "Diretor Comercial/Marketing",
} as const;
export type Cargo = keyof typeof cargos;
export type Preferencias = { tema: "escuro" | "claro"; densidade: "confortavel" | "compacta"; escalaFonte: number };
export type Membro = { id: string; organizationId: string; nome: string; email: string; cargo: Cargo; equipeId: string; ativo: boolean; preferencias: Partial<Preferencias>; temFoto: boolean; acumulaDiretoriaComercial: boolean };
export function podeGerirCompartilhamentos(membro: Membro) {
  return membro.cargo === "presidente" || membro.cargo === "diretorComercial" || membro.cargo === "diretorComercialMarketing";
}
export type Tarefa = { id: string; titulo: string; descricao: string; responsavelId: string; responsavelNome: string; prazoData: string | null; situacao: "pendente" | "concluida" | "cancelada"; versao: number; podeEditar: boolean; podeAtribuir: boolean };
export type Concessao = { id: string; tipoRecurso: "oportunidade" | "projeto" | "tarefa"; recursoId: string; recursoNome?: string | null; membroId: string; permissao: "leitura" | "comentario" | "edicao" };
export const padrao: Preferencias = {tema: "escuro", densidade: "confortavel", escalaFonte: 100};

function enderecoSeguro(valor: unknown) {
  if (typeof valor !== "string" || !valor) return null;
  try {
    const url = new URL(valor);
    if (url.username || url.password || url.search || url.hash) return null;
    return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) ? url.href.replace(/\/$/, "") : null;
  } catch { return null; }
}
const urlSupabase = enderecoSeguro(import.meta.env.VITE_SUPABASE_URL);
const chave = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const endereco = enderecoSeguro(import.meta.env.VITE_API_URL);
export const cliente = modoCorporativo && endereco && urlSupabase && chave
  ? createClient(urlSupabase, chave, {auth:{flowType:"pkce",detectSessionInUrl:false}}) : null;

export async function requisicao(caminho: string, init: RequestInit = {}) {
  const respostaSessao = await cliente?.auth.getSession();
  const token = respostaSessao?.data.session?.access_token;
  if (!endereco || !token) throw new Error("Entre com sua conta corporativa.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const resposta = await fetch(`${endereco}/api/v1/${caminho}`, {...init, headers, cache:"no-store", redirect:"error"});
  if (!resposta.ok) {
    const dados = await resposta.json().catch(() => null);
    throw new Error(typeof dados?.message === "string" ? dados.message : "Não foi possível executar esta ação. Verifique seu acesso e tente novamente.");
  }
  return resposta;
}
export async function consultar<T>(caminho: string): Promise<T> {
  return (await requisicao(caminho)).json();
}
export function enviar(caminho: string, metodo: string, entrada?: unknown) {
  return requisicao(caminho, {method:metodo, headers:{"Content-Type":"application/json"}, body:JSON.stringify(entrada)});
}
export function motivo(falha: unknown) { return falha instanceof Error ? falha.message : "Falha ao concluir a operação."; }
