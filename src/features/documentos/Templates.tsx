import {useState} from "react";
import {useMutation,useQuery,useQueryClient} from "@tanstack/react-query";
import {Botao} from "../../components/ui/Botao";
import {modoCorporativo, type Membro} from "../corporativo/servico";
import {SelecionarPasta} from "./SelecionarPasta";
import {obter,acesso,mensagem,linkGoogle,type Copia,type Pasta} from "./servico";

type Modelo={id:string;nome:string;disponivel:boolean};
type Destinatario={membroId:string;permissao:string};
type Pedido={solicitacaoId:string;projetoId:string;titulo:string;destinatarios:Destinatario[]};
function UsarModelo({modelo,sair}:{modelo:Modelo;sair:()=>void}){
  const [pasta,escolher]=useState<Pasta|null>(null),[titulo,renomear]=useState(""),[escolhidos,selecionar]=useState<Destinatario[]>([]);
  const [pedido,registrar]=useState<Pedido|null>(null);
  const cache=useQueryClient();
  const equipe=useQuery({queryKey:["templates","membros"],queryFn:()=>obter<Membro[]>("membros")});
  const criar=useMutation({mutationFn:async(entrada:Pedido)=>(await (await acesso("templates/"+modelo.id+"/copias",entrada)).json()) as Copia,
    onSuccess:()=>cache.invalidateQueries({queryKey:["documentos","copias"]})});
  const pronto=criar.data;
  function enviar(){
    if(!pasta||!titulo.trim())return;
    const entrada=pedido??{solicitacaoId:crypto.randomUUID(),projetoId:pasta.id,titulo:titulo.trim(),destinatarios:escolhidos};
    registrar(entrada);criar.mutate(entrada);
  }
  return <section className="painel crm-formulario"><h2>{modelo.nome}</h2>
    {pasta?<><p>Projeto: {pasta.nome} · {pasta.empresaNome}</p>{!pedido&&<Botao onClick={()=>escolher(null)}>Trocar projeto</Botao>}
      <form onSubmit={e=>{e.preventDefault();enviar();}} className="crm-formulario"><fieldset disabled={!!pedido}><label className="campo">Título da cópia<input required maxLength={180} value={titulo} onChange={e=>renomear(e.target.value)}/></label>
      <legend>Compartilhar com membros</legend>{equipe.data?.filter(p=>p.ativo).map(p=>{
        const selecionado=escolhidos.find(r=>r.membroId===p.id);
        return <div className="acoes" key={p.id}><label><input type="checkbox" checked={!!selecionado} onChange={e=>selecionar(e.target.checked?[...escolhidos,{membroId:p.id,permissao:"leitura"}]:escolhidos.filter(r=>r.membroId!==p.id))}/> {p.nome} · {p.email}</label>
        {selecionado&&<select aria-label={"Permissão de "+p.nome} value={selecionado.permissao} onChange={e=>selecionar(escolhidos.map(r=>r===selecionado?{...r,permissao:e.target.value}:r))}><option value="leitura">Leitura</option><option value="comentario">Comentário</option><option value="edicao">Edição</option></select>}</div>;
      })}</fieldset>
      {equipe.error&&<p role="alert">{mensagem(equipe.error)}</p>}
      {(!pronto||pronto.estado==="parcial")&&<Botao type="submit" carregando={criar.isPending} variante="primario">{pedido?"Tentar novamente":"Criar cópia no Google Docs"}</Botao>}</form>
    </>:<SelecionarPasta escolher={p=>{escolher(p);renomear(modelo.nome+" - "+p.nome);}}/>}
    {criar.error&&<p role="alert">{mensagem(criar.error)}</p>}
    {pronto&&<><p role="status">{pronto.estado==="parcial"?"A cópia foi criada. Há compartilhamentos pendentes.":pronto.estado==="privado"?"Cópia privada criada.":"Cópia compartilhada."}</p>
      {pronto.destinatarios.map(r=><p key={r.membroId}>{equipe.data?.find(p=>p.id===r.membroId)?.nome??r.membroId} · {r.estado}</p>)}
      {linkGoogle(pronto.url)&&<a href={linkGoogle(pronto.url)} target="_blank" rel="noreferrer">Abrir no Google Docs</a>}</>}
    <Botao disabled={criar.isPending} onClick={sair}>Voltar aos templates</Botao></section>;
}
function ReconciliarPermissoes(){
  const sessao=useQuery({queryKey:["templates","sessao"],queryFn:()=>obter<Membro>("sessao")});
  const atualizar=useMutation({mutationFn:async()=>(await (await acesso("templates/reconciliar",{})).json()) as {revogados:number;pendentes:number}});
  if(sessao.data?.cargo!=="presidente"&&sessao.data?.cargo!=="diretorComercialMarketing")return null;
  return <section><Botao carregando={atualizar.isPending} onClick={()=>atualizar.mutate()}>Revisar acessos no Drive</Botao>{atualizar.error&&<p role="alert">{mensagem(atualizar.error)}</p>}{atualizar.data&&<p role="status">{atualizar.data.revogados} acessos revogados · {atualizar.data.pendentes} pendentes</p>}</section>;
}
export function Templates({podeRevisar=false}:{podeRevisar?:boolean}={}){
  const revisar=useMutation({mutationFn:async():Promise<{revogados:number;pendentes:number}> => (await acesso("templates/reconciliar",{})).json()});
  const [modelo,selecionar]=useState<Modelo|null>(null);
  const modelos=useQuery({queryKey:["templates","catalogo"],enabled:modoCorporativo,queryFn:()=>obter<{itens:Modelo[]}>("templates")});
  if(modelo)return <UsarModelo modelo={modelo} sair={()=>selecionar(null)}/>;
  return <div className="crm-pagina"><h2>Templates de documentos</h2>
    {podeRevisar&&<section><Botao carregando={revisar.isPending} onClick={()=>revisar.mutate()}>Revisar acessos no Drive</Botao>
      {revisar.error&&<p role="alert">{mensagem(revisar.error)}</p>}
      {revisar.data&&<p role="status">Revogações concluídas: {revisar.data.revogados}. Pendentes: {revisar.data.pendentes}.</p>}</section>}
    {!modoCorporativo?<p>Entre na plataforma corporativa com sua conta da Adapti para criar uma proposta comercial ou definição de requisitos no Google Docs.</p>:<>
    <ReconciliarPermissoes/>
    {modelos.isPending&&<p role="status">Carregando templates…</p>}{modelos.error&&<p role="alert">{mensagem(modelos.error)}</p>}
    {modelos.data?.itens.map(m=><section className="painel" key={m.id}><h3>{m.nome}</h3>{m.disponivel?<Botao onClick={()=>selecionar(m)}>Usar template</Botao>:<p>Aguardando configuração do Drive do Comercial.</p>}</section>)}</>}
  </div>;
}
