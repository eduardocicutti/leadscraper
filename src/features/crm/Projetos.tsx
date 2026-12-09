import { VinculosProjeto } from "./VinculosProjeto";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Botao } from "../../components/ui/Botao";
import { mensagemErroCrm } from "../../services/crm";
import { EmpresaFluxo, ResponsavelFluxo, type EmpresaNegociacao } from "./CamposFluxo";
import { Paginacao } from "./Pipeline";
import { listar, gravar, ehProjeto, type Projeto, type Oportunidade } from "./pipelineServico";
import { formatarDataCivil } from "./formatarDatasCrm";

export function CriarProjeto({oportunidade,concluir,aoCriar}:{oportunidade?:Oportunidade;concluir:()=>void;aoCriar?:(pasta:import("../documentos/servico").Pasta)=>void}) {
  const [empresa,selecionar]=useState<EmpresaNegociacao|null>(null);
  const [responsavel, definirResponsavel]=useState(oportunidade?.responsavel??"");
  const cache=useQueryClient();
  const salvar=useMutation({mutationFn:(campos:FormData)=>gravar("projetos",{
    empresaId:oportunidade?.empresaId??empresa?.id,oportunidadeId:oportunidade?.id,tipoProjeto:oportunidade?"entrega":"prospeccao",
    nome:campos.get("nome"),escopo:campos.get("escopo"),responsavel:campos.get("responsavel"),prazoData:campos.get("prazo")||null,
  }),onSuccess:async(resultado)=>{await cache.invalidateQueries({queryKey:["crm"]});await cache.invalidateQueries({queryKey:["documentos","pastas"]});if(aoCriar && ehProjeto(resultado))aoCriar({id:resultado.id,nome:resultado.nome,empresaNome:resultado.empresaNome,servicoPrestado:null,ano:null,tituloPasta:null});concluir();}});
  return <form className="painel crm-formulario" onSubmit={e=>{e.preventDefault();salvar.mutate(new FormData(e.currentTarget));}}>
    <h2>{oportunidade?"Projeto de entrega":"Projeto de prospecção"}</h2>{oportunidade?<p>{oportunidade.empresaNome} · {oportunidade.titulo}</p>:<EmpresaFluxo escolher={item=>{selecionar(item);if(item?.responsavel)definirResponsavel(item.responsavel);}}/>}
    <div className="crm-campos"><label className="campo">Nome do projeto<input name="nome" required maxLength={150}/></label><ResponsavelFluxo valor={responsavel} mudar={definirResponsavel}/><label className="campo">Prazo<input name="prazo" type="date"/></label></div>
    <label className="campo">Escopo<textarea name="escopo" required maxLength={2000}/></label>
    {salvar.error&&<p role="alert">{mensagemErroCrm(salvar.error)}</p>}<div className="acoes"><Botao type="submit" variante="primario" disabled={!empresa&&!oportunidade} carregando={salvar.isPending}>Salvar projeto</Botao><Botao onClick={concluir}>Cancelar</Botao></div>
  </form>;
}
function CartaoProjeto({projeto}:{projeto:Projeto}){
  const cache=useQueryClient(),[aberto,abrir]=useState(false);
  const salvar=useMutation({mutationFn:(campos:FormData)=>gravar(`projetos/${projeto.id}/marcos`,{titulo:campos.get("titulo"),prazoData:campos.get("prazo")||null}),onSuccess:async()=>{await cache.invalidateQueries({queryKey:["crm","projetos"]});abrir(false);}});
  const mudar=useMutation({mutationFn:({id,version,situacao}:{id:string;version:number;situacao:string})=>gravar(`projetos/${projeto.id}/marcos/${id}`,{version,situacao},"PATCH"),onSuccess:()=>cache.invalidateQueries({queryKey:["crm","projetos"]})});
  return <article className="painel crm-formulario"><span className="selo">{projeto.tipoProjeto==="entrega"?"Entrega":"Prospecção"}</span><h2>{projeto.nome}</h2><p>{projeto.empresaNome} · {projeto.responsavel}</p><p>{projeto.escopo}</p><p>{projeto.situacao}{projeto.prazoData&&" · "+formatarDataCivil(projeto.prazoData)}</p>
  {projeto.tipoProjeto==="prospeccao" && <VinculosProjeto projeto={projeto}/>}
  <h3>Marcos</h3>{projeto.marcos.length?<ul className="crm-registros">{projeto.marcos.map(m=><li key={m.id}><strong>{m.titulo}</strong><span>{m.situacao==="concluido"?"Concluído":"Pendente"}{m.prazoData&&" · "+formatarDataCivil(m.prazoData)}</span><Botao disabled={mudar.isPending} onClick={()=>mudar.mutate({id:m.id,version:m.version,situacao:m.situacao==="concluido"?"pendente":"concluido"})}>{m.situacao==="concluido"?"Reabrir marco":"Concluir marco"}</Botao></li>)}</ul>:<p>Nenhum marco cadastrado.</p>}
  {mudar.error&&<p role="alert">{mensagemErroCrm(mudar.error)}</p>}
  {aberto?<form onSubmit={e=>{e.preventDefault();salvar.mutate(new FormData(e.currentTarget));}}><label className="campo">Título do marco<input name="titulo" required maxLength={150}/></label><label className="campo">Prazo do marco<input type="date" name="prazo"/></label>{salvar.error&&<p role="alert">{mensagemErroCrm(salvar.error)}</p>}<div className="acoes"><Botao type="submit" carregando={salvar.isPending}>Salvar marco</Botao><Botao onClick={()=>abrir(false)}>Cancelar</Botao></div></form>:<Botao onClick={()=>abrir(true)}>Adicionar marco</Botao>}</article>;
}
export function Projetos(){
  const [novo,criar]=useState(false),[tipo,filtrar]=useState(""),[pagina,mudar]=useState(1);
  const lista=useQuery({queryKey:["crm","projetos",tipo,pagina],queryFn:()=>listar("projetos",pagina,ehProjeto,tipo?{tipoProjeto:tipo}:{})});
  return <div className="crm-pagina"><div className="acoes"><Botao variante="primario" onClick={()=>criar(true)}>Novo projeto de prospecção</Botao><label className="campo">Tipo de projeto<select value={tipo} onChange={e=>{filtrar(e.target.value);mudar(1);}}><option value="">Todos</option><option value="entrega">Entrega</option><option value="prospeccao">Prospecção</option></select></label></div>
  {novo&&<CriarProjeto concluir={()=>criar(false)}/>} {lista.isPending?<p role="status">Carregando projetos…</p>:lista.error?<p role="alert">{mensagemErroCrm(lista.error)} <Botao onClick={()=>void lista.refetch()}>Tentar novamente</Botao></p>:<>
  {!lista.data?.itens.length&&<p>Nenhum projeto encontrado.</p>}{lista.data?.itens.map(projeto=><CartaoProjeto key={projeto.id} projeto={projeto}/>)}<Paginacao pagina={pagina} total={lista.data?.total??0} mudar={mudar}/></>}</div>;
}
