import {useEffect, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {CalendarDays, Download, Ellipsis, Eye, FileText, Folder, Pencil, Plus, Search, Tag} from "lucide-react";
import {Botao} from "../../components/ui/Botao";
import {modoCorporativo} from "../corporativo/servico";
import {ImportarDocumento} from "./ImportarDocumento";
import {ModalComercial, ModosComerciais} from "../../components/ui/Comercial";
import {SelecionarPasta} from "./SelecionarPasta";
import {acesso, obter, mensagem, linkGoogle, type Pasta, type Arquivo, type Pessoa, type Pagina, type Copia} from "./servico";
import "./documentos.css";

type Documento = Arquivo & {projetoId:string; projetoNome:string; empresaNome:string; podeEditar:boolean; projeto:Pasta};
type Editor = {documento?:Documento; editar?:boolean};
const dataBrasileira = new Intl.DateTimeFormat("pt-BR",{dateStyle:"medium"});

export function Documentos({projetoInicial, abrirProjeto}: {projetoInicial?:string; abrirProjeto?:(id:string)=>void}) {
  const cache = useQueryClient();
  const [pastaEscolhida, escolher] = useState<Pasta|null|undefined>(undefined);
  const pastaInicial = useQuery({queryKey:["documentos","pasta",projetoInicial],
    enabled:Boolean(projetoInicial && pastaEscolhida===undefined),
    queryFn:()=>obter<Pasta>("documentos/projetos/"+projetoInicial)});
  const pasta = pastaEscolhida===undefined ? pastaInicial.data : pastaEscolhida;
  const [buscarPasta, abrirPastas] = useState(false);
  const [busca, buscar] = useState("");
  const [tipo, tipar] = useState("");
  const [participante, filtrar] = useState("");
  const [ordem, ordenar] = useState("dataDesc");
  const [pagina, paginar] = useState(1);
  const [grade, definirGrade] = useState(true);
  const [editor, abrirEditor] = useState<Editor|null>(null);
  const [detalhe, abrirDetalhe] = useState<Documento|null>(null);
  const [exclusao, confirmarExclusao] = useState<Documento|null>(null);
  const [aviso, informar] = useState("");
  const parametros = new URLSearchParams({busca,tipoDocumento:tipo,ordem,pagina:String(pagina)});
  if (participante) parametros.set("participanteId",participante);
  if (pasta) parametros.set("projetoId",pasta.id);
  const consulta = useQuery({
    queryKey:["documentos","indice",parametros.toString()],
    enabled:!projetoInicial || pastaEscolhida!==undefined || Boolean(pasta),
    queryFn:()=>obter<Pagina<Documento> & {tiposDocumento:string[]}>("documentos/arquivos?"+parametros),
  });
  const pessoas = useQuery({queryKey:["documentos","participantes"],queryFn:()=>obter<Pessoa[]>("documentos/participantes")});
  const copias = useQuery({queryKey:["documentos","copias",pasta?.id],enabled:modoCorporativo && Boolean(pasta),
    queryFn:()=>obter<{itens:Copia[]}>("templates/copias?projetoId="+pasta?.id)});
  const baixar = useMutation({mutationFn:async(documento:Documento)=>{
    const url = URL.createObjectURL(await (await acesso("documentos/arquivos/"+documento.id+"/download")).blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = documento.nomeOriginal;
    link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }});
  const excluir = useMutation({
    mutationFn:(documento:Documento)=>acesso("documentos/arquivos/"+documento.id,undefined,"DELETE"),
    onSuccess:async()=>{
      confirmarExclusao(null);
      if (pagina>1 && consulta.data?.itens.length===1) paginar(pagina-1);
      await cache.invalidateQueries({queryKey:["documentos"]});
      informar("Documento excluído.");
    },
  });
  const pastaEditor = editor?.documento?.projeto ?? (pasta?.podeEditar===false ? null : pasta ?? null);
  const categorias = [...new Set([...(consulta.data?.tiposDocumento ?? []), ...(tipo ? [tipo] : [])])];
  const filtrado = Boolean(busca || tipo || participante || pasta);
  return <div className="doc-pagina">
    {modoCorporativo && <header className="doc-cabecalho"><h2>Documentos</h2><p>Arquivos vinculados aos clientes e projetos.</p></header>}
    <div className="doc-filtros">
      <Botao icone={Plus} variante="primario" onClick={()=>{informar(""); abrirEditor({});}}>Novo documento</Botao>
      <label className="campo doc-busca">Pesquisar <span><Search size={16} aria-hidden="true"/><input type="search" maxLength={240} placeholder="Documento, cliente ou projeto" value={busca} onChange={e=>{buscar(e.target.value); paginar(1);}}/></span></label>
      <div className="campo">Projeto<Botao icone={Folder} onClick={()=>abrirPastas(true)}>{pasta?.nome ?? "Todos os projetos"}</Botao></div>
      <label className="campo">Categoria<select aria-label="Categoria" value={tipo} onChange={e=>{tipar(e.target.value); paginar(1);}}>
        <option value="">Todas</option>{categorias.map(c=><option key={c}>{c}</option>)}
      </select></label>
      <label className="campo">Participante<select aria-label="Participante" value={participante} onChange={e=>{filtrar(e.target.value); paginar(1);}}>
        <option value="">Todos</option>{pessoas.data?.map(p=><option key={p.id} value={p.id}>{p.nome}</option>)}
      </select></label>
      <label className="campo">Ordenar<select aria-label="Ordenar" value={ordem} onChange={e=>{ordenar(e.target.value); paginar(1);}}>
        <option value="dataDesc">Mais recentes</option><option value="dataAsc">Mais antigos</option>
        <option value="nomeAsc">Nome A–Z</option><option value="nomeDesc">Nome Z–A</option>
      </select></label>
    </div>
    <div className="doc-secao">
      <h3>{pasta?.tituloPasta || pasta?.nome || "Documentos por projeto"}</h3>
      <ModosComerciais grade={grade} alterar={definirGrade}/>
    </div>
    {aviso && <p role="status">{aviso}</p>}
    {pastaEscolhida===undefined && pastaInicial.error && <p role="alert">{mensagem(pastaInicial.error)}</p>}
    {consulta.isPending && !pastaInicial.error && <p className="doc-estado" role="status">Carregando documentos…</p>}
    {consulta.error && <div className="doc-estado" role="alert">{mensagem(consulta.error)} <Botao onClick={()=>void consulta.refetch()}>Tentar novamente</Botao></div>}
    {(baixar.error || copias.error || pessoas.error) && <p role="alert">{mensagem(baixar.error || copias.error || pessoas.error)}</p>}
    {consulta.data?.itens.length===0 && <p className="doc-estado">{filtrado ? "Nenhum documento encontrado com esses filtros." : "Nenhum documento cadastrado. Use Novo documento para adicionar um arquivo ao projeto."}</p>}
    <ul className={grade ? "doc-grade" : "doc-lista"}>
      {consulta.data?.itens.map(item=><li className="doc-card" key={item.id}>
        <div className="doc-card-topo">
          <span className="doc-formato" data-pdf={/\.pdf$/i.test(item.nomeOriginal)}><FileText size={16}/>{item.nomeOriginal.split(".").pop()?.toUpperCase()}</span>
          {item.podeEditar && <details className="doc-menu"><summary aria-label={"Mais ações para "+(item.nomeExibido || item.nomeOriginal)}><Ellipsis size={19}/></summary>
            <div><Botao onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open"); abrirEditor({documento:item});}}>Enviar nova versão</Botao>
              <Botao onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open"); excluir.reset(); confirmarExclusao(item);}}>Excluir documento</Botao></div>
          </details>}
        </div>
        <div className="doc-card-dados">
          <h4 title={item.nomeExibido || item.nomeOriginal}>{item.nomeExibido || item.nomeOriginal}</h4>
          <p title={item.projetoNome}><Folder size={14}/> {item.projetoNome}</p>
          <p title={item.empresaNome}>{item.empresaNome}</p>
          <p title={item.tipoDocumento}><Tag size={14}/> {item.tipoDocumento}</p>
          <p><CalendarDays size={14}/> {dataBrasileira.format(new Date(item.criadoEm))}</p>
        </div>
        <div className="doc-card-acoes">
          <Botao icone={Eye} onClick={()=>abrirDetalhe(item)}>Ver</Botao>
          {item.podeEditar && <Botao icone={Pencil} onClick={()=>abrirEditor({documento:item,editar:true})}>Editar</Botao>}
          <Botao icone={Download} disabled={baixar.isPending} onClick={()=>baixar.mutate(item)}>Baixar</Botao>
        </div>
      </li>)}
    </ul>
    {consulta.data && consulta.data.total>25 && <nav className="doc-paginacao" aria-label="Páginas de documentos">
      <Botao disabled={pagina===1} onClick={()=>paginar(pagina-1)}>Anterior</Botao>
      <span>Página {pagina} de {Math.ceil(consulta.data.total/25)}</span>
      <Botao disabled={pagina*25>=consulta.data.total} onClick={()=>paginar(pagina+1)}>Próxima</Botao>
    </nav>}
    {!!copias.data?.itens.length && <section className="doc-copias"><h3>Documentos do Google</h3>{copias.data.itens.map(c=><p key={c.id}><a href={linkGoogle(c.url)} target="_blank" rel="noreferrer">{c.titulo}</a></p>)}</section>}
    {buscarPasta && <ModalComercial titulo="Filtrar por projeto" fechar={()=>abrirPastas(false)} filhos={<>
      <Botao onClick={()=>{escolher(null); paginar(1); abrirPastas(false);}}>Todos os projetos</Botao>
      <SelecionarPasta escolher={projeto=>{escolher(projeto); paginar(1); abrirPastas(false);}}/>
    </>}/>}
    {editor && <ImportarDocumento anterior={editor.documento} editar={editor.editar} pastaInicial={pastaEditor} cancelar={()=>abrirEditor(null)}
      concluir={()=>{informar(editor.editar ? "Alterações salvas." : "Documento salvo."); abrirEditor(null);}}/>}
    {detalhe && <DetalheDocumento abrirProjeto={abrirProjeto} documento={detalhe} fechar={()=>abrirDetalhe(null)}
      baixar={()=>baixar.mutate(detalhe)} baixando={baixar.isPending} erroDownload={baixar.error}/>}
    {exclusao && <ModalComercial titulo="Excluir documento" fechar={()=>confirmarExclusao(null)} ocupado={excluir.isPending} filhos={<div className="doc-form">
      <p>Confirma a exclusão de <strong>{exclusao.nomeExibido || exclusao.nomeOriginal}</strong>?</p>
      {excluir.error && <p role="alert">{mensagem(excluir.error)}</p>}
      <footer><Botao disabled={excluir.isPending} onClick={()=>confirmarExclusao(null)}>Cancelar</Botao>
      <Botao carregando={excluir.isPending} onClick={()=>excluir.mutate(exclusao)}>Excluir documento</Botao></footer>
    </div>}/>}
  </div>;
}


function DetalheDocumento({documento, fechar, baixar, baixando, erroDownload, abrirProjeto}:{
  documento:Documento; fechar:()=>void; baixar:()=>void; baixando:boolean; erroDownload:Error|null; abrirProjeto?:(id:string)=>void;
}) {
  const [url, definirUrl] = useState("");
  const pdf = /\.pdf$/i.test(documento.nomeOriginal);
  const arquivo = useQuery({
    queryKey:["documentos","preview",documento.id], enabled:pdf, gcTime:0,
    queryFn:async()=> (await acesso("documentos/arquivos/"+documento.id+"/download")).blob(),
  });
  useEffect(()=>{
    if (!arquivo.data) return;
    const endereco = URL.createObjectURL(arquivo.data);
    definirUrl(endereco);
    return ()=>URL.revokeObjectURL(endereco);
  },[arquivo.data]);
  return <ModalComercial titulo={documento.nomeExibido || documento.nomeOriginal} fechar={fechar} filhos={<div className="doc-form">
    <dl className="doc-detalhe"><dt>Projeto</dt><dd>{documento.projetoNome} · {documento.empresaNome}</dd>
      <dt>Categoria</dt><dd>{documento.tipoDocumento}</dd><dt>Arquivo</dt><dd>{documento.nomeOriginal} · Versão {documento.versao}</dd>
      <dt>Descrição</dt><dd>{documento.descricao}</dd><dt>Membros envolvidos</dt><dd>{documento.participantes.map(p=>p.nome).join(", ")}</dd>
    </dl>
    {(erroDownload || arquivo.error) && <p role="alert">{mensagem(erroDownload || arquivo.error)}</p>}
    <footer>
      {abrirProjeto && <Botao onClick={()=>abrirProjeto(documento.projetoId)}>Abrir projeto</Botao>}
      {pdf && (url
        ? <a className="doc-preview" href={url} target="_blank" rel="noopener noreferrer">Abrir PDF em nova aba</a>
        : arquivo.isPending && <span role="status">Carregando PDF…</span>)}
      <Botao icone={Download} carregando={baixando} onClick={baixar}>Baixar arquivo</Botao>
    </footer>
  </div>}/>;
}
