import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Botao } from "../../components/ui/Botao";
import { mensagemErroCrm, type Empresa } from "../../services/crm";
import { EmpresaFluxo, ResponsavelFluxo, type EmpresaNegociacao } from "./CamposFluxo";
import { etapas, ehOportunidade, gravar, listar, rotuloEtapa, type Etapa, type Oportunidade } from "./pipelineServico";
import { CriarProjeto } from "./Projetos";
import { formatarDataCivil } from "./formatarDatasCrm";

export function Paginacao({pagina,total,mudar}:{pagina:number;total:number;mudar:(pagina:number)=>void}) {
  if(total<=25&&pagina===1) return null;
  return <nav className="acoes" aria-label="Paginação"><Botao disabled={pagina<=1} onClick={()=>mudar(pagina-1)}>Anterior</Botao><span>Página {pagina}</span><Botao disabled={pagina*25>=total} onClick={()=>mudar(pagina+1)}>Próxima</Botao></nav>;
}
export function CriarOportunidade({empresaInicial,versaoLead,concluir}:{empresaInicial?:Empresa;versaoLead?:number;concluir:()=>void}) {
  const [empresa,selecionar]=useState<EmpresaNegociacao|null>(empresaInicial??null);
  const [titulo,definirTitulo]=useState("");
  const [responsavel,definirResponsavel]=useState(empresaInicial?.responsavel??"");
  const cache=useQueryClient();
  const salvar=useMutation({mutationFn:()=>gravar("oportunidades",{empresaId:empresa?.id,titulo,responsavel,versaoLead}),onSuccess:async()=>{
    await cache.invalidateQueries({queryKey:["crm"]}); concluir();
  }});
  return <form className="painel crm-formulario" onSubmit={e=>{e.preventDefault();if(empresa)salvar.mutate();}}><h2>{versaoLead?"Converter lead em oportunidade":"Nova oportunidade"}</h2>
    {empresaInicial?<p>{empresaInicial.nome}</p>:<EmpresaFluxo escolher={item=>{selecionar(item);if(item?.responsavel)definirResponsavel(item.responsavel);}}/>}
    <label className="campo">Negociação<input required maxLength={150} value={titulo} onChange={e=>definirTitulo(e.target.value)}/></label>
    <ResponsavelFluxo valor={responsavel} mudar={definirResponsavel}/>
    {salvar.error&&<p role="alert">{mensagemErroCrm(salvar.error)}</p>}
    <div className="acoes"><Botao type="submit" variante="primario" carregando={salvar.isPending} disabled={!empresa}>Criar oportunidade</Botao><Botao onClick={concluir}>Fechar</Botao></div>
  </form>;
}
function Cartao({item}:{item:Oportunidade}) {
  const cache=useQueryClient();
  const [acao,definirAcao]=useState<""|"etapa"|"entrega">("");
  const [etapa,definirEtapa]=useState<Etapa>(item.etapa);
  const [valor,definirValor]=useState(item.valorCentavos==null?"":String(item.valorCentavos/100));
  const [data,definirData]=useState(item.dataFechamento??""); const [motivo,definirMotivo]=useState(item.motivoPerda??"");
  const encerrada=etapa==="ganho"||etapa==="perdido";
  const salvar=useMutation({mutationFn:()=>gravar(`oportunidades/${item.id}`,{version:item.version,etapa,valorCentavos:valor===""?null:Math.round(Number(valor)*100),dataFechamento:encerrada?data:null,motivoPerda:etapa==="perdido"?motivo:""},"PATCH"),onSuccess:async()=>{await cache.invalidateQueries({queryKey:["crm"]});definirAcao("");}});
  function enviar(e:FormEvent){e.preventDefault();salvar.mutate();}
  return <article className="painel crm-formulario"><h3>{item.titulo}</h3><p>{item.empresaNome} · {item.responsavel}</p><p>{etapas[item.etapa]}{item.valorCentavos!=null&&" · "+(item.valorCentavos/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</p>
    {item.dataFechamento&&<p>Fechamento em {formatarDataCivil(item.dataFechamento)} {item.motivoPerda}</p>}
    {acao==="etapa"?<form onSubmit={enviar}><label className="campo">Etapa<select value={etapa} onChange={e=>{if(rotuloEtapa(e.target.value))definirEtapa(e.target.value);}}>{Object.entries(etapas).map(([id,nome])=><option key={id} value={id}>{nome}</option>)}</select></label>
    <label className="campo">Valor em reais<input type="number" min="0" step=".01" value={valor} onChange={e=>definirValor(e.target.value)}/></label>
    {encerrada&&<label className="campo">Data de fechamento<input required type="date" value={data} onChange={e=>definirData(e.target.value)}/></label>}
    {etapa==="perdido"&&<label className="campo">Motivo da perda<input required value={motivo} onChange={e=>definirMotivo(e.target.value)}/></label>}
    {salvar.error&&<p role="alert">{mensagemErroCrm(salvar.error)}</p>}
    <div className="acoes"><Botao type="submit" carregando={salvar.isPending}>Salvar etapa</Botao><Botao onClick={()=>definirAcao("")}>Cancelar</Botao></div></form>:acao==="entrega"?<CriarProjeto oportunidade={item} concluir={()=>definirAcao("")}/>:<div className="acoes"><Botao onClick={()=>definirAcao("etapa")}>Editar negociação</Botao>{item.etapa==="ganho"&&<Botao onClick={()=>definirAcao("entrega")}>Criar projeto de entrega</Botao>}</div>}
  </article>;
}
function Grupo({etapa}:{etapa?:string}) {
  const [pagina,mudar]=useState(1);
  const lista=useQuery({queryKey:["crm","pipeline",etapa??"todos",pagina],queryFn:()=>listar("oportunidades",pagina,ehOportunidade,etapa?{etapa}:{})});
  return <section className="grupo-negociacoes">{etapa&&rotuloEtapa(etapa)&&<h2>{etapas[etapa]} {lista.data&&<span className="selo">{lista.data.total}</span>}</h2>}
  {lista.isPending?<p role="status">Carregando oportunidades…</p>:lista.error?<p role="alert">{mensagemErroCrm(lista.error)} <Botao onClick={()=>void lista.refetch()}>Tentar novamente</Botao></p>:<>
  {!lista.data?.itens.length&&<p>Nenhuma oportunidade.</p>}{lista.data?.itens.map(item=><Cartao key={item.id+item.version} item={item}/>)}
  <Paginacao pagina={pagina} total={lista.data?.total??0} mudar={mudar}/></>}</section>;
}
export function Pipeline(){
  const [quadro,alternar]=useState(true),[novo,criar]=useState(false);
  return <div className="crm-pagina"><div className="acoes"><Botao variante="primario" onClick={()=>criar(true)}>Nova oportunidade</Botao><Botao aria-pressed={quadro} onClick={()=>alternar(true)}>Quadro</Botao><Botao aria-pressed={!quadro} onClick={()=>alternar(false)}>Lista</Botao></div>
  {novo&&<CriarOportunidade concluir={()=>criar(false)}/>}
  {quadro?<div className="pipeline-comercial">{Object.keys(etapas).map(etapa=><Grupo key={etapa} etapa={etapa}/>)}</div>:<Grupo/>}</div>;
}
