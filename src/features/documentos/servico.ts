import axios from "axios";
import { API_URL } from "../../config/produto";
import { useAppStore } from "../../store";
import { modoCorporativo, requisicao } from "../corporativo/servico";

export type Pasta = { id:string; nome:string; empresaNome:string; servicoPrestado:string|null; ano:number|null; tituloPasta:string|null; podeEditar?:boolean };
export type Pessoa = {id:string;nome:string};
export type Arquivo = {id:string;nomeOriginal:string;nomeExibido?:string;revisaoMetadados?:number;descricao:string;tipoDocumento:string;participantes:Pessoa[];versao:number;criadoEm:string};
export type Pagina<T> = {itens:T[];pagina:number;total:number};
export type Copia = {id:string;titulo:string;url:string;estado:string;destinatarios:{membroId:string;permissao:string;estado:string}[]};

export async function acesso(caminho:string, entrada?:unknown, metodo=entrada===undefined?"GET":"POST"):Promise<Response> {
  const opcoes:RequestInit=entrada===undefined?{method:metodo}:{method:metodo,headers:{"Content-Type":"application/json"},body:JSON.stringify(entrada)};
  if(modoCorporativo) return requisicao(caminho,opcoes);
  const headers=new Headers(opcoes.headers);
  headers.set("X-Operador-Local",useAppStore.getState().prospectador.trim()||"Operador local");
  const resposta=await fetch(API_URL+"/api/v1/"+caminho,{...opcoes,headers,cache:"no-store"});
  if(!resposta.ok) {
    const falha=await resposta.json().catch(()=>null);
    throw new Error(falha?.message || (typeof falha?.detail==="string"?falha.detail:"Não foi possível concluir a operação."));
  }
  return resposta;
}
export async function obter<T>(caminho:string):Promise<T>{ return (await acesso(caminho)).json(); }
export function mensagem(erro:unknown) {return axios.isAxiosError(erro)?erro.response?.data?.message||erro.message:erro instanceof Error?erro.message:"Falha na operação.";}
export function lerArquivo(arquivo:File):Promise<string>{
  return new Promise((resolve,reject)=>{const leitor=new FileReader();leitor.onload=()=>resolve(String(leitor.result).split(",")[1]);leitor.onerror=()=>reject(new Error("Não foi possível ler o arquivo."));leitor.readAsDataURL(arquivo);});
}
export function linkGoogle(url:string){
  try{const link=new URL(url);return link.origin==="https://docs.google.com"&&!link.username&&!link.password?link.href:undefined;}catch{return undefined;}
}
