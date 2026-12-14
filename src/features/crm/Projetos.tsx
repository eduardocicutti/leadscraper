import { VinculosProjeto } from "./VinculosProjeto";
import { CalendarDays, Folder, Plus } from "lucide-react";
import { IndicadoresComerciais, ModalComercial, ModosComerciais } from "../../components/ui/Comercial";
import { modoCorporativo } from "../corporativo/servico";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Botao } from "../../components/ui/Botao";
import { mensagemErroCrm } from "../../services/crm";
import { EmpresaFluxo, ResponsavelFluxo, type EmpresaNegociacao } from "./CamposFluxo";
import { listarCarteira, gravar, ehProjeto, ehOportunidade, type Projeto, type Oportunidade } from "./pipelineServico";
import "./projetos.css";
import { formatarDataCivil, formatarInstanteCrm } from "./formatarDatasCrm";

export function CriarProjeto({oportunidade,concluir,aoCriar,emModal=false}:{oportunidade?:Oportunidade;concluir:()=>void;aoCriar?:(pasta:import("../documentos/servico").Pasta)=>void;emModal?:boolean}) {
  const [empresa,selecionar]=useState<EmpresaNegociacao|null>(null);
  const [responsavel, definirResponsavel]=useState((modoCorporativo ? oportunidade?.responsavelId : oportunidade?.responsavel) ?? "");
  const cache=useQueryClient();
  const salvar=useMutation({mutationFn:(campos:FormData)=>gravar("projetos",{
    empresaId:oportunidade?.empresaId??empresa?.id,oportunidadeId:oportunidade?.id,tipoProjeto:oportunidade?"entrega":"prospeccao",
    nome:campos.get("nome"),escopo:campos.get("escopo"),responsavel:campos.get("responsavel"),prazoData:campos.get("prazo")||null,
  }),onSuccess:async(resultado)=>{await cache.invalidateQueries({queryKey:["crm"]});await cache.invalidateQueries({queryKey:["documentos","pastas"]});if(aoCriar && ehProjeto(resultado))aoCriar({id:resultado.id,nome:resultado.nome,empresaNome:resultado.empresaNome,servicoPrestado:null,ano:null,tituloPasta:null});concluir();}});
  return <form className={emModal?"crm-formulario":"painel crm-formulario"} onSubmit={e=>{e.preventDefault();if (!salvar.isPending) salvar.mutate(new FormData(e.currentTarget));}}>
    {!emModal && <h2>{oportunidade?"Projeto de entrega":"Projeto de prospecção"}</h2>}{oportunidade?<p>{oportunidade.empresaNome} · {oportunidade.titulo}</p>:<EmpresaFluxo escolher={item=>{selecionar(item);if(item?.responsavel)definirResponsavel(item.responsavel);}}/>}
    <div className="crm-campos"><label className="campo">Nome do projeto<input name="nome" required maxLength={150}/></label><ResponsavelFluxo projeto valor={responsavel} mudar={definirResponsavel}/><label className="campo">Prazo<input name="prazo" type="date"/></label></div>
    <label className="campo">Escopo<textarea name="escopo" required maxLength={2000}/></label>
    {salvar.error&&<p role="alert">{mensagemErroCrm(salvar.error)}</p>}<div className="acoes"><Botao type="submit" variante="primario" disabled={!empresa&&!oportunidade} carregando={salvar.isPending}>Salvar projeto</Botao><Botao onClick={concluir}>Cancelar</Botao></div>
  </form>;
}
function DetalhesProjeto({projeto}:{projeto:Projeto}){
  const cache=useQueryClient(),[aberto,abrir]=useState(false);
  const salvar=useMutation({mutationFn:(campos:FormData)=>gravar(`projetos/${projeto.id}/marcos`,{titulo:campos.get("titulo"),prazoData:campos.get("prazo")||null}),onSuccess:async()=>{await cache.invalidateQueries({queryKey:["crm","projetos"]});abrir(false);}});
  const mudar=useMutation({mutationFn:({id,version,situacao}:{id:string;version:number;situacao:string})=>gravar(`projetos/${projeto.id}/marcos/${id}`,{version,situacao},"PATCH"),onSuccess:()=>cache.invalidateQueries({queryKey:["crm","projetos"]})});
  return <article className="crm-formulario"><span className="selo">{projeto.tipoProjeto==="entrega"?"Entrega":"Prospecção"}</span><p>{projeto.empresaNome} · {projeto.responsavel}</p><p>{projeto.escopo}</p><p>{rotulosSituacao[projeto.situacao] ?? projeto.situacao}{projeto.prazoData&&" · "+formatarDataCivil(projeto.prazoData)}</p>
  {projeto.tipoProjeto==="prospeccao" && <VinculosProjeto projeto={projeto}/>}
  <h3>Marcos</h3>{projeto.marcos.length?<ul className="crm-registros">{projeto.marcos.map(m=><li key={m.id}><strong>{m.titulo}</strong><span>{m.situacao==="concluido"?"Concluído":"Pendente"}{m.prazoData&&" · "+formatarDataCivil(m.prazoData)}</span><Botao disabled={projeto.podeEditar===false || mudar.isPending} onClick={()=>mudar.mutate({id:m.id,version:m.version,situacao:m.situacao==="concluido"?"pendente":"concluido"})}>{m.situacao==="concluido"?"Reabrir marco":"Concluir marco"}</Botao></li>)}</ul>:<p>Nenhum marco cadastrado.</p>}
  {mudar.error&&<p role="alert">{mensagemErroCrm(mudar.error)}</p>}
  {aberto?<form onSubmit={e=>{e.preventDefault();salvar.mutate(new FormData(e.currentTarget));}}><label className="campo">Título do marco<input name="titulo" required maxLength={150}/></label><label className="campo">Prazo do marco<input type="date" name="prazo"/></label>{salvar.error&&<p role="alert">{mensagemErroCrm(salvar.error)}</p>}<div className="acoes"><Botao type="submit" carregando={salvar.isPending}>Salvar marco</Botao><Botao onClick={()=>abrir(false)}>Cancelar</Botao></div></form>:projeto.podeEditar!==false && <Botao onClick={()=>abrir(true)}>Adicionar marco</Botao>}</article>;
}
const rotulosSituacao:Record<string,string> = {
  planejado:"Em planejamento", ativo:"Em andamento", em_andamento:"Em andamento",
  concluido:"Concluído", cancelado:"Cancelado",
};
const TAMANHO = 8;
const nomeProjeto = new Intl.Collator("pt-BR",{sensitivity:"base"});
const tipoRotulo = {entrega:"Entrega",prospeccao:"Prospecção"};

