import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Botao } from "../../components/ui/Botao";
import { Painel } from "../../components/ui/Painel";
import { consultar, enviar, motivo, type Membro } from "../corporativo/servico";
import { UNIDADES_FEDERATIVAS } from "../prospeccao/unidadesFederativas";
import { enviarAoAgente, lerVinculo, listar, SITUACOES, type Busca, type Dispositivo, type Resultado, type Vinculo } from "./servico";

import { SeletorMunicipio } from "../prospeccao/SeletorMunicipio";
import type { Municipio } from "../../services/prospeccao";

type Pareamento = { codigo: string; provaNavegador: string };

function Computador({ dispositivos, vinculo, salvar }: {
  dispositivos: Dispositivo[]; vinculo: Vinculo | null; salvar: (valor: Vinculo | null) => void;
}) {
  const [pareamento, definirPareamento] = useState<Pareamento | null>(null);
  const [erroLocal, definirErroLocal] = useState("");
  const dispositivo = dispositivos.find(item => item.id === vinculo?.dispositivoId);
  const gerar = useMutation({
    mutationFn: async (): Promise<Pareamento> => (await enviarAoAgente("pareamentos", {})).json(),
    onSuccess: valor => { definirErroLocal(""); definirPareamento(valor); },
  });
  const confirmar = useQuery({
    queryKey: ["confirmar-pareamento", pareamento?.codigo],
    enabled: Boolean(pareamento),
    queryFn: () => consultar<{ dispositivoId: string | null }>("agentes/pareamentos/" + encodeURIComponent(pareamento!.codigo)),
    retry: false, refetchInterval: consulta => consulta.state.error || consulta.state.data?.dispositivoId ? false : 2000,
    gcTime: 0,
  });
  const revogar = useMutation({
    mutationFn: () => enviar("agentes/dispositivos/" + dispositivo!.id, "DELETE"),
    onSuccess: () => salvar(null),
  });
  useEffect(() => {
    if (!confirmar.data?.dispositivoId || !pareamento) return;
    try { salvar({ dispositivoId: confirmar.data.dispositivoId, provaNavegador: pareamento.provaNavegador }); }
    catch { definirErroLocal("Permita o armazenamento neste navegador e gere outro código."); }
    definirPareamento(null);
  }, [confirmar.data, pareamento, salvar]);
  return <Painel titulo="Meu computador">
    {dispositivo && <p><strong>{dispositivo.nome}</strong> · {dispositivo.online ? "Online" : "Offline"}</p>}
    {!dispositivo && <p>Abra o Agente Local neste computador e informe o código gerado aqui.</p>}
    {pareamento && !confirmar.error && <p role="status">Código de pareamento <strong>{pareamento.codigo}</strong></p>}
    <div className="acoes-prospeccao">
      {!dispositivo && <Botao carregando={gerar.isPending} onClick={() => gerar.mutate()}>{pareamento ? "Gerar outro código" : "Gerar código"}</Botao>}
      {dispositivo && <Botao carregando={revogar.isPending} onClick={() => revogar.mutate()}>Revogar acesso deste computador</Botao>}
    </div>
    {(erroLocal || gerar.error || confirmar.error || revogar.error) && <p role="alert">{erroLocal || motivo(gerar.error ?? confirmar.error ?? revogar.error)}</p>}
  </Painel>;
}

function NovaBusca({ vinculo, atualizar }: { vinculo: Vinculo; atualizar: () => void }) {
  const [segmento, definirSegmento] = useState("");
  const [municipio, definirMunicipio] = useState<Municipio | null>(null);
  const [uf, definirUf] = useState("");
  const localidades = useQuery({queryKey:["municipios-agente",uf], enabled:Boolean(uf), queryFn:()=>listar<Municipio>("municipios?uf="+uf)});
  const [quantidade, definirQuantidade] = useState("25");
  const ultimoEnvio = useRef({ parametros: "", chave: "" });
  const criar = useMutation({
    mutationFn: async () => {
      const parametros = { segmento: segmento.trim(), municipio: municipio?.nome ?? "", uf, quantidade: Number(quantidade), ...vinculo };
      if (!parametros.segmento || !parametros.municipio) throw new Error("Preencha o segmento e o município.");
      const assinatura = JSON.stringify(parametros);
      if (ultimoEnvio.current.parametros !== assinatura) ultimoEnvio.current = { parametros: assinatura, chave: crypto.randomUUID() };
      await enviarAoAgente("buscas", { ...parametros, chaveEnvio: ultimoEnvio.current.chave });
    },
    onSuccess: () => { ultimoEnvio.current.parametros = ""; atualizar(); },
  });
  return <Painel titulo="Nova busca"><form onSubmit={evento => { evento.preventDefault(); criar.mutate(); }}>
    <label className="campo">Segmento<input required maxLength={120} value={segmento} onChange={evento => definirSegmento(evento.target.value)} /></label>
    <label className="campo">UF<select required value={uf} onChange={evento => { definirMunicipio(null); definirUf(evento.target.value); }}><option value="">Selecione</option>
      {UNIDADES_FEDERATIVAS.map(unidade => <option key={unidade.sigla} value={unidade.sigla}>{unidade.sigla}</option>)}
    </select></label>
    <SeletorMunicipio key={uf} municipios={localidades.data ?? []} selecionado={municipio} selecionar={definirMunicipio} desabilitado={!localidades.data} />
    {localidades.error && <p role="alert">{motivo(localidades.error)}</p>}
    <label className="campo">Quantidade<input required type="number" min={1} max={500} value={quantidade} onChange={evento => definirQuantidade(evento.target.value)} /></label>
    <Botao type="submit" variante="primario" carregando={criar.isPending}>Iniciar busca</Botao>
  </form>{criar.error && <p role="alert">{motivo(criar.error)}</p>}{criar.isSuccess && <p role="status">Busca enviada à fila.</p>}</Painel>;
}

