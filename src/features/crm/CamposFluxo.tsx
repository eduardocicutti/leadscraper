import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { consultar, modoCorporativo, type Membro } from "../corporativo/servico";
import { EscolherEmpresa } from "./MesclarEmpresa";
import { Botao } from "../../components/ui/Botao";
import type { Empresa } from "../../services/crm";

export type EmpresaNegociacao = Pick<Empresa,"id"|"nome"> & {responsavel?:string};
export function EmpresaFluxo({escolher}:{escolher:(empresa:EmpresaNegociacao|null)=>void}) {
  const [local,definirLocal]=useState<Empresa|null>(null);
  const [pesquisa,pesquisar]=useState("");
  const [selecionada,selecionar]=useState<EmpresaNegociacao|null>(null);
  const empresas=useQuery({queryKey:["crm","empresasFluxo",pesquisa],enabled:modoCorporativo && !!pesquisa.trim() && !selecionada,
    queryFn:()=>consultar<{itens:EmpresaNegociacao[]}>("crm/empresas?busca="+encodeURIComponent(pesquisa))});
  if(!modoCorporativo) return <EscolherEmpresa valor={local} selecionar={item=>{definirLocal(item);escolher(item);}}/>;
  if(selecionada) return <div className="acoes">{selecionada.nome}<Botao onClick={()=>{selecionar(null);escolher(null);}}>Alterar empresa</Botao></div>;
  return <div><label className="campo">Buscar empresa<input type="search" value={pesquisa} onChange={e=>pesquisar(e.target.value)}/></label>
  {empresas.isFetching&&<p role="status">Buscando empresas…</p>}{empresas.error&&<p role="alert">{empresas.error.message}</p>}
  {empresas.data?.itens.length===0&&<p>Nenhuma empresa encontrada.</p>}{empresas.data?.itens.map(item=><Botao key={item.id} onClick={()=>{selecionar(item);escolher(item);}}>{item.nome}</Botao>)}</div>;
}
export function ResponsavelFluxo({valor,mudar,projeto=false}:{valor:string;mudar:(id:string)=>void;projeto?:boolean}) {
  const rota = projeto ? "crm/projetos/responsaveis" : "membros";
  const membros=useQuery({queryKey:["membrosDisponiveis",rota],enabled:modoCorporativo,
    queryFn:async()=>projeto ? consultar<Pick<Membro,"id"|"nome">[]>(rota) : (await consultar<Membro[]>(rota)).filter(item=>item.ativo)});
  return <label className="campo">Responsável{modoCorporativo?<select name="responsavel" value={valor} required onChange={e=>mudar(e.target.value)}><option value="">Selecionar membro</option>{membros.data?.map(item=><option value={item.id} key={item.id}>{item.nome}</option>)}</select>:<input name="responsavel" required maxLength={100} value={valor} onChange={e=>mudar(e.target.value)}/>}
  {membros.error&&<span role="alert">{membros.error.message}</span>}</label>;
}
