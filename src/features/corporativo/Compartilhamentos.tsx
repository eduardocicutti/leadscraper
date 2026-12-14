import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Botao } from "../../components/ui/Botao";
import { consultar, enviar, motivo, type Concessao, type Membro } from "./servico";

const rotulosRecurso = { oportunidade:"Oportunidade", projeto:"Projeto", tarefa:"Tarefa" };
const rotulosPermissao = { leitura:"Leitura", comentario:"Comentário", edicao:"Edição" };

export function Compartilhamentos({membro,pessoas}:{membro:Membro;pessoas:Membro[]}) {
  const [tipo, definirTipo] = useState<keyof typeof rotulosRecurso>("oportunidade");
  const [termo, buscar] = useState("");
  const [recursoId, selecionarRecurso] = useState("");
  const destinatarios = pessoas.filter(p=>p.ativo && !["presidente","diretorComercial","diretorComercialMarketing"].includes(p.cargo));
  const lista=useQuery({queryKey:["concessoes",membro.id],queryFn:()=>consultar<Concessao[]>("concessoes")});
  const recursos=useQuery({queryKey:["recursosCompartilhaveis",membro.id,tipo,termo],
    queryFn:()=>consultar<{id:string;nome:string}[]>(`concessoes/recursos?tipo=${tipo}&busca=${encodeURIComponent(termo)}`)});
  const alterar=useMutation({mutationFn:({rota,metodo,campos}:{rota:string;metodo:string;campos?:object})=>enviar(rota,metodo,campos),onSuccess:()=>lista.refetch()});
  function conceder(evento:FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (alterar.isPending || !recursoId) return;
    const dados=new FormData(evento.currentTarget);
    const expira=dados.get("expira");
    alterar.mutate({rota:"concessoes",metodo:"POST",campos:{tipoRecurso:tipo,recursoId,membroId:dados.get("membro"),permissao:dados.get("permissao"),expiraEm:expira?new Date(String(expira)).toISOString():null}});
  }
  return <section><h3>Compartilhamentos</h3><form onSubmit={conceder}>
    <label className="campo">Tipo<select value={tipo} onChange={evento=>{
      definirTipo(evento.currentTarget.value as keyof typeof rotulosRecurso); buscar(""); selecionarRecurso("");
    }}>{Object.entries(rotulosRecurso).map(([id,rotulo])=><option key={id} value={id}>{rotulo}</option>)}</select></label>
    <label className="campo">Buscar registro<input type="search" value={termo} maxLength={200} onChange={evento=>{buscar(evento.currentTarget.value); selecionarRecurso("");}}/></label>
    <label className="campo">Registro<select value={recursoId} required disabled={recursos.isPending}
      onChange={evento=>selecionarRecurso(evento.currentTarget.value)}>
      <option value="">{recursos.isPending ? "Carregando registros…" : recursos.data?.length ? "Selecione um registro" : "Nenhum registro disponível"}</option>
      {recursos.data?.map(recurso=><option key={recurso.id} value={recurso.id}>{recurso.nome}</option>)}
    </select></label>
    <label className="campo">Membro<select name="membro" required defaultValue="">
      <option value="">{destinatarios.length ? "Selecione um membro" : "Nenhum gerente ou assessor disponível"}</option>
      {destinatarios.map(p=><option key={p.id} value={p.id}>{p.nome}</option>)}
    </select></label>
    <label className="campo">Permissão<select name="permissao">{Object.entries(rotulosPermissao).map(([id,rotulo])=><option key={id} value={id}>{rotulo}</option>)}</select></label>
    <label className="campo">Válido até<input name="expira" type="datetime-local"/></label>
    <Botao type="submit" variante="primario" carregando={alterar.isPending} disabled={!recursoId || !destinatarios.length}>Compartilhar</Botao></form>
    {(alterar.error||lista.error||recursos.error)&&<p role="alert">{motivo(alterar.error||lista.error||recursos.error)}</p>}
    {lista.data?.length===0 && <p>Nenhum compartilhamento ativo.</p>}
    {lista.data?.map(c=><article key={c.id}>{pessoas.find(p=>p.id===c.membroId)?.nome} · {rotulosRecurso[c.tipoRecurso]} {c.recursoNome ?? c.recursoId} · {rotulosPermissao[c.permissao]}
      <Botao disabled={alterar.isPending} onClick={()=>alterar.mutate({rota:"concessoes/"+c.id,metodo:"DELETE"})}>Revogar</Botao></article>)}
  </section>;
}