function LinhaBusca({ busca, vinculo, atualizar }: { busca: Busca; vinculo: Vinculo | null; atualizar: () => void }) {
  const [aberta, definirAberta] = useState(false);
  const emAndamento = ["pendente", "executando", "cancelando"].includes(busca.situacao);
  const resultados = useQuery({
    queryKey: ["resultados-agente", busca.id], enabled: aberta,
    queryFn: () => listar<Resultado>(`buscas/${busca.id}/resultados`),
    refetchInterval: aberta && emAndamento ? 5000 : false,
  });
  const alterar = useMutation({
    mutationFn: (acao: "cancelar" | "retomar") => enviarAoAgente(`buscas/${busca.id}/${acao}`, acao === "retomar" ? { provaNavegador: vinculo?.provaNavegador } : {}),
    onSuccess: atualizar,
  });
  return <article className="linha-busca"><h3>{busca.segmento} · {busca.municipio}/{busca.uf}</h3>
    <p>{SITUACOES[busca.situacao]} · {busca.processados} de {busca.quantidade} processados · Falhas: {busca.falhas}</p>
    <div className="acoes-prospeccao">
      {["pendente", "executando"].includes(busca.situacao) && <Botao carregando={alterar.isPending} onClick={() => alterar.mutate("cancelar")}>Cancelar busca</Botao>}
      {vinculo?.dispositivoId === busca.dispositivoId && ["cancelada", "falha"].includes(busca.situacao) && <Botao carregando={alterar.isPending} onClick={() => alterar.mutate("retomar")}>Retomar busca</Botao>}
      <Botao aria-expanded={aberta} onClick={() => definirAberta(!aberta)}>{aberta ? "Ocultar resultados" : "Ver resultados"}</Botao>
    </div>
    {alterar.error && <p role="alert">{motivo(alterar.error)}</p>}
    {aberta && (resultados.isPending ? <p role="status">Carregando resultados…</p> : resultados.isError ? <p role="alert">{motivo(resultados.error)}</p> :
      resultados.data.length ? <ul>{resultados.data.map((item, indice) => <li key={indice}><strong>{item.nome}</strong> · {[item.cnpj, item.telefone, item.email, item.site, item.endereco, item.municipio, item.uf].filter(Boolean).join(" · ") || "Sem dados de contato"}</li>)}</ul> : <p>Nenhum resultado recebido.</p>)}
  </article>;
}

export function ProspeccaoCorporativa({ membro }: { membro: Membro }) {
  const chave = `prospeccao:${membro.organizationId}:${membro.id}`;
  const [vinculo, definirVinculo] = useState(() => lerVinculo(chave));
  const dispositivos = useQuery({ queryKey: ["dispositivos"], queryFn: () => listar<Dispositivo>("dispositivos"), refetchInterval: 5000 });
  const buscas = useQuery({ queryKey: ["buscas-agente"], queryFn: () => listar<Busca>("buscas"), refetchInterval: 4000 });
  const dispositivo = dispositivos.data?.find(item => item.id === vinculo?.dispositivoId);
  function salvar(valor: Vinculo | null) {
    if (valor) localStorage.setItem(chave, JSON.stringify(valor));
    else localStorage.removeItem(chave);
    definirVinculo(valor);
    void dispositivos.refetch();
  }
  return <div className="prospeccao-corporativa">
    <h2>Prospecção</h2>
    {dispositivos.isPending ? <p role="status">Verificando o computador…</p> : dispositivos.error ? <p role="alert">{motivo(dispositivos.error)}</p> :
      <Computador dispositivos={dispositivos.data ?? []} vinculo={vinculo} salvar={salvar} />}
    {vinculo && dispositivo && <NovaBusca vinculo={vinculo} atualizar={() => void buscas.refetch()} />}
    <Painel titulo="Minhas buscas">{buscas.isPending ? <p role="status">Carregando buscas…</p> : buscas.isError ? <p role="alert">{motivo(buscas.error)}</p> :
      buscas.data.length ? buscas.data.map(busca => <LinhaBusca key={busca.id} busca={busca} vinculo={dispositivo ? vinculo : null} atualizar={() => void buscas.refetch()} />) : <p>Você ainda não iniciou uma busca.</p>}</Painel>
  </div>;
}
