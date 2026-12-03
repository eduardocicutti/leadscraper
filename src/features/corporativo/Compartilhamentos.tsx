import { type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { consultar, enviar, motivo, type Concessao, type Membro } from "./servico";

export function Compartilhamentos({membro,pessoas}:{membro:Membro;pessoas:Membro[]}) {
  const lista=useQuery({queryKey:["concessoes",membro.id],queryFn:()=>consultar<Concessao[]>("concessoes")});
  const alterar=useMutation({mutationFn:({rota,metodo,campos}:{rota:string;metodo:string;campos?:object})=>enviar(rota,metodo,campos),onSuccess:()=>lista.refetch()});
  function conceder(evento:FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const dados=new FormData(evento.currentTarget);
    const expira=dados.get("expira");
    alterar.mutate({rota:"concessoes",metodo:"POST",campos:{tipoRecurso:dados.get("tipo"),recursoId:dados.get("recurso"),membroId:dados.get("membro"),permissao:dados.get("permissao"),expiraEm:expira?new Date(String(expira)).toISOString():null}});
  }
  return <section><h3>Compartilhamentos</h3><form onSubmit={conceder}>
    <label>Tipo<select name="tipo"><option value="oportunidade">Oportunidade</option><option value="projeto">Projeto</option><option value="tarefa">Tarefa</option></select></label>
    <label>Identificador do registro<input name="recurso" required/></label>
    <label>Membro<select name="membro" required>{pessoas.filter(p=>p.ativo).map(p=><option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
    <label>Permissão<select name="permissao"><option value="leitura">Leitura</option><option value="comentario">Comentário</option><option value="edicao">Edição</option></select></label>
    <label>Válido até<input name="expira" type="datetime-local"/></label>
    <button disabled={alterar.isPending}>Compartilhar</button></form>
    {(alterar.error||lista.error)&&<p role="alert">{motivo(alterar.error||lista.error)}</p>}
    {lista.data?.map(c=><article key={c.id}>{pessoas.find(p=>p.id===c.membroId)?.nome} · {c.tipoRecurso} {c.recursoId} · {c.permissao} <button disabled={alterar.isPending} onClick={()=>alterar.mutate({rota:"concessoes/"+c.id,metodo:"DELETE"})}>Revogar</button></article>)}
  </section>;
}
