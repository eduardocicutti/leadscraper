import { modoCorporativo, consultar, enviar } from "../corporativo/servico";
import { api } from "../../api";
import { useAppStore } from "../../store";

export const etapas = {contato:"Contato",diagnostico:"Diagnóstico",proposta:"Proposta",negociacao:"Negociação",ganho:"Ganho",perdido:"Perdido"};
export type Etapa = keyof typeof etapas;
export type Oportunidade = {id:string;version:number;titulo:string;empresaId:string;empresaNome:string;responsavel:string;etapa:Etapa;valorCentavos?:number|null;dataFechamento:string|null;motivoPerda:string|null};
export type Marco = {id:string;version:number;titulo:string;prazoData:string|null;situacao:string};
export type TipoVinculo = "empresa"|"atividade"|"busca";
export type Projeto = {id:string;version:number;nome:string;empresaId:string;empresaNome:string;tipoProjeto:"prospeccao"|"entrega";escopo:string;responsavel:string;prazoData:string|null;situacao:string;vinculos?:{tipo:TipoVinculo;registroId:string;nome:string}[];marcos:Marco[]};
type Pagina<T> = {itens:T[];total:number;pagina:number};
export function rotuloEtapa(valor:string):valor is Etapa {return Object.prototype.hasOwnProperty.call(etapas,valor);}
function registro(valor:unknown):valor is Record<string,unknown> {return typeof valor==="object"&&valor!==null;}
function textoOpcional(valor:unknown) {return valor===null || typeof valor==="string";}
function ehItem(valor:unknown):valor is Record<string,unknown> {
  return registro(valor)&&typeof valor.id==="string"&&typeof valor.version==="number";
}
export function ehOportunidade(valor:unknown):valor is Oportunidade {
  return ehItem(valor)&&typeof valor.titulo==="string"&&typeof valor.empresaId==="string"&&typeof valor.empresaNome==="string"&&typeof valor.responsavel==="string"&&typeof valor.etapa==="string"&&rotuloEtapa(valor.etapa)&&(valor.valorCentavos==null||Number.isSafeInteger(valor.valorCentavos))&&textoOpcional(valor.dataFechamento)&&textoOpcional(valor.motivoPerda);
}
function ehMarco(valor:unknown):valor is Marco {
  return ehItem(valor)&&typeof valor.titulo==="string"&&textoOpcional(valor.prazoData)&&typeof valor.situacao==="string";
}
export function ehProjeto(valor:unknown):valor is Projeto {
  return ehItem(valor)&&typeof valor.nome==="string"&&typeof valor.empresaId==="string"&&typeof valor.empresaNome==="string"&&typeof valor.responsavel==="string"&&typeof valor.escopo==="string"&&textoOpcional(valor.prazoData)&&typeof valor.situacao==="string"&&(valor.tipoProjeto==="entrega"||valor.tipoProjeto==="prospeccao")&&(valor.vinculos===undefined||(Array.isArray(valor.vinculos)&&valor.vinculos.every(v=>registro(v)&&["empresa","atividade","busca"].some(tipo=>tipo===v.tipo)&&typeof v.registroId==="string"&&typeof v.nome==="string")))&&Array.isArray(valor.marcos)&&valor.marcos.every(ehMarco);
}
function cabecalhos() {return {"X-Operador-Local":useAppStore.getState().prospectador.trim()||"Operador local"};}
export async function listar<T>(recurso:string, pagina:number, validar:(valor:unknown)=>valor is T, filtros:Record<string,string>={}):Promise<Pagina<T>> {
  const parametros=new URLSearchParams({pagina:String(pagina),tamanho:"25",tamanhoPagina:"25",...filtros});
  const data:unknown=modoCorporativo ? await consultar("crm/"+recurso+"?"+parametros) : (await api.get<unknown>(`/api/v1/crm/${recurso}`,{headers:cabecalhos(),params:{pagina,tamanhoPagina:25,tamanho:25,...filtros}})).data;
  if(!registro(data)||!Array.isArray(data.itens)||!data.itens.every(validar)||typeof data.total!=="number"||typeof data.pagina!=="number") throw new Error("Resposta comercial inválida. Atualize o agente local.");
  return {itens:data.itens,pagina:data.pagina,total:data.total};
}
export async function gravar(caminho:string,entrada:unknown,metodo:"POST"|"PATCH"="POST") {
  if(modoCorporativo) return (await enviar("crm/"+caminho,metodo,entrada)).json() as Promise<unknown>;
  return (await api.request<unknown>({url:`/api/v1/crm/${caminho}`,method:metodo,headers:cabecalhos(),data:entrada})).data;
}
