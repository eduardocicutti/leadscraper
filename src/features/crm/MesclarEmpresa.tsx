import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Botao } from "../../components/ui/Botao";
import { consultarCrm, ehEmpresa, mensagemErroCrm, salvarCrm, validarPaginaCrm, type Empresa } from "../../services/crm";

const campos = {nome:"Nome",cnpj:"CNPJ",segmento:"Segmento",cidade:"Cidade",uf:"UF",site:"Site",urlMaps:"Origem no Maps",responsavel:"Responsável"};
type Campo = keyof typeof campos;
function ehMesclagem(valor:unknown): valor is {empresaId:string;origemId:string} {
  return typeof valor==="object" && valor!==null && "empresaId" in valor && "origemId" in valor && typeof valor.empresaId==="string" && typeof valor.origemId==="string";
}
export function EscolherEmpresa({valor, selecionar, excluir}: {valor:Empresa|null;selecionar:(empresa:Empresa|null)=>void;excluir?:string}) {
  const [busca, definirBusca]=useState("");
  const empresas=useQuery({queryKey:["crm","selecionar",busca],queryFn:()=>consultarCrm("empresas",validarPaginaCrm(ehEmpresa),{busca,tamanho:25}),enabled:!!busca.trim()&&!valor});
  return <div>{valor?<div className="acoes"><strong>{valor.nome}</strong><Botao onClick={()=>selecionar(null)}>Alterar empresa</Botao></div>:<>
  <label className="campo">Buscar empresa<input type="search" value={busca} onChange={e=>definirBusca(e.target.value)}/></label>
  {empresas.isFetching && <p role="status">Buscando empresas…</p>}
  {empresas.error && <p role="alert">{mensagemErroCrm(empresas.error)}</p>}
  {empresas.data && <div className="acoes">{empresas.data.itens.filter(item=>item.id!==excluir).map(item=><Botao key={item.id} onClick={()=>selecionar(item)}>{item.nome} · {item.cidade||item.cnpj||item.responsavel}</Botao>)}{!empresas.data.itens.filter(item=>item.id!==excluir).length&&<p>Nenhuma empresa encontrada.</p>}</div>}</>}</div>;
}
export function MesclarEmpresa({destino, atualizar}:{destino:Empresa;atualizar:()=>void}) {
  const [aberto, abrir]=useState(false);
  const [origem, escolher]=useState<Empresa|null>(null);
  const [camposDaOrigem, definirCampos]=useState<Campo[]>([]);
  const cache=useQueryClient();
  const mesclar=useMutation({mutationFn:async()=>{
    if (!origem) return;
    await salvarCrm(`empresas/${destino.id}/mesclar`,ehMesclagem,{origemId:origem.id,versaoOrigem:origem.version,versaoDestino:destino.version,camposDaOrigem});
  },onSuccess:async()=>{escolher(null); abrir(false); await cache.invalidateQueries({queryKey:["crm"]}); atualizar();}});
  if(!aberto) return <div><Botao onClick={()=>{abrir(true);mesclar.reset();}}>Mesclar com outro cadastro</Botao>{mesclar.isSuccess&&<p role="status">Cadastros mesclados.</p>}</div>;
  return <section className="painel crm-formulario"><h2>Mesclar em {destino.nome}</h2><p>Escolha a empresa de origem. Seus vínculos passarão para este cadastro.</p>
    <EscolherEmpresa valor={origem} selecionar={empresa=>{escolher(empresa);definirCampos([]);}} excluir={destino.id}/>
    {origem&&<fieldset><legend>Valores que serão mantidos</legend>{(Object.keys(campos) as Campo[]).map(campo=><label className="campo" key={campo}>{campos[campo]}<select value={camposDaOrigem.includes(campo)?"origem":"destino"} onChange={e=>definirCampos(lista=>e.target.value==="origem"?[...lista,campo]:lista.filter(x=>x!==campo))}><option value="destino">Atual · {destino[campo]||"Em branco"}</option><option value="origem">Origem · {origem[campo]||"Em branco"}</option></select></label>)}</fieldset>}
    {mesclar.error&&<p role="alert">{mensagemErroCrm(mesclar.error)}</p>}
    <div className="acoes"><Botao disabled={!origem} carregando={mesclar.isPending} onClick={()=>mesclar.mutate()}>Confirmar mesclagem</Botao><Botao disabled={mesclar.isPending} onClick={()=>abrir(false)}>Cancelar</Botao></div>
  </section>;
}
