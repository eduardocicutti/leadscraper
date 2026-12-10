import { ProspeccaoCorporativa } from "../agente/ProspeccaoCorporativa";
import { Documentos } from "../documentos/Documentos";
import { Templates } from "../documentos/Templates";
import { Pipeline } from "../crm/Pipeline";
import { Projetos } from "../crm/Projetos";
import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { cliente, consultar, enviar, motivo, padrao, requisicao, type Membro, type Preferencias } from "./servico";
import { Botao } from "../../components/ui/Botao";
import { LogoAdapti } from "../../components/ui/LogoAdapti";
import { QuadroEquipe } from "./QuadroEquipe";
import { Equipe } from "./Equipe";
import "./corporativo.css";

function Perfil({membro, atualizar}: {membro:Membro; atualizar:()=>Promise<unknown>}) {
  const [nome, definirNome] = useState(membro.nome);
  const [preferencias, definirPreferencias] = useState<Preferencias>({...padrao,...membro.preferencias});
  const [foto, definirFoto] = useState<File|null>(null);
  const [urlFoto, definirUrlFoto] = useState("");
  const imagem = useQuery({queryKey:["foto",membro.id], enabled:membro.temFoto, queryFn:async()=> (await requisicao("perfil/foto")).blob()});
  useEffect(()=> {
    if (!imagem.data) return;
    const url = URL.createObjectURL(imagem.data); definirUrlFoto(url);
    return ()=>URL.revokeObjectURL(url);
  },[imagem.data]);
  const salvar = useMutation({mutationFn: async()=>{
    if (foto && foto.size > 2*1024*1024) throw new Error("A foto deve ter até 2 MB.");
    await enviar("perfil","PATCH",{nome,preferencias});
    if(foto) {await requisicao("perfil/foto",{method:"PUT",body:foto,headers:{"Content-Type":foto.type}}); definirFoto(null); await imagem.refetch();}
    await atualizar();
  }});
  return <form className="painel formulario-corporativo" onSubmit={e=>{e.preventDefault();salvar.mutate();}}>
    <h2>Meu perfil</h2><p>{membro.email}</p>
    {urlFoto && <img className="foto-perfil" src={urlFoto} alt="Foto do perfil"/>}
    {imagem.error && <p role="alert">{motivo(imagem.error)}</p>}
    <label>Nome<input required maxLength={120} value={nome} onChange={e=>definirNome(e.target.value)}/></label>
    <label>Foto (até 2 MB)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>definirFoto(e.target.files?.[0]??null)}/></label>
    <label>Tema<select value={preferencias.tema} onChange={e=>definirPreferencias({...preferencias,tema:e.target.value==="claro"?"claro":"escuro"})}><option value="escuro">Escuro</option><option value="claro">Claro</option></select></label>
    <label>Densidade<select value={preferencias.densidade} onChange={e=>definirPreferencias({...preferencias,densidade:e.target.value==="compacta"?"compacta":"confortavel"})}><option value="confortavel">Confortável</option><option value="compacta">Compacta</option></select></label>
    <label>Fonte ({preferencias.escalaFonte}%)<input type="range" min="100" max="125" value={preferencias.escalaFonte} onChange={e=>definirPreferencias({...preferencias,escalaFonte:Number(e.target.value)})}/></label>
    <Botao type="submit" carregando={salvar.isPending}>Salvar perfil</Botao>
    {salvar.error && <p role="alert">{motivo(salvar.error)}</p>}{salvar.isSuccess && <p role="status">Perfil salvo.</p>}
  </form>;
}
function Area({usuario}:{usuario:string}) {
  const [pagina, navegar] = useState("Atividades");
  const sessao = useQuery({queryKey:["membro",usuario],queryFn:()=>consultar<Membro>("sessao"), retry:false, refetchInterval:30000});
  const membro = sessao.data;
  useEffect(()=>{
    const raiz=document.documentElement;
    const preferencias={...padrao,...membro?.preferencias};
    raiz.dataset.tema=preferencias.tema; raiz.dataset.densidade=preferencias.densidade; raiz.style.fontSize=preferencias.escalaFonte+"%";
    return ()=>{delete raiz.dataset.tema; delete raiz.dataset.densidade; raiz.style.removeProperty("font-size");};
  },[membro]);
  const sair=useMutation({mutationFn:async()=>{const resultado=await cliente?.auth.signOut({scope:"local"});if(resultado?.error) throw resultado.error;}});
  return <main className="area-corporativa"><header><div className="marca-corporativa"><LogoAdapti/><h1>Plataforma Comercial</h1></div><Botao onClick={()=>sair.mutate()}>Sair</Botao></header>
    {sair.error && <p role="alert">{motivo(sair.error)}</p>}
    {sessao.isPending?<p role="status">Verificando acesso…</p>:sessao.isError?<div role="alert">{motivo(sessao.error)} <Botao onClick={()=>void sessao.refetch()}>Tentar novamente</Botao></div>:membro && <>
    <nav aria-label="Navegação comercial">{["Atividades","Prospecção","Oportunidades","Projetos","Documentos","Templates","Equipe","Meu perfil"].map(item=><Botao key={item} aria-current={pagina===item?"page":undefined} variante={pagina===item?"primario":"secundario"} onClick={()=>navegar(item)}>{item}</Botao>)}</nav>
    {pagina==="Prospecção"?<ProspeccaoCorporativa membro={membro}/>:pagina==="Documentos"?<Documentos/>:pagina==="Templates"?<Templates podeRevisar={membro.cargo==="presidente"||membro.cargo==="diretorComercialMarketing"}/>:pagina==="Oportunidades"?<Pipeline/>:pagina==="Projetos"?<Projetos/>:pagina==="Meu perfil"?<Perfil membro={membro} atualizar={()=>sessao.refetch()}/>:pagina==="Equipe"?<Equipe membro={membro}/>:<QuadroEquipe membro={membro}/>}</>}
  </main>;
}
function SessaoIsolada({usuario}:{usuario:string}) {
  const [consultas] = useState(()=>new QueryClient());
  useEffect(()=>()=>consultas.clear(),[consultas]);
  return <QueryClientProvider client={consultas}><Area usuario={usuario}/></QueryClientProvider>;
}
export function Corporativo() {
  const [usuario, definirUsuario] = useState<string|null|undefined>(undefined);
  const [erro, definirErro] = useState("");
  useEffect(()=> {
    if(!cliente) return;
    const {data} = cliente.auth.onAuthStateChange((_evento,sessao)=>definirUsuario(sessao?.user.id??null));
    return ()=>data.subscription.unsubscribe();
  },[]);
  const login=useMutation({mutationFn:async()=>{
    const resultado=await cliente?.auth.signInWithOAuth({provider:"google",options:{redirectTo:window.location.origin+window.location.pathname}});
    if(resultado?.error) throw resultado.error;
  },onError:e=>definirErro(motivo(e))});
  if(usuario) return <SessaoIsolada key={usuario} usuario={usuario}/>;
  return <main className="acesso-corporativo"><section className="painel"><LogoAdapti/><h1>Plataforma Comercial</h1>
    {!cliente?<p role="alert">A configuração de acesso corporativo está incompleta.</p>:usuario===undefined?<p role="status">Carregando sessão…</p>:<><p>Entre com sua conta da Adapti para acessar as atividades da equipe.</p><Botao variante="primario" carregando={login.isPending} onClick={()=>login.mutate()}>Entrar com Google</Botao></>}
    {erro && <p role="alert">{erro}</p>}</section></main>;
}