function normalizar(valor:string) {
  return valor.normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase().trim();
}

function EditarSituacao({projeto}:{projeto:Projeto}) {
  const [responsavel, definirResponsavel] = useState(projeto.responsavelId ?? "");
  const podeAtribuir = modoCorporativo && projeto.podeAtribuirResponsavel;
  const cache = useQueryClient();
  const edicao = useMutation({
    mutationFn:(dados:FormData)=>gravar("projetos/"+projeto.id, {
      version:projeto.version, situacao:dados.get("situacao"), prazoData:dados.get("prazo") || null,
      ...(podeAtribuir && responsavel!==projeto.responsavelId ? {responsavelId:responsavel} : {}),
    },"PATCH"),
    onSuccess:()=>cache.invalidateQueries({queryKey:["crm","projetos"]}),
  });
  if (projeto.podeEditar===false) return null;
  return <form className="projeto-situacao" onSubmit={evento=>{
    evento.preventDefault();
    if (!edicao.isPending) edicao.mutate(new FormData(evento.currentTarget));
  }}>
    <label className="campo">Situação<select name="situacao" defaultValue={projeto.situacao==="ativo" ? "em_andamento" : projeto.situacao}>
      {Object.entries(rotulosSituacao).filter(([chave])=>chave!=="ativo").map(([chave,rotulo])=><option key={chave} value={chave}>{rotulo}</option>)}
    </select></label>
    <label className="campo">Prazo<input type="date" name="prazo" defaultValue={projeto.prazoData ?? ""}/></label>
    {podeAtribuir && <ResponsavelFluxo projeto valor={responsavel} mudar={definirResponsavel}/>}
    <Botao type="submit" carregando={edicao.isPending}>Salvar andamento</Botao>
    {edicao.error && <p role="alert">{mensagemErroCrm(edicao.error)}</p>}
    {edicao.isSuccess && <p role="status">Andamento atualizado.</p>}
  </form>;
}

