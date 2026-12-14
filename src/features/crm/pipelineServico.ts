import { modoCorporativo, enviar, requisicao } from "../corporativo/servico";
import { api } from "../../api";
import { useAppStore } from "../../store";

export const etapas = {contato:"Contato",diagnostico:"Diagnóstico",proposta:"Proposta",negociacao:"Negociação",ganho:"Ganho",perdido:"Perdido"};
export type Etapa = keyof typeof etapas;
export type Oportunidade = {id:string;version:number;titulo:string;empresaId:string;empresaNome:string;responsavel:string;responsavelId?:string;etapa:Etapa;valorCentavos?:number|null;dataFechamento:string|null;motivoPerda:string|null;createdAt?:string;podeEditar?:boolean;acessoDireto?:boolean};
export type Marco = {id:string;version:number;titulo:string;prazoData:string|null;situacao:string};
export type TipoVinculo = "empresa"|"atividade"|"busca";
export type Projeto = {id:string;version:number;nome:string;empresaId:string;empresaNome:string;tipoProjeto:"prospeccao"|"entrega";escopo:string;responsavel:string;responsavelId?:string;podeAtribuirResponsavel?:boolean;prazoData:string|null;situacao:string;vinculos?:{tipo:TipoVinculo;registroId:string;nome:string}[];marcos:Marco[];createdAt?:string;podeEditar?:boolean;oportunidadeId?:string|null};
type Pagina<T> = {itens:T[];total:number;pagina:number};
export function rotuloEtapa(valor:string):valor is Etapa {return Object.prototype.hasOwnProperty.call(etapas,valor);}
function registro(valor:unknown):valor is Record<string,unknown> {return typeof valor==="object"&&valor!==null;}
function textoOpcional(valor:unknown) {return valor===null || typeof valor==="string";}
function ehItem(valor:unknown):valor is Record<string,unknown> {
  return registro(valor)&&typeof valor.id==="string"&&typeof valor.version==="number" &&
    (valor.createdAt===undefined||typeof valor.createdAt==="string") &&
    (valor.podeEditar===undefined||typeof valor.podeEditar==="boolean");
}
export function ehOportunidade(valor:unknown):valor is Oportunidade {
  if (registro(valor) && valor.responsavelId !== undefined && typeof valor.responsavelId !== "string") return false;
  return ehItem(valor)&&typeof valor.titulo==="string"&&typeof valor.empresaId==="string"&&typeof valor.empresaNome==="string"&&typeof valor.responsavel==="string"&&typeof valor.etapa==="string"&&rotuloEtapa(valor.etapa)&&(valor.valorCentavos==null||Number.isSafeInteger(valor.valorCentavos))&&textoOpcional(valor.dataFechamento)&&textoOpcional(valor.motivoPerda)&&(valor.acessoDireto===undefined||typeof valor.acessoDireto==="boolean");
}
function ehMarco(valor:unknown):valor is Marco {
  return ehItem(valor)&&typeof valor.titulo==="string"&&textoOpcional(valor.prazoData)&&typeof valor.situacao==="string";
}
export function ehProjeto(valor:unknown):valor is Projeto {
  if (registro(valor) && valor.oportunidadeId !== undefined && !textoOpcional(valor.oportunidadeId)) return false;
  return ehItem(valor)&&typeof valor.nome==="string"&&typeof valor.empresaId==="string"&&typeof valor.empresaNome==="string"&&typeof valor.responsavel==="string"&&typeof valor.escopo==="string"&&textoOpcional(valor.prazoData)&&typeof valor.situacao==="string"&&(valor.tipoProjeto==="entrega"||valor.tipoProjeto==="prospeccao")&&(valor.vinculos===undefined||(Array.isArray(valor.vinculos)&&valor.vinculos.every(v=>registro(v)&&["empresa","atividade","busca"].some(tipo=>tipo===v.tipo)&&typeof v.registroId==="string"&&typeof v.nome==="string")))&&Array.isArray(valor.marcos)&&valor.marcos.every(ehMarco);
}
function cabecalhos() {return {"X-Operador-Local":useAppStore.getState().prospectador.trim()||"Operador local"};}
export async function listar<T>(recurso:string, pagina:number, validar:(valor:unknown)=>valor is T, filtros:Record<string,string>={}, { tamanho = 25, signal }: { tamanho?: number; signal?: AbortSignal } = {}):Promise<Pagina<T>> {
  const params = {pagina,tamanho,tamanhoPagina:tamanho,...filtros};
  const parametros = new URLSearchParams(Object.entries(params).map(([chave, valor]) => [chave, String(valor)]));
  const data:unknown=modoCorporativo ? await (await requisicao("crm/"+recurso+"?"+parametros, {signal})).json() : (await api.get<unknown>(`/api/v1/crm/${recurso}`,{headers:cabecalhos(),params,signal})).data;
  if(!registro(data)||!Array.isArray(data.itens)||!data.itens.every(validar)||typeof data.total!=="number"||typeof data.pagina!=="number") throw new Error("Resposta comercial inválida. Atualize o agente local.");
  return {itens:data.itens,pagina:data.pagina,total:data.total};
}
export async function listarCarteira<T extends {id:string}>(recurso:string, validar:(valor:unknown)=>valor is T, signal?:AbortSignal):Promise<T[]> {
  const tamanho = 100;
  const itens = new Map<string, T>();
  for (let pagina = 1; ; pagina++) {
    signal?.throwIfAborted();
    const resposta = await listar(recurso, pagina, validar, {}, {tamanho, signal});
    for (const item of resposta.itens) {
      if (!itens.has(item.id)) itens.set(item.id, item);
    }
    if (pagina * tamanho >= resposta.total || resposta.itens.length === 0) return [...itens.values()];
  }
}
export async function gravar(caminho:string,entrada:unknown,metodo:"POST"|"PATCH"="POST") {
  if(modoCorporativo) return (await enviar("crm/"+caminho,metodo,entrada)).json() as Promise<unknown>;
  return (await api.request<unknown>({url:`/api/v1/crm/${caminho}`,method:metodo,headers:cabecalhos(),data:entrada})).data;
}
