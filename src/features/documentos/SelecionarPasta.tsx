import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Folder } from "lucide-react";
import { Botao } from "../../components/ui/Botao";
import { obter, mensagem, type Pagina, type Pasta } from "./servico";

export function SelecionarPasta({escolher,somenteEditaveis=false}:{escolher:(pasta:Pasta)=>void;somenteEditaveis?:boolean}) {
  const [busca,buscar]=useState(""),[pagina,paginar]=useState(1);
  const pastas=useQuery({queryKey:["documentos","pastas",busca,pagina],queryFn:()=>obter<Pagina<Pasta>>("documentos/projetos?pagina="+pagina+"&busca="+encodeURIComponent(busca))});
  return <section className="crm-formulario"><label className="campo">Buscar projeto<input type="search" value={busca} onChange={e=>{buscar(e.target.value);paginar(1);}}/></label>
    {pastas.isPending&&<p role="status">Carregando projetos…</p>}
    {pastas.error&&<p role="alert">{mensagem(pastas.error)}</p>}
    {!pastas.isPending&&!pastas.error&&!pastas.data?.itens.length&&<p>Nenhum projeto encontrado.</p>}
    <ul className="crm-registros">{pastas.data?.itens.map(p=><li key={p.id}><Botao disabled={somenteEditaveis && p.podeEditar===false} icone={Folder} onClick={()=>escolher(p)}>{p.tituloPasta || p.nome}</Botao><span>{p.nome} · {p.empresaNome}{somenteEditaveis && p.podeEditar===false ? " · Somente leitura" : ""}</span></li>)}</ul>
    {pastas.data&&<div className="acoes">{pagina>1&&<Botao onClick={()=>paginar(pagina-1)}>Anterior</Botao>}{pagina<pastas.data.total/25&&<Botao onClick={()=>paginar(pagina+1)}>Próxima</Botao>}</div>}
  </section>;
}
