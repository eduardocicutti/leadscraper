import { consultar, enviar } from "../corporativo/servico";

export type Dispositivo = { id: string; nome: string; online: boolean };
export type Vinculo = { dispositivoId: string; provaNavegador: string };
export const SITUACOES = {
  pendente: "Na fila", executando: "Em execução", cancelando: "Cancelando",
  concluida: "Concluída", falha: "Falhou", cancelada: "Cancelada",
};
export type Busca = {
  id: string; dispositivoId: string; segmento: string; municipio: string; uf: string;
  quantidade: number; processados: number; falhas: number; situacao: keyof typeof SITUACOES;
};
export type Resultado = {
  nome: string; cnpj?: string; telefone?: string; email?: string; site?: string;
  endereco?: string; municipio?: string; uf?: string; segmento?: string;
};
export async function listar<T>(caminho: string) {
  return (await consultar<{ itens: T[] }>("agentes/" + caminho)).itens;
}
export function enviarAoAgente(caminho: string, entrada?: unknown) {
  return enviar("agentes/" + caminho, "POST", entrada);
}
export function lerVinculo(chave: string): Vinculo | null {
  try {
    const valor = JSON.parse(localStorage.getItem(chave) ?? "null");
    return typeof valor?.dispositivoId === "string" && typeof valor?.provaNavegador === "string" ? valor : null;
  } catch { return null; }
}
