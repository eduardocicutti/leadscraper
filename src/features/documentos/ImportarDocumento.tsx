import { useState } from "react";
import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { Botao } from "../../components/ui/Botao";
import { CriarProjeto } from "../crm/Projetos";
import { SelecionarPasta } from "./SelecionarPasta";
import { acesso, obter, lerArquivo, mensagem, type Pessoa, type Pasta,type Arquivo } from "./servico";

export function ImportarDocumento({arquivo,pastaInicial,anterior,concluir,cancelar}:{arquivo:File;pastaInicial:Pasta|null;anterior?:Arquivo|null;concluir:(p:Pasta)=>void;cancelar:()=>void}){
  const [pasta,escolher]=useState(pastaInicial),[novo,criar]=useState(false);
  const [participantes,selecionar]=useState<string[]>(anterior?.participantes.map(p=>p.id)??[]),[descricao,descrever]=useState(anterior?.descricao??""),[erro,avisar]=useState("");
  const [chave]=useState(()=>crypto.randomUUID());
  const cache=useQueryClient();
  const pessoas=useQuery({queryKey:["documentos","participantes"],queryFn:()=>obter<Pessoa[]>("documentos/participantes")});
  const envio=useMutation({mutationFn:async(campos:FormData)=>{
    if(!pasta||!participantes.length||!descricao.trim())throw new Error("Preencha a descrição e selecione pelo menos um participante.");
    const servico=pasta.servicoPrestado||String(campos.get("servico")??"").trim();
    const ano=pasta.ano||Number(campos.get("ano"));
    if(!servico||!ano)throw new Error("Informe o serviço prestado e o ano.");
    await acesso("documentos/projetos/"+pasta.id+"/arquivos",{nomeOriginal:arquivo.name,conteudoBase64:await lerArquivo(arquivo),tipoDocumento:String(campos.get("tipo")).trim(),descricao:descricao.trim(),participantes,chaveEnvio:chave,servicoPrestado:servico,ano,...(anterior?{substituiId:anterior.id}:{})});
    return {...pasta,servicoPrestado:servico,ano,tituloPasta:"Projeto "+pasta.empresaNome+" - "+servico+" - "+ano};
  },onSuccess:async(p)=>{await cache.invalidateQueries({queryKey:["documentos"]});concluir(p);}});
  return <section role="dialog" aria-labelledby="titulo-importacao" className="painel crm-formulario"><h2 id="titulo-importacao">{anterior?"Nova versão de "+anterior.nomeOriginal:"Importar documento"}</h2><p>{arquivo.name}</p>
    {!pasta?<><SelecionarPasta escolher={escolher}/>{novo?<CriarProjeto concluir={()=>criar(false)} aoCriar={p=>{escolher(p);criar(false);}}/>:<Botao onClick={()=>criar(true)}>Novo projeto</Botao>}</>:
    <form onSubmit={e=>{e.preventDefault();if(!participantes.length){avisar("Selecione pelo menos um membro envolvido.");return;}avisar("");envio.mutate(new FormData(e.currentTarget));}} className="crm-formulario">
      <p><strong>{pasta.nome}</strong> · {pasta.empresaNome}</p>{!pastaInicial&&<Botao onClick={()=>escolher(null)}>Trocar projeto</Botao>}
      {pasta.servicoPrestado&&pasta.ano?<p>{pasta.tituloPasta}</p>:<div className="crm-campos"><label className="campo">Serviço prestado<input name="servico" required maxLength={160}/></label><label className="campo">Ano<input name="ano" required type="number" min="1900" max="9999" defaultValue={new Date().getFullYear()}/></label></div>}
      <label className="campo">Tipo de documento<input name="tipo" defaultValue={anterior?.tipoDocumento} required maxLength={80} placeholder="Ex.: Proposta comercial"/></label>
      <fieldset><legend>Membros envolvidos</legend>{pessoas.data?.map(p=><label key={p.id}><input type="checkbox" checked={participantes.includes(p.id)} onChange={e=>selecionar(e.target.checked?[...participantes,p.id]:participantes.filter(id=>id!==p.id))}/> {p.nome} </label>)}{pessoas.isPending&&<p role="status">Carregando membros…</p>}{pessoas.error&&<p role="alert">{mensagem(pessoas.error)}</p>}</fieldset>
      <label className="campo">Descrição<textarea required maxLength={500} value={descricao} onChange={e=>descrever(e.target.value)}/><small>{descricao.length}/500</small></label>
      {(erro||envio.error)&&<p role="alert">{erro||mensagem(envio.error)}</p>}
      <Botao type="submit" variante="primario" carregando={envio.isPending}>Confirmar importação</Botao>
    </form>}<Botao disabled={envio.isPending} onClick={cancelar}>Cancelar importação</Botao>
  </section>;
}
