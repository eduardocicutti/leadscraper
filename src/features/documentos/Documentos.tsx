import {useRef,useState} from "react";
import {useMutation,useQuery} from "@tanstack/react-query";
import {Download, Upload} from "lucide-react";
import {Botao} from "../../components/ui/Botao";
import {modoCorporativo} from "../corporativo/servico";
import {ImportarDocumento} from "./ImportarDocumento";
import {SelecionarPasta} from "./SelecionarPasta";
import {acesso,obter,mensagem,linkGoogle,type Pasta,type Arquivo,type Pessoa,type Pagina,type Copia} from "./servico";

function Biblioteca({pasta,revisar}:{pasta:Pasta;revisar:(a:Arquivo)=>void}) {
  const [busca,buscar]=useState(""),[tipo,tipar]=useState(""),[participante,filtrar]=useState(""),[pagina,paginar]=useState(1);
  const parametros=new URLSearchParams({busca,tipoDocumento:tipo,participanteId:participante,pagina:String(pagina)});
  const consulta=useQuery({queryKey:["documentos","arquivos",pasta.id,parametros.toString()],queryFn:()=>obter<Pagina<Arquivo>>("documentos/projetos/"+pasta.id+"/arquivos?"+parametros)});
  const pessoas=useQuery({queryKey:["documentos","participantes"],queryFn:()=>obter<Pessoa[]>("documentos/participantes")});
  const copias=useQuery({queryKey:["documentos","copias",pasta.id],enabled:modoCorporativo,queryFn:()=>obter<{itens:Copia[]}>("templates/copias?projetoId="+pasta.id)});
  const baixar=useMutation({mutationFn:async(a:Arquivo)=>{
    const url=URL.createObjectURL(await (await acesso("documentos/arquivos/"+a.id+"/download")).blob());
    const link=document.createElement("a");link.href=url;link.download=a.nomeOriginal;link.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }});
  return <section className="painel crm-formulario"><div className="crm-campos">
  <label className="campo">Buscar descrição<input type="search" value={busca} onChange={e=>{buscar(e.target.value);paginar(1);}}/></label>
  <label className="campo">Filtrar tipo<input type="search" value={tipo} onChange={e=>{tipar(e.target.value);paginar(1);}}/></label>
  <label className="campo">Filtrar participante<select value={participante} onChange={e=>{filtrar(e.target.value);paginar(1);}}><option value="">Todos</option>{pessoas.data?.map(p=><option key={p.id} value={p.id}>{p.nome}</option>)}</select></label></div>
  {(consulta.error||baixar.error||copias.error||pessoas.error)&&<p role="alert">{mensagem(consulta.error||baixar.error||copias.error||pessoas.error)}</p>}
  {consulta.isPending&&<p role="status">Carregando documentos…</p>}{consulta.data&&!consulta.data.itens.length&&<p>Nenhum arquivo encontrado.</p>}
  <ul className="crm-registros">{consulta.data?.itens.map(a=><li key={a.id}><strong>{a.nomeOriginal}</strong><span>{a.tipoDocumento} · Versão {a.versao}</span><p>{a.descricao}</p><span>{a.participantes.map(p=>p.nome).join(", ")}</span><Botao icone={Download} onClick={()=>baixar.mutate(a)}>Baixar {a.nomeOriginal}</Botao><Botao onClick={()=>revisar(a)}>Enviar nova versão</Botao></li>)}</ul>
  {consulta.data&&<div className="acoes">{pagina>1&&<Botao onClick={()=>paginar(pagina-1)}>Anterior</Botao>}{pagina<consulta.data.total/25&&<Botao onClick={()=>paginar(pagina+1)}>Próxima</Botao>}</div>}
  {!!copias.data?.itens.length&&<><h3>Documentos do Google</h3>{copias.data.itens.map(c=><p key={c.id}><a href={linkGoogle(c.url)} target="_blank" rel="noreferrer">{c.titulo}</a> · {c.estado}</p>)}</>}
  </section>;
}
export function Documentos(){
  const [pasta,escolher]=useState<Pasta|null>(null),[arquivo,selecionar]=useState<File|null>(null),[aviso,informar]=useState("");
  const [anterior,substituir]=useState<Arquivo|null>(null);
  const entrada=useRef<HTMLInputElement>(null);
  return <div className="crm-pagina"><h2>{pasta?pasta.tituloPasta||pasta.nome:"Documentos por projeto"}</h2>
    {arquivo?<ImportarDocumento arquivo={arquivo} pastaInicial={pasta} anterior={anterior} cancelar={()=>selecionar(null)} concluir={p=>{escolher(p);selecionar(null);informar("Documento importado.");}}/>:<>
      <div className="acoes">{pasta&&<Botao onClick={()=>{escolher(null);informar("");}}>Voltar aos projetos</Botao>}<Botao variante="primario" icone={Upload} onClick={()=>{substituir(null);entrada.current?.click();}}>Importar documento</Botao></div>
      <input type="file" aria-label="Arquivo PDF ou DOCX" ref={entrada} hidden accept=".docx,.pdf" onChange={e=>{const a=e.target.files?.[0];e.target.value="";if(!a)return;if(!a.size||a.size>8*1024*1024){informar("Escolha um arquivo de até 8 MB.");return;}if(!/\.(docx|pdf)$/i.test(a.name)){informar("Selecione um arquivo PDF ou DOCX.");return;}informar("");selecionar(a);}}/>
      {aviso&&<p role="status">{aviso}</p>}
      {pasta?<Biblioteca key={pasta.id} pasta={pasta} revisar={a=>{substituir(a);entrada.current?.click();}}/>:<SelecionarPasta escolher={p=>{escolher(p);informar("");}}/>}
    </>}</div>;
}
