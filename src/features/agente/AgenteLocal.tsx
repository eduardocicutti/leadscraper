import { Monitor, RefreshCw, Database, Activity } from "lucide-react";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { api } from "../../api";
import { useConexaoLocal } from "../../services/conexao";
import { useAppStore } from "../../store";
import { API_URL } from "../../config/produto";
import { Botao } from "../../components/ui/Botao";
import { Painel } from "../../components/ui/Painel";
import { StatusBar } from "../../components/StatusBar";
import "../../components/ui/suporte-local.css";

type Diagnostico = {
  estado: "desconectado" | "conectado" | "aguardando" | "revogado"; dispositivoId: string | null;
  nome: string | null; versaoProtocolo: number; pendentes: number; erro: string | null;
};
const ROTA = "/api/v1/agente-local";
const ESTADOS = {
  desconectado: "Desconectado", conectado: "Conectado", aguardando: "Aguardando conexão", revogado: "Acesso revogado",
};
function mensagemErro(falha: unknown) {
  const detalhe = isAxiosError(falha) ? falha.response?.data?.message ?? falha.response?.data?.detail : null;
  return typeof detalhe === "string" ? detalhe : "Não foi possível comunicar com o agente deste computador.";
}

function PareamentoLocal() {
  const [codigo, definirCodigo] = useState("");
  const [nome, definirNome] = useState("");
  const diagnostico = useQuery({
    queryKey: ["diagnostico-agente"], queryFn: async () => (await api.get<Diagnostico>(ROTA)).data,
    refetchInterval: 5000, retry: false,
  });
  const alterar = useMutation({
    mutationFn: (acao: "parear" | "desconectar") => api.post(ROTA + "/" + acao, acao === "parear" ? { codigo: codigo.trim(), nome: nome.trim() } : undefined),
    onSuccess: () => { definirCodigo(""); void diagnostico.refetch(); },
  });
  const agente = diagnostico.data;
  return <Painel titulo="Vínculo com a Plataforma Comercial" icone={Monitor}>
    {diagnostico.isPending ? <p role="status">Verificando agente…</p> : diagnostico.error ? (
      <div className="suporte-local-aviso" role="alert">
        <p>{mensagemErro(diagnostico.error)}</p>
        <Botao icone={RefreshCw} carregando={diagnostico.isFetching} onClick={() => void diagnostico.refetch()}>
          Consultar vínculo
        </Botao>
      </div>
    ) : agente && <>
      <p className="suporte-local-linha">
        <strong className="suporte-local-status" data-estado={agente.estado}>{ESTADOS[agente.estado]}</strong>
        {agente.nome && <span>{agente.nome}</span>}
      </p>
      {agente.erro && <p role="status">{agente.erro}</p>}
      {agente.dispositivoId && agente.estado !== "revogado" ? <>
        <p>Lotes a enviar: {agente.pendentes}</p>
        <Botao carregando={alterar.isPending} onClick={() => alterar.mutate("desconectar")}>Desconectar da plataforma</Botao>
      </> : <form className="suporte-local-formulario" onSubmit={evento => { evento.preventDefault(); alterar.mutate("parear"); }}>
        <p>Na plataforma corporativa, abra Prospecção e gere um código de pareamento.</p>
        <label className="campo">Nome deste computador<input required maxLength={80} value={nome} onChange={evento => definirNome(evento.target.value)} /></label>
        <label className="campo">Código de pareamento<input required autoComplete="off" spellCheck={false} value={codigo} onChange={evento => definirCodigo(evento.target.value)} /></label>
        <Botao type="submit" variante="primario" carregando={alterar.isPending}>Conectar à plataforma</Botao>
      </form>}
    </>}
    {alterar.error && <p role="alert">{mensagemErro(alterar.error)}</p>}
  </Painel>;
}

export function AgenteLocal() {
  const conexao = useConexaoLocal();
  const status = useAppStore((estado) => estado.status);
  const leads = useAppStore((estado) => estado.leads);
  const navegar = useAppStore((estado) => estado.setActiveView);
  return (
    <div className="grade-configuracoes diagnostico-local">
      <PareamentoLocal />
      <Painel titulo="Conexão local" icone={Monitor}>
        <span className="suporte-local-status" data-estado={conexao.data?.db_ready ? "conectado" : "aguardando"}>
          {conexao.isPending
            ? "Verificando"
            : conexao.isError
              ? "Sem conexão"
              : conexao.data?.db_ready
                ? "Backend conectado"
                : "Banco indisponível"}
        </span>
        <p className="caminho-tecnico">{API_URL}</p>
        <Botao
          icone={RefreshCw}
          carregando={conexao.isFetching}
          onClick={() => void conexao.refetch()}
        >
          Testar conexão
        </Botao>
      </Painel>
      <Painel titulo="Execução atual" icone={Activity}>
        {status === "idle" ? (
          <p className="texto-secundario">
            Nenhuma extração acompanhada nesta sessão.
          </p>
        ) : (
          <StatusBar />
        )}
        <p>{leads.length} leads nos resultados da sessão</p>
        <Botao onClick={() => navegar("search")}>Abrir prospecção</Botao>
      </Painel>
      <Painel titulo="Dados do dispositivo" icone={Database}>
        <Botao onClick={() => navegar("about")}>Ver diagnóstico e backup</Botao>
      </Painel>
    </div>
  );
}