function NovoProjeto({encerrar, projetos}:{encerrar:()=>void; projetos:Projeto[]}) {
  const [tipo, definirTipo] = useState<keyof typeof tipoRotulo>("prospeccao");
  const [id, selecionar] = useState("");
  const oportunidades = useQuery({queryKey:["crm","oportunidades","entregas"], enabled:tipo==="entrega",
    queryFn:({signal})=>listarCarteira("oportunidades",ehOportunidade,signal)});
  const elegiveis = oportunidades.data?.filter(o=>o.etapa==="ganho" && o.podeEditar!==false && !projetos.some(p=>p.oportunidadeId===o.id));
  const oportunidade = elegiveis?.find(item=>item.id===id);
  return <ModalComercial titulo="Novo projeto" fechar={encerrar} filhos={<div className="crm-formulario">
    <label className="campo">Tipo de projeto<select value={tipo} onChange={e=>{definirTipo(e.target.value==="entrega"?"entrega":"prospeccao"); selecionar("");}}>
      <option value="prospeccao">Prospecção</option><option value="entrega">Entrega</option>
    </select></label>
    {tipo==="entrega" && <>
      <label className="campo">Oportunidade ganha<select value={id} onChange={e=>selecionar(e.target.value)}>
        <option value="">Selecionar oportunidade</option>{elegiveis?.map(item=><option key={item.id} value={item.id}>{item.empresaNome} · {item.titulo}</option>)}
      </select></label>
      {oportunidades.isPending && <p role="status">Carregando oportunidades…</p>}
      {oportunidades.error && <p role="alert">{mensagemErroCrm(oportunidades.error)}</p>}
      {elegiveis?.length===0 && <p>Nenhuma oportunidade ganha disponível para um novo projeto de entrega.</p>}
    </>}
    {(tipo==="prospeccao" || oportunidade) && <CriarProjeto key={oportunidade?.id ?? tipo} emModal oportunidade={oportunidade} concluir={encerrar}/>}
  </div>}/>;
}

