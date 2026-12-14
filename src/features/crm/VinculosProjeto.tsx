import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type HistoryRecord } from "../../api";
import { Botao } from "../../components/ui/Botao";
import { consultarCrm, ehAtividade, ehEmpresa, validarPaginaCrm } from "../../services/crm";
import { consultar, modoCorporativo } from "../corporativo/servico";
import { gravar, type Projeto, type TipoVinculo } from "./pipelineServico";

const rotulos = {empresa:"Empresa", atividade:"Tarefa", busca:"Busca"};
type Opcao = {id:string; nome:string};

async function opcoes(tipo:TipoVinculo,pagina:number): Promise<{itens:Opcao[];total:number}> {
  if(tipo==="busca") {
    if (modoCorporativo) {
      const buscas = await consultar<{total:number; itens:{id:string; segmento:string; municipio:string; uf:string}[]}>("agentes/buscas?pagina="+pagina+"&tamanho=25");
      return {total:buscas.total, itens:buscas.itens.map(b=>({id:b.id,nome:[b.segmento,b.municipio,b.uf].join(" · ")}))};
    }
    const historico=(await api.get<HistoryRecord[]>("/history")).data;
    return {total:historico.length,itens:historico.slice((pagina-1)*25,pagina*25).map(b=>({id:String(b.id),nome:b.keyword+" · "+b.city+" · "+b.created_at.slice(0,10)}))};
  }
  if(tipo==="empresa"){
    if(modoCorporativo) return consultar<{total:number;itens:Opcao[]}>("crm/empresas?pagina="+pagina);
    const resultado=await consultarCrm("empresas",validarPaginaCrm(ehEmpresa),{pagina,tamanho:25});
    return {total:resultado.total,itens:resultado.itens.map(e=>({id:e.id,nome:e.nome}))};
  }
  const resultado=modoCorporativo
    ? await consultar<{total:number;itens:{id:string;titulo:string}[]}>("tarefas?pagina="+pagina)
    : await consultarCrm("atividades",validarPaginaCrm(ehAtividade),{tipo:"tarefa",pagina,tamanho:25});
  return {total:resultado.total,itens:resultado.itens.map(t=>({id:t.id,nome:t.titulo}))};
}

export function VinculosProjeto({projeto}:{projeto:Projeto}) {
  const cache=useQueryClient();
  const [aberto,abrir]=useState(false);
  const [tipo,trocarTipo]=useState<TipoVinculo>("empresa");
  const [pagina,paginar]=useState(1);
  const [registroId,selecionar]=useState("");
  const registros=useQuery({queryKey:["crm","opcoesVinculo",tipo,pagina],queryFn:()=>opcoes(tipo,pagina),enabled:aberto});
  const vincular=useMutation({mutationFn:()=>gravar("projetos/"+projeto.id+"/vinculos",{tipo,registroId}),onSuccess:async()=>{
    await cache.invalidateQueries({queryKey:["crm","projetos"]}); selecionar(""); abrir(false);
  }});
  return <section><h3>Registros vinculados</h3>
    {projeto.vinculos?.length?<ul>{projeto.vinculos.map(v=><li key={v.tipo+v.registroId}>{rotulos[v.tipo]} · {v.nome}</li>)}</ul>:<p>Nenhum registro vinculado.</p>}
    {projeto.podeEditar!==false && (aberto?<form onSubmit={e=>{e.preventDefault();vincular.mutate();}}>
      <label className="campo">Tipo de registro<select value={tipo} onChange={e=>{const valor=e.target.value;if(valor==="empresa"||valor==="atividade"||valor==="busca"){trocarTipo(valor);selecionar("");paginar(1);}}}><option value="empresa">Empresa</option><option value="atividade">Tarefa</option><option value="busca">Busca</option></select></label>
      <label className="campo">Registro<select required value={registroId} onChange={e=>selecionar(e.target.value)}><option value="">Selecione</option>{registros.data?.itens.map(r=><option key={r.id} value={r.id} disabled={projeto.vinculos?.some(v=>v.tipo===tipo&&v.registroId===r.id)}>{r.nome}</option>)}</select></label>
      {registros.isFetching&&<p role="status">Consultando registros…</p>}
      {registros.data && registros.data.total>25&&<div className="acoes"><Botao disabled={pagina===1} onClick={()=>{paginar(pagina-1);selecionar("");}}>Anterior</Botao><Botao disabled={pagina*25>=registros.data.total} onClick={()=>{paginar(pagina+1);selecionar("");}}>Próxima</Botao></div>}
      {(registros.error||vincular.error)&&<p role="alert">{(registros.error||vincular.error)?.message}</p>}
      <div className="acoes"><Botao type="submit" disabled={!registroId} carregando={vincular.isPending}>Confirmar vínculo</Botao><Botao disabled={vincular.isPending} onClick={()=>abrir(false)}>Cancelar</Botao></div>
    </form>:<Botao onClick={()=>{selecionar("");vincular.reset();abrir(true);}}>Vincular registro</Botao>)}</section>;
}
