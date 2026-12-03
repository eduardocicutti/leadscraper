import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { consultar, enviar, motivo, type Membro, type Tarefa } from "./servico";

const situacoes = { pendente: "Pendentes", concluida: "Concluídas", cancelada: "Canceladas" };

export function QuadroEquipe({ membro }: { membro: Membro }) {
  const [pagina, definirPagina] = useState(1);
  const quadro = useQuery({queryKey:["quadro", membro.id, pagina], queryFn:()=>consultar<{itens:Tarefa[]; total:number}>("tarefas?pagina="+pagina)});
  const pessoas = useQuery({queryKey:["responsaveis", membro.id], queryFn:()=>consultar<{id:string;nome:string}[]>("tarefas/responsaveis")});
  const gravar = useMutation({mutationFn: (pedido:{caminho:string; metodo:string; campos:object})=>enviar(pedido.caminho,pedido.metodo,pedido.campos), onSuccess:()=>quadro.refetch()});
  function criar(evento:FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario=evento.currentTarget;
    const campos = new FormData(formulario);
    gravar.mutate({caminho:"tarefas", metodo:"POST", campos:{titulo:campos.get("titulo"), responsavelId:campos.get("responsavel"), prazoData:campos.get("prazo") || null}}, {onSuccess:()=>formulario.reset()});
  }
  const opcoes = pessoas.data?.map(p=><option key={p.id} value={p.id}>{p.nome}</option>);
  return <section><h2>Atividades da equipe</h2>
    <form onSubmit={criar}><label>Tarefa<input name="titulo" required maxLength={160}/></label>
    <label>Responsável<select name="responsavel" required>{opcoes}</select></label>
    <label>Prazo<input name="prazo" type="date"/></label><button disabled={gravar.isPending || !opcoes?.length}>Criar tarefa</button></form>
    {(gravar.error || quadro.error || pessoas.error) && <p role="alert">{motivo(gravar.error || quadro.error || pessoas.error)}</p>}
    {quadro.isPending && <p role="status">Carregando atividades…</p>}
    <div className="colunas-equipe">{Object.entries(situacoes).map(([situacao, titulo])=><section key={situacao}><h3>{titulo}</h3>
      {quadro.data?.itens.filter(t=>t.situacao===situacao).map(t=><article key={t.id}><strong>{t.titulo}</strong><p>{t.responsavelNome} {t.prazoData}</p>
      {t.podeEditar && <label>Situação<select value={t.situacao} disabled={gravar.isPending} onChange={e=>gravar.mutate({caminho:"tarefas/"+t.id,metodo:"PATCH",campos:{versao:t.versao,situacao:e.target.value}})}>{Object.entries(situacoes).map(([v,r])=><option key={v} value={v}>{r}</option>)}</select></label>}
      {t.podeAtribuir && <label>Atribuir a<select value={t.responsavelId} disabled={gravar.isPending} onChange={e=>gravar.mutate({caminho:"tarefas/"+t.id,metodo:"PATCH",campos:{versao:t.versao,responsavelId:e.target.value}})}>{opcoes}</select></label>}</article>)}</section>)}</div>
    {quadro.data?.total===0 && <p>Nenhuma tarefa atribuída.</p>}
    <button disabled={pagina===1} onClick={()=>definirPagina(pagina-1)}>Anterior</button> {pagina} <button disabled={pagina*25 >= (quadro.data?.total??0)} onClick={()=>definirPagina(pagina+1)}>Próxima</button>
  </section>;
}