export function Projetos({projetoInicial, abrirDocumentos}: {projetoInicial?:string; abrirDocumentos?:(id:string)=>void}) {
  const [novo, criar] = useState(false);
  const [projetoId, abrirProjeto] = useState(projetoInicial ?? "");
  const [busca, buscar] = useState("");
  const [tipo, filtrarTipo] = useState("");
  const [situacao, filtrarSituacao] = useState("");
  const [ordem, ordenar] = useState("recentes");
  const [pagina, paginar] = useState(1);
  const [grade, mudarModo] = useState(true);
  const lista = useQuery({queryKey:["crm","projetos","carteira"], queryFn:({signal})=>listarCarteira("projetos",ehProjeto,signal)});
  const projetos = lista.data ?? [];
  const situacoes = Array.from(new Set(projetos.map(p=>p.situacao)));
  const hoje = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format();
  const atrasado = (p:Projeto)=>Boolean(p.prazoData && p.prazoData<hoje && !["concluido","cancelado"].includes(p.situacao));
  const selecionados = projetos.filter(p=>
    (!tipo || p.tipoProjeto===tipo) &&
    (!situacao || (situacao==="atrasado" ? atrasado(p) : p.situacao===situacao)) &&
    normalizar([p.nome,p.empresaNome,p.responsavel].join(" ")).includes(normalizar(busca)),
  ).sort((a,b)=>{
    if (ordem==="nome") return nomeProjeto.compare(a.nome,b.nome);
    if (ordem==="prazo") return (a.prazoData ?? "9999").localeCompare(b.prazoData ?? "9999");
    return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
  });
  const totalPaginas = Math.max(1,Math.ceil(selecionados.length/TAMANHO));
  const atual = Math.min(pagina,totalPaginas);
  const projetoAberto = projetos.find(p=>p.id===projetoId);
  return <div className="projetos-pagina">
    <div className="projetos-topo"><div><h1>Projetos</h1><p>Acompanhe a prospecção e as entregas aos clientes.</p></div>
      <Botao variante="primario" icone={Plus} onClick={()=>criar(true)}>Novo projeto</Botao>
    </div>
    {lista.data && <IndicadoresComerciais itens={[
      {rotulo:"Total de projetos",valor:projetos.length},
      {rotulo:"Em andamento",valor:projetos.filter(p=>["ativo","em_andamento"].includes(p.situacao)).length},
      {rotulo:"Em planejamento",valor:projetos.filter(p=>p.situacao==="planejado").length},
      {rotulo:"Concluídos",valor:projetos.filter(p=>p.situacao==="concluido").length},
      {rotulo:"Atrasados",valor:projetos.filter(atrasado).length},
    ]}/>}
    <div className="projetos-filtros">
      <ModosComerciais grade={grade} alterar={mudarModo}/>
      <label className="campo projetos-busca">Pesquisar<input type="search" value={busca} placeholder="Projeto, cliente ou responsável" onChange={e=>{buscar(e.target.value); paginar(1);}}/></label>
      <label className="campo">Tipo<select aria-label="Tipo" value={tipo} onChange={e=>{filtrarTipo(e.target.value); paginar(1);}}>
        <option value="">Todos</option><option value="entrega">Entrega</option><option value="prospeccao">Prospecção</option>
      </select></label>
      <label className="campo">Situação<select aria-label="Situação" value={situacao} onChange={e=>{filtrarSituacao(e.target.value); paginar(1);}}>
        <option value="">Todas</option>{situacoes.map(item=><option key={item} value={item}>{rotulosSituacao[item] ?? item}</option>)}<option value="atrasado">Com atraso</option>
      </select></label>
      <label className="campo">Ordenação<select aria-label="Ordenação" value={ordem} onChange={e=>{ordenar(e.target.value); paginar(1);}}>
        <option value="recentes">Mais recentes</option><option value="nome">Nome A–Z</option><option value="prazo">Prazo mais próximo</option>
      </select></label>
    </div>
    {lista.isPending && <p role="status">Carregando projetos…</p>}
    {lista.error && <div role="alert">{mensagemErroCrm(lista.error)} <Botao onClick={()=>void lista.refetch()}>Tentar novamente</Botao></div>}
    {lista.data && !selecionados.length && <p>{projetos.length?"Nenhum projeto corresponde aos filtros.":"Nenhum projeto cadastrado."}</p>}
    <ul className={grade?"projetos-grade":"projetos-lista"}>{selecionados.slice((atual-1)*TAMANHO,atual*TAMANHO).map(projeto=>{
      const concluidos = projeto.marcos.filter(m=>m.situacao==="concluido").length;
      return <li className="projeto-card" key={projeto.id}>
        <div className="projeto-nome"><h3><button className="projeto-link" type="button" onClick={()=>abrirProjeto(projeto.id)}>{projeto.nome}</button></h3>
          <p>{projeto.empresaNome}</p></div>
        <div className="projeto-selos"><span className="selo">{tipoRotulo[projeto.tipoProjeto]}</span>
          <span className="selo" data-atrasado={atrasado(projeto)}>{atrasado(projeto)?"Atrasado":rotulosSituacao[projeto.situacao] ?? projeto.situacao}</span></div>
        <p className="projeto-escopo" title={projeto.escopo}>{projeto.escopo}</p>
        {projeto.marcos.length>0 && <div className="projeto-progresso">
          <progress aria-label="Marcos concluídos" value={concluidos} max={projeto.marcos.length}/>
          <span>{concluidos}/{projeto.marcos.length} marcos</span>
        </div>}
        <div className="projeto-meta"><p>{projeto.responsavel}</p>
          {projeto.createdAt && <p><Folder size={14}/> Cadastro {formatarInstanteCrm(projeto.createdAt).split(",")[0]}</p>}
          <p><CalendarDays size={14}/> Prazo {projeto.prazoData ? formatarDataCivil(projeto.prazoData) : "em aberto"}</p></div>
      </li>;
    })}</ul>
    {!!selecionados.length && <nav className="projetos-paginacao" aria-label="Páginas de projetos">
      <span>{(atual-1)*TAMANHO+1}–{Math.min(atual*TAMANHO,selecionados.length)} de {selecionados.length} projetos</span>
      {totalPaginas>1 && <div className="acoes"><Botao disabled={atual===1} onClick={()=>paginar(atual-1)}>Anterior</Botao>
        <span>Página {atual} de {totalPaginas}</span><Botao disabled={atual===totalPaginas} onClick={()=>paginar(atual+1)}>Próxima</Botao></div>}
    </nav>}
    {novo && <NovoProjeto encerrar={()=>criar(false)} projetos={projetos}/>}
    {projetoAberto && <ModalComercial titulo={projetoAberto.nome} fechar={()=>abrirProjeto("")} filhos={<>
      <EditarSituacao projeto={projetoAberto}/><DetalhesProjeto projeto={projetoAberto}/>
      {abrirDocumentos && <Botao icone={Folder} onClick={()=>abrirDocumentos(projetoAberto.id)}>Documentos do projeto</Botao>}
    </>}/>}
  </div>;
}
