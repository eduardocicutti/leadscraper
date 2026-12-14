import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, FileText, ShieldCheck } from "lucide-react";
import { Botao } from "../../components/ui/Botao";
import { Painel } from "../../components/ui/Painel";
import { modoCorporativo, type Membro } from "../corporativo/servico";
import { SelecionarPasta } from "./SelecionarPasta";
import { obter, acesso, mensagem, linkGoogle, type Copia, type Pasta } from "./servico";
import "./templates.css";

type Modelo = { id: string; nome: string; disponivel: boolean };
type Destinatario = { membroId: string; permissao: string };
type Pedido = { solicitacaoId: string; projetoId: string; titulo: string; destinatarios: Destinatario[] };

function UsarModelo({ modelo, sair }: { modelo: Modelo; sair: () => void }) {
  const [pasta, escolher] = useState<Pasta | null>(null);
  const [titulo, renomear] = useState("");
  const [escolhidos, selecionar] = useState<Destinatario[]>([]);
  const [pedido, registrar] = useState<Pedido | null>(null);
  const cache = useQueryClient();
  const equipe = useQuery({
    queryKey: ["templates", "membros"],
    queryFn: () => obter<Membro[]>("membros"),
  });
  const criar = useMutation({
    mutationFn: async (entrada: Pedido) =>
      (await (await acesso("templates/" + modelo.id + "/copias", entrada)).json()) as Copia,
    onSuccess: () => cache.invalidateQueries({ queryKey: ["documentos", "copias"] }),
  });
  const pronto = criar.data;
  const urlDocumento = pronto ? linkGoogle(pronto.url) : undefined;

  function enviar() {
    if (!pasta || !titulo.trim() || criar.isPending) return;
    const entrada = pedido ?? {
      solicitacaoId: crypto.randomUUID(),
      projetoId: pasta.id,
      titulo: titulo.trim(),
      destinatarios: escolhidos,
    };
    registrar(entrada);
    criar.mutate(entrada);
  }

  return (
    <div className="templates-pagina">
      <header className="templates-cabecalho">
        <div>
          <h2>{modelo.nome}</h2>
          <p>Crie uma cópia do template em um projeto.</p>
        </div>
        <Botao icone={ArrowLeft} disabled={criar.isPending} onClick={sair}>
          Voltar aos templates
        </Botao>
      </header>

      <Painel titulo="Projeto da cópia" className="template-edicao">
        {pasta ? (
          <div className="template-projeto">
            <p><strong>{pasta.nome}</strong> · {pasta.empresaNome}</p>
            {!pedido && <Botao onClick={() => escolher(null)}>Trocar projeto</Botao>}
          </div>
        ) : (
          <SelecionarPasta escolher={(projeto) => {
            escolher(projeto);
            renomear(modelo.nome + " - " + projeto.nome);
          }} />
        )}
      </Painel>

      {pasta && (
        <Painel titulo="Detalhes da cópia" className="template-edicao">
          <form onSubmit={(evento) => { evento.preventDefault(); enviar(); }}>
            <fieldset disabled={Boolean(pedido)} className="template-campos">
              <label className="campo">
                Título da cópia
                <input required maxLength={180} value={titulo} onChange={(evento) => renomear(evento.target.value)} />
              </label>
              <fieldset className="template-membros">
                <legend>Compartilhar com membros</legend>
                {equipe.isPending && <p role="status">Carregando membros…</p>}
                {equipe.isError && (
                  <div className="template-projeto" role="alert">
                    <p>{mensagem(equipe.error)}</p>
                    <Botao onClick={() => void equipe.refetch()}>Consultar novamente</Botao>
                  </div>
                )}
                {equipe.data?.filter((membro) => membro.ativo).map((membro) => {
                  const destinatario = escolhidos.find((item) => item.membroId === membro.id);
                  return (
                    <div className="template-membro" key={membro.id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={Boolean(destinatario)}
                          onChange={(evento) => selecionar((anteriores) => evento.target.checked
                            ? [...anteriores, { membroId: membro.id, permissao: "leitura" }]
                            : anteriores.filter((item) => item.membroId !== membro.id))}
                        />
                        <span><strong>{membro.nome}</strong><small>{membro.email}</small></span>
                      </label>
                      {destinatario && (
                        <label className="campo">
                          <span className="sr-only">Permissão de {membro.nome}</span>
                          <select value={destinatario.permissao} onChange={(evento) =>
                            selecionar((anteriores) => anteriores.map((item) =>
                              item.membroId === membro.id ? { ...item, permissao: evento.target.value } : item,
                            ))}
                          >
                            <option value="leitura">Leitura</option>
                            <option value="comentario">Comentário</option>
                            <option value="edicao">Edição</option>
                          </select>
                        </label>
                      )}
                    </div>
                  );
                })}
              </fieldset>
            </fieldset>
            {(!pronto || pronto.estado === "parcial") && (
              <div className="acoes">
                <Botao type="submit" carregando={criar.isPending} variante="primario">
                  {pedido ? "Tentar novamente" : "Criar cópia no Google Docs"}
                </Botao>
              </div>
            )}
          </form>
          {criar.error && <p className="template-erro" role="alert">{mensagem(criar.error)}</p>}
          {pronto && (
            <div className="template-retorno">
              <p role="status">
                {pronto.estado === "parcial"
                  ? "A cópia foi criada. Há compartilhamentos pendentes."
                  : pronto.estado === "privado" ? "Cópia privada criada." : "Cópia compartilhada."}
              </p>
              <ul>
                {pronto.destinatarios.map((item) => (
                  <li key={item.membroId}>
                    {equipe.data?.find((membro) => membro.id === item.membroId)?.nome ?? item.membroId} · {item.estado}
                  </li>
                ))}
              </ul>
              {urlDocumento && (
                <a className="botao" href={urlDocumento} target="_blank" rel="noreferrer">
                  <ExternalLink size={18} aria-hidden="true" /> Abrir no Google Docs
                </a>
              )}
            </div>
          )}
        </Painel>
      )}
    </div>
  );
}

function ReconciliarPermissoes({ podeRevisar }: { podeRevisar: boolean }) {
  const sessao = useQuery({
    queryKey: ["templates", "sessao"],
    queryFn: () => obter<Membro>("sessao"),
    enabled: modoCorporativo && !podeRevisar,
  });
  const atualizar = useMutation({
    mutationFn: async (): Promise<{ revogados: number; pendentes: number }> =>
      (await acesso("templates/reconciliar", {})).json(),
  });
  if (!podeRevisar && sessao.data?.cargo !== "presidente" && sessao.data?.cargo !== "diretorComercialMarketing") return null;

  return (
    <section className="template-permissoes" aria-label="Acessos no Drive">
      <Botao icone={ShieldCheck} carregando={atualizar.isPending} onClick={() => atualizar.mutate()}>
        Revisar acessos no Drive
      </Botao>
      {atualizar.error && <p className="template-erro" role="alert">{mensagem(atualizar.error)}</p>}
      {atualizar.data && (
        <p role="status">{atualizar.data.revogados} acessos revogados · {atualizar.data.pendentes} pendentes</p>
      )}
    </section>
  );
}

export function Templates({ podeRevisar = false }: { podeRevisar?: boolean } = {}) {
  const [modelo, selecionar] = useState<Modelo | null>(null);
  const modelos = useQuery({
    queryKey: ["templates", "catalogo"],
    enabled: modoCorporativo,
    queryFn: () => obter<{ itens: Modelo[] }>("templates"),
  });

  if (modelo) return <UsarModelo modelo={modelo} sair={() => selecionar(null)} />;

  if (!modoCorporativo) {
    return (
      <Painel titulo="Templates na plataforma corporativa" icone={FileText} className="templates-disponibilidade">
        <p className="texto-secundario">
          Entre na plataforma corporativa com sua conta da Adapti para criar propostas comerciais e definições de requisitos no Google Docs.
        </p>
      </Painel>
    );
  }

  return (
    <div className="templates-pagina">
      <header className="templates-cabecalho">
        <div>
          <h2>Templates</h2>
          <p>Modelos para criar documentos no Google Docs.</p>
        </div>
        <ReconciliarPermissoes podeRevisar={podeRevisar} />
      </header>
      {modelos.isPending && <p className="aviso" role="status">Carregando templates…</p>}
      {modelos.error && (
        <div className="aviso template-projeto" role="alert">
          <p>{mensagem(modelos.error)}</p>
          <Botao onClick={() => void modelos.refetch()}>Tentar novamente</Botao>
        </div>
      )}
      {modelos.data?.itens.length === 0 && <p className="aviso">Nenhum template disponível.</p>}
      <div className="templates-grade">
        {modelos.data?.itens.map((item) => (
          <section className="painel template-cartao" key={item.id}>
            <h3><FileText size={19} aria-hidden="true" />{item.nome}</h3>
            {item.disponivel ? (
              <Botao variante="primario" aria-label={"Usar template " + item.nome}
                onClick={() => selecionar(item)}>Usar template</Botao>
            ) : (
              <p>Aguardando configuração do Drive do Comercial.</p>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
