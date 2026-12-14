import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {CloudUpload} from "lucide-react";
import {Botao} from "../../components/ui/Botao";
import {CriarProjeto} from "../crm/Projetos";
import {SelecionarPasta} from "./SelecionarPasta";
import {ModalComercial} from "../../components/ui/Comercial";
import {acesso, obter, lerArquivo, mensagem, type Pessoa, type Pasta, type Arquivo} from "./servico";

export function ImportarDocumento({pastaInicial, anterior, editar=false, concluir, cancelar}:{
  pastaInicial:Pasta|null; anterior?:Arquivo|null; editar?:boolean; concluir:()=>void; cancelar:()=>void;
}) {
  const [pasta, escolher] = useState(pastaInicial);
  const [novo, criar] = useState(false);
  const [arquivo, definirArquivo] = useState<File|null>(null);
  const [erro, avisar] = useState("");
  const [arrastando, arrastar] = useState(false);
  const [participantes, selecionar] = useState<string[]>(anterior?.participantes.map(p=>p.id) ?? []);
  const [nome, nomear] = useState(anterior?.nomeExibido || anterior?.nomeOriginal || "");
  const [descricao, descrever] = useState(anterior?.descricao ?? "");
  const [chave, definirChave] = useState(()=>crypto.randomUUID());
  const cache = useQueryClient();
  const pessoas = useQuery({queryKey:["documentos","participantes"],queryFn:()=>obter<Pessoa[]>("documentos/participantes")});
  const membros = new Map([...(anterior?.participantes ?? []), ...(pessoas.data ?? [])].map(p=>[p.id,p]));
  const envio = useMutation({mutationFn:async(campos:FormData)=>{
    if (!pasta || !participantes.length || !descricao.trim()) throw new Error("Preencha a descrição e selecione pelo menos um membro.");
    const metadados = {nomeExibido:nome.trim() || arquivo?.name || anterior?.nomeOriginal, tipoDocumento:String(campos.get("tipo")).trim(), descricao:descricao.trim(), participantes};
    if (!metadados.tipoDocumento) throw new Error("Informe a categoria.");
    if (editar && anterior) {
      await acesso("documentos/arquivos/"+anterior.id, {...metadados, revisaoMetadados:anterior.revisaoMetadados}, "PATCH");
      return;
    }
    if (!arquivo) throw new Error("Selecione um PDF ou DOCX.");
    const servicoPrestado = pasta.servicoPrestado || String(campos.get("servico")??"").trim();
    const ano = pasta.ano || Number(campos.get("ano"));
    if (!servicoPrestado || !ano) throw new Error("Informe o serviço prestado e o ano.");
    await acesso("documentos/projetos/"+pasta.id+"/arquivos", {
      ...metadados, nomeOriginal:arquivo.name, conteudoBase64:await lerArquivo(arquivo),
      chaveEnvio:chave, servicoPrestado, ano, ...(anterior ? {substituiId:anterior.id} : {}),
    });
  },onSuccess:async()=>{
    await cache.invalidateQueries({queryKey:["documentos"]});
    concluir();
  }});

  function receberArquivo(item:File|undefined) {
    if (!item || envio.isPending) return;
    if (!/\.(pdf|docx)$/i.test(item.name) || !item.size || item.size>8*1024*1024) {
      avisar("Escolha um PDF ou DOCX válido de até 8 MB.");
      return;
    }
    avisar("");
    definirArquivo(item);
    definirChave(crypto.randomUUID());
  }

  const titulo = editar ? "Editar documento" : anterior ? "Enviar nova versão" : "Novo documento";
  return <ModalComercial titulo={titulo} fechar={cancelar} ocupado={envio.isPending} filhos={<>
    {!pasta ? <div className="doc-form">
      <SelecionarPasta somenteEditaveis escolher={p=>{escolher(p); criar(false);}}/>
      {novo ? <CriarProjeto concluir={()=>criar(false)} aoCriar={p=>{escolher(p); criar(false);}}/> : <Botao onClick={()=>criar(true)}>Novo projeto</Botao>}
    </div> : <form className="doc-form" onSubmit={evento=>{
      evento.preventDefault();
      if (!envio.isPending) {avisar(""); envio.mutate(new FormData(evento.currentTarget));}
    }}>
      <fieldset disabled={envio.isPending} className="doc-form">
        <div className="doc-projeto"><div><strong>{pasta.nome}</strong><small>{pasta.empresaNome}</small></div>
          {!pastaInicial && <Botao onClick={()=>escolher(null)}>Trocar projeto</Botao>}
        </div>
        {!editar && (!pasta.servicoPrestado || !pasta.ano) && <div className="doc-duas-colunas">
          {!pasta.servicoPrestado && <label className="campo">Serviço prestado<input name="servico" required maxLength={160}/></label>}
          {!pasta.ano && <label className="campo">Ano<input name="ano" required type="number" min="1900" max="9999" defaultValue={new Date().getFullYear()}/></label>}
        </div>}
        <label className="campo">Nome do documento<input name="nome" value={nome} onChange={e=>nomear(e.target.value)} maxLength={240} placeholder={arquivo?.name || "Ex. Proposta comercial"}/></label>
        <label className="campo">Categoria<input name="tipo" defaultValue={anterior?.tipoDocumento} required maxLength={120} placeholder="Ex. Proposta comercial"/></label>
        <label className="campo">Descrição<textarea required maxLength={500} rows={3} value={descricao} onChange={e=>descrever(e.target.value)}/><small>{descricao.length}/500</small></label>
        <fieldset className="doc-membros"><legend>Membros envolvidos</legend>
          {pessoas.isPending && <span role="status">Carregando membros…</span>}
          {pessoas.error && <p role="alert">{mensagem(pessoas.error)}</p>}
          {pessoas.data?.length===0 && <p>Cadastre um membro para continuar.</p>}
          {Array.from(membros.values()).map(p=><label key={p.id}><input type="checkbox" checked={participantes.includes(p.id)}
            onChange={e=>selecionar(e.target.checked ? [...participantes,p.id] : participantes.filter(id=>id!==p.id))}/> {p.nome}</label>)}
        </fieldset>
        {!editar && <>
          <label className="doc-upload" data-arrastando={arrastando} onDragOver={evento=>{evento.preventDefault(); arrastar(true);}}
            onDragLeave={()=>arrastar(false)} onDrop={evento=>{evento.preventDefault(); arrastar(false); receberArquivo(evento.dataTransfer.files[0]);}}>
            <input type="file" accept=".pdf,.docx" aria-label={arquivo ? "Substituir arquivo" : "Selecionar arquivo"}
              onChange={e=>{receberArquivo(e.target.files?.[0]); e.target.value="";}}/>
            <CloudUpload size={26} aria-hidden="true"/>
            <strong>{arquivo ? arquivo.name : "Arraste um arquivo ou clique para selecionar"}</strong>
            <small>{arquivo ? arquivo.name.split(".").pop()?.toUpperCase()+" · "+new Intl.NumberFormat("pt-BR",{maximumFractionDigits:1}).format(arquivo.size/1024)+" KB · Clique para substituir" : "PDF ou DOCX · Até 8 MB"}</small>
          </label>
          {arquivo && <Botao onClick={()=>{definirArquivo(null); avisar("");}}>Remover arquivo</Botao>}
        </>}
      </fieldset>
      {(erro || envio.error) && <p role="alert">{erro || mensagem(envio.error)}</p>}
      {envio.isPending && <p role="status">{editar ? "Salvando alterações…" : "Enviando arquivo…"}</p>}
      <footer><Botao disabled={envio.isPending} onClick={cancelar}>Cancelar</Botao><Botao type="submit" variante="primario" carregando={envio.isPending}>{editar ? "Salvar alterações" : "Salvar documento"}</Botao></footer>
    </form>}
  </>}/>;
}
