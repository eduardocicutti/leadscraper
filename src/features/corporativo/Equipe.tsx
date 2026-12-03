import { Compartilhamentos } from "./Compartilhamentos";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cargos, consultar, enviar, motivo, type Membro } from "./servico";

export function Equipe({membro}:{membro:Membro}) {
  const equipe=useQuery({queryKey:["equipe",membro.id],queryFn:()=>consultar<Membro[]>("membros")});
  const [edicao, editar]=useState<Membro|null>(null);
  const alterar=useMutation({mutationFn:({rota,metodo,campos}:{rota:string;metodo:string;campos:object})=>enviar(rota,metodo,campos),onSuccess:()=>equipe.refetch()});
  function salvar(evento:FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario=evento.currentTarget;
    const dados=new FormData(formulario);
    const escopo={cargo:dados.get("cargo"),equipeId:dados.get("equipeId")};
    alterar.mutate(edicao?{rota:"membros/"+edicao.id,metodo:"PATCH",campos:{...escopo,ativo:dados.has("ativo")}}:{rota:"membros",metodo:"POST",campos:{...escopo,nome:dados.get("nome"),email:dados.get("email")}},
      {onSuccess:()=>{editar(null);formulario.reset();}});
  }
  return <section><h2>Equipe</h2>
    {membro.cargo==="presidente" && <form key={edicao?.id??"novo"} onSubmit={salvar}>
      <label>Nome<input required name="nome" defaultValue={edicao?.nome} disabled={!!edicao}/></label>
      <label>E-mail corporativo<input required type="email" name="email" defaultValue={edicao?.email} disabled={!!edicao}/></label>
      <label>Cargo<select name="cargo" defaultValue={edicao?.cargo}>{Object.entries(cargos).map(([id,nome])=><option key={id} value={id}>{nome}</option>)}</select></label>
      <label>Equipe<input required name="equipeId" defaultValue={edicao?.equipeId}/></label>
      {edicao&&<label><input type="checkbox" name="ativo" defaultChecked={edicao.ativo}/>Acesso ativo</label>}
      <button disabled={alterar.isPending}>{edicao?"Salvar alterações":"Autorizar membro"}</button>
      {edicao&&<button type="button" onClick={()=>editar(null)}>Cancelar</button>}
    </form>}
    {(alterar.error||equipe.error)&&<p role="alert">{motivo(alterar.error||equipe.error)}</p>}
    {equipe.isPending&&<p role="status">Consultando equipe…</p>}
    {equipe.data?.map(pessoa=><article key={pessoa.id}><strong>{pessoa.nome}</strong><p>{cargos[pessoa.cargo]} · {pessoa.equipeId} · {pessoa.ativo?"Ativo":"Desativado"}</p>
      {membro.cargo==="presidente"&&<button onClick={()=>editar(pessoa)}>Editar {pessoa.nome}</button>}</article>)}
    {(membro.cargo==="presidente"||membro.cargo==="diretorComercialMarketing")&&<Compartilhamentos membro={membro} pessoas={equipe.data??[]}/>}
  </section>;
}
