import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Botao } from "../../components/ui/Botao";
import { ModalComercial, ModosComerciais } from "../../components/ui/Comercial";
import { formatarDataCivil } from "../crm/formatarDatasCrm";
import { consultar, enviar, motivo, type Membro, type Tarefa } from "./servico";
import "../crm/carteiraVisual.css";

const situacoes = { pendente: "Pendentes", concluida: "Concluídas", cancelada: "Canceladas" };
type PedidoTarefa = { caminho:string; metodo:string; campos:object };

export function QuadroEquipe({ membro }: { membro: Membro }) {
  const [pagina, definirPagina] = useState(1);
  const [quadro, definirQuadro] = useState(true);
  const [novo, definirNovo] = useState(false);
  const lista = useQuery({
    queryKey:["quadro", membro.id, pagina],
    queryFn:()=>consultar<{itens:Tarefa[]; total:number}>("tarefas?pagina="+pagina),
  });
  const pessoas = useQuery({
    queryKey:["responsaveis", membro.id],
    queryFn:()=>consultar<{id:string;nome:string}[]>("tarefas/responsaveis"),
  });
  const gravar = useMutation({
    mutationFn:(pedido:PedidoTarefa)=>enviar(pedido.caminho,pedido.metodo,pedido.campos),
    onSuccess:()=>lista.refetch(),
  });

  function criar(evento:FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (gravar.isPending) return;
    const campos = new FormData(evento.currentTarget);
    gravar.mutate({
      caminho:"tarefas", metodo:"POST",
      campos:{titulo:campos.get("titulo"), responsavelId:campos.get("responsavel"), prazoData:campos.get("prazo") || null},
    },{onSuccess:()=>definirNovo(false)});
  }

  function atualizar(tarefa:Tarefa, campos:object) {
    gravar.mutate({caminho:"tarefas/"+tarefa.id, metodo:"PATCH", campos:{versao:tarefa.versao,...campos}});
  }

  const opcoes = pessoas.data?.map(pessoa=><option key={pessoa.id} value={pessoa.id}>{pessoa.nome}</option>);
  const total = lista.data?.total ?? 0;
  return <section className="crm-espaco carteira-visual equipe-atividades">
    <header className="carteira-barra">
      <h2>Atividades da equipe</h2>
      <Botao icone={Plus} variante="primario" disabled={!opcoes?.length || gravar.isPending}
        onClick={()=>{gravar.reset(); definirNovo(true);}}>Nova tarefa</Botao>
    </header>
    <ModosComerciais grade={quadro} alterar={definirQuadro} rotuloGrade="Quadro"/>
    {(lista.error || pessoas.error || (!novo && gravar.error)) &&
      <div className="aviso" role="alert">
        {motivo(lista.error || pessoas.error || gravar.error)}
        {(lista.error || pessoas.error) && <Botao onClick={()=>{void lista.refetch(); void pessoas.refetch();}}>Tentar novamente</Botao>}
      </div>}
    {lista.isPending && <p role="status">Carregando atividades…</p>}
    {lista.data && <div className="quadro-atividades atividades-visual" data-lista={!quadro} role="region"
      aria-label={quadro ? "Quadro de tarefas" : "Tarefas por situação"} tabIndex={0}>
      {Object.entries(situacoes).map(([situacao,titulo])=>{
        const tarefas = lista.data.itens.filter(tarefa=>tarefa.situacao===situacao);
        return <div key={situacao} className="painel coluna-atividades">
          <h3>{titulo}<span className="selo" title="Quantidade nesta página">{tarefas.length}</span></h3>
          {tarefas.length===0 && <p>Nenhuma tarefa nesta página.</p>}
          <ul className="cartoes-atividades">{tarefas.map(tarefa=><li key={tarefa.id}>
            <strong>{tarefa.titulo}</strong>
            <span>{tarefa.responsavelNome}</span>
            <span>{formatarDataCivil(tarefa.prazoData)}</span>
            {tarefa.podeEditar && <label className="campo">Situação<select value={tarefa.situacao} disabled={gravar.isPending}
              onChange={e=>atualizar(tarefa,{situacao:e.target.value})}>
              {Object.entries(situacoes).map(([valor,rotulo])=><option key={valor} value={valor}>{rotulo}</option>)}
            </select></label>}
            {tarefa.podeAtribuir && <label className="campo">Atribuir a<select value={tarefa.responsavelId} disabled={gravar.isPending}
              onChange={e=>atualizar(tarefa,{responsavelId:e.target.value})}>{opcoes}</select></label>}
          </li>)}</ul>
        </div>;
      })}
    </div>}
    {total>25 && <nav className="acoes" aria-label="Páginas de tarefas">
      <Botao disabled={pagina===1} onClick={()=>definirPagina(pagina-1)}>Anterior</Botao>
      <span>Página {pagina}</span>
      <Botao disabled={pagina*25>=total} onClick={()=>definirPagina(pagina+1)}>Próxima</Botao>
    </nav>}
    {novo && <ModalComercial titulo="Nova tarefa" ocupado={gravar.isPending} fechar={()=>definirNovo(false)} filhos={
      <form className="crm-formulario equipe-tarefa-form" onSubmit={criar}>
        <label className="campo">Tarefa<input name="titulo" required maxLength={160}/></label>
        <label className="campo">Responsável<select name="responsavel" required><option value="">Selecione</option>{opcoes}</select></label>
        <label className="campo">Prazo<input name="prazo" type="date"/></label>
        {gravar.error && <p role="alert">{motivo(gravar.error)}</p>}
        <div className="acoes">
          <Botao disabled={gravar.isPending} onClick={()=>definirNovo(false)}>Cancelar</Botao>
          <Botao type="submit" variante="primario" carregando={gravar.isPending}>Criar tarefa</Botao>
        </div>
      </form>
    }/>}
  </section>;
}
