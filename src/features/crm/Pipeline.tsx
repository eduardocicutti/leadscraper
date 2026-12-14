import { useMemo, useState, type DragEvent, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronDown, CircleDollarSign, GripVertical, Plus, Search, UserRound } from "lucide-react";
import { Botao } from "../../components/ui/Botao";
import { IndicadoresComerciais, ModalComercial, ModosComerciais } from "../../components/ui/Comercial";
import { mensagemErroCrm, type Empresa } from "../../services/crm";
import { modoCorporativo, motivo } from "../corporativo/servico";
import { EmpresaFluxo, ResponsavelFluxo, type EmpresaNegociacao } from "./CamposFluxo";
import { etapas, ehOportunidade, gravar, listarCarteira, rotuloEtapa, type Etapa, type Oportunidade } from "./pipelineServico";
import { CriarProjeto } from "./Projetos";
import { formatarDataCivil } from "./formatarDatasCrm";
import "./pipeline.css";

const chaveCarteira = ["crm", "pipeline", "carteira"] as const;
const etapasQuadro = ["contato", "diagnostico", "proposta", "negociacao", "ganho"] as const;
const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dataCarteira = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

const encerrada = (etapa: Etapa) => etapa === "ganho" || etapa === "perdido";
const exigeValor = (etapa: Etapa) => etapa === "proposta" || etapa === "negociacao" || etapa === "ganho";
const podeMover = (item: Oportunidade) => item.podeEditar !== false && !(modoCorporativo && encerrada(item.etapa));
const erroComercial = (erro: unknown) => modoCorporativo ? motivo(erro) : mensagemErroCrm(erro);
const normalizarBusca = (valor: string) => valor.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR").trim();

function dataCriacao(item: Oportunidade): string | null {
  const instante = item.createdAt ? Date.parse(item.createdAt) : NaN;
  return Number.isFinite(instante) ? dataCarteira.format(instante) : null;
}

function dataExibida(item: Oportunidade) {
  return formatarDataCivil(item.dataFechamento || dataCriacao(item));
}

function valorExibido(item: Oportunidade) {
  return item.valorCentavos == null ? "—" : moeda.format(item.valorCentavos / 100);
}

function totalValores(itens: Oportunidade[]) {
  const total = itens.reduce((soma, item) => soma + (item.valorCentavos ?? 0), 0);
  return itens.some(item => item.valorCentavos != null) ? moeda.format(total / 100) : "—";
}

export function Paginacao({ pagina, total, mudar }: { pagina: number; total: number; mudar: (pagina: number) => void }) {
  if (total <= 25 && pagina === 1) return null;
  return <nav className="acoes" aria-label="Paginação">
    <Botao disabled={pagina <= 1} onClick={() => mudar(pagina - 1)}>Anterior</Botao>
    <span>Página {pagina}</span>
    <Botao disabled={pagina * 25 >= total} onClick={() => mudar(pagina + 1)}>Próxima</Botao>
  </nav>;
}

export function CriarOportunidade({ empresaInicial, versaoLead, concluir, modal = false }: {
  empresaInicial?: Empresa;
  versaoLead?: number;
  concluir: () => void;
  modal?: boolean;
}) {
  const [empresa, selecionar] = useState<EmpresaNegociacao | null>(empresaInicial ?? null);
  const [titulo, definirTitulo] = useState("");
  const [responsavel, definirResponsavel] = useState(empresaInicial?.responsavel ?? "");
  const cache = useQueryClient();
  const salvar = useMutation({
    mutationFn: () => gravar("oportunidades", { empresaId: empresa?.id, titulo: titulo.trim(), responsavel: responsavel.trim(), versaoLead }),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ["crm"] });
      concluir();
    },
  });
  const cabecalho = versaoLead ? "Converter lead em oportunidade" : "Nova oportunidade";
  const formulario = <form className={modal ? "pipeline-form" : "painel crm-formulario"} onSubmit={evento => {
    evento.preventDefault();
    if (empresa && titulo.trim() && responsavel.trim() && !salvar.isPending) salvar.mutate();
  }}>
    {!modal && <h2>{cabecalho}</h2>}
    {empresaInicial ? <p>{empresaInicial.nome}</p> : <EmpresaFluxo escolher={item => {
      selecionar(item);
      if (item?.responsavel) definirResponsavel(item.responsavel);
    }}/>}
    <label className="campo">Negociação<input required maxLength={150} value={titulo} onChange={evento => definirTitulo(evento.target.value)}/></label>
    <ResponsavelFluxo valor={responsavel} mudar={definirResponsavel}/>
    {salvar.error && <p className="pipeline-erro" role="alert">{erroComercial(salvar.error)}</p>}
    <div className="acoes">
      <Botao type="submit" variante="primario" carregando={salvar.isPending} disabled={!empresa || !titulo.trim() || !responsavel.trim()}>Criar oportunidade</Botao>
      <Botao onClick={concluir} disabled={salvar.isPending}>Cancelar</Botao>
    </div>
  </form>;
  return modal ? <ModalComercial titulo={cabecalho} filhos={formulario} fechar={concluir} ocupado={salvar.isPending}/> : formulario;
}

function lerValor(valor: string) {
  if (!valor.trim()) return null;
  const [inteiro, fracao = ""] = valor.trim().split(/[.,]/);
  return Number(inteiro + fracao.padEnd(2, "0"));
}

function EditarOportunidade({ item, destino, fechar, abrirEmpresa }: {
  item: Oportunidade;
  destino?: Etapa;
  fechar: () => void;
  abrirEmpresa?: (id: string) => void;
}) {
  const cache = useQueryClient();
  const [editando, editar] = useState(destino !== undefined);
  const [entrega, definirEntrega] = useState(false);
  const [etapa, definirEtapa] = useState<Etapa>(destino ?? item.etapa);
  const [valor, definirValor] = useState(item.valorCentavos == null ? "" :
    Math.floor(item.valorCentavos / 100) + "," + String(item.valorCentavos % 100).padStart(2, "0"));
  const [data, definirData] = useState(item.dataFechamento ?? "");
  const [motivoPerda, definirMotivo] = useState(item.motivoPerda ?? "");
  const [erroCampos, definirErroCampos] = useState("");
  const verValor = item.acessoDireto !== false;
  const salvar = useMutation({
    mutationFn: () => gravar("oportunidades/" + item.id, {
      version: item.version,
      etapa,
      ...(verValor ? { valorCentavos: lerValor(valor) } : {}),
      dataFechamento: encerrada(etapa) ? data : null,
      motivoPerda: etapa === "perdido" ? motivoPerda.trim() : "",
    }, "PATCH"),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ["crm"] });
      fechar();
    },
  });

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (salvar.isPending || !podeMover(item)) return;
    const centavos = lerValor(valor);
    if (verValor && exigeValor(etapa) && centavos === null) {
      definirErroCampos("Informe o valor da oportunidade.");
      return;
    }
    if (verValor && centavos !== null && (!/^\d+(?:[.,]\d{1,2})?$/.test(valor.trim()) || !Number.isSafeInteger(centavos))) {
      definirErroCampos("Informe um valor em reais com até duas casas decimais.");
      return;
    }
    if (etapa === "perdido" && !motivoPerda.trim()) {
      definirErroCampos("Informe o motivo da perda.");
      return;
    }
    definirErroCampos("");
    salvar.mutate();
  }

  const mudandoEtapa = etapa !== item.etapa;
  const acao = !mudandoEtapa ? "Salvar alterações" : etapa === "ganho" ? "Confirmar ganho" :
    etapa === "perdido" ? "Confirmar perda" : "Mover oportunidade";
  const formulario = <form className="pipeline-form" onSubmit={enviar}>
    <p className="pipeline-metadado">{item.empresaNome} · Etapa atual: {etapas[item.etapa]}</p>
    <label className="campo">Etapa<select aria-label="Etapa" value={etapa} onChange={evento => {
      if (rotuloEtapa(evento.target.value)) definirEtapa(evento.target.value);
    }}>
      {Object.entries(etapas).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
    </select></label>
    {verValor && <label className="campo">Valor em reais
      <input inputMode="decimal" maxLength={17} required={exigeValor(etapa)} value={valor} onChange={evento => definirValor(evento.target.value)}/>
    </label>}
    {encerrada(etapa) && <>
      {mudandoEtapa && modoCorporativo && <p className="pipeline-aviso">O encerramento é definitivo.</p>}
      <label className="campo">Data de fechamento<input required type="date" value={data} onChange={evento => definirData(evento.target.value)}/></label>
    </>}
    {etapa === "perdido" && <label className="campo">Motivo da perda
      <textarea required maxLength={1000} value={motivoPerda} onChange={evento => definirMotivo(evento.target.value)}/>
    </label>}
    {(erroCampos || salvar.error) && <p className="pipeline-erro" role="alert">{erroCampos || erroComercial(salvar.error)}</p>}
    <div className="acoes">
      <Botao type="submit" variante="primario" carregando={salvar.isPending}>{acao}</Botao>
      <Botao onClick={fechar} disabled={salvar.isPending}>Cancelar</Botao>
    </div>
  </form>;

  const detalhes = <div className="pipeline-form">
    <p>{item.empresaNome}</p>
    <dl className="pipeline-detalhes">
      <div><dt>Etapa</dt><dd><EtiquetaEtapa etapa={item.etapa}/></dd></div>
      <div><dt>Responsável</dt><dd>{item.responsavel}</dd></div>
      <div><dt>Valor</dt><dd>{verValor ? valorExibido(item) : "Acesso restrito"}</dd></div>
      <div><dt>Criação</dt><dd>{formatarDataCivil(dataCriacao(item))}</dd></div>
      {item.dataFechamento && <div><dt>Fechamento</dt><dd>{dataExibida(item)}</dd></div>}
      {item.motivoPerda && <div><dt>Motivo da perda</dt><dd>{item.motivoPerda}</dd></div>}
    </dl>
    <div className="acoes">
      {podeMover(item) && <Botao variante="primario" onClick={() => editar(true)}>Editar negociação</Botao>}
      {item.etapa === "ganho" && item.podeEditar !== false && <Botao onClick={() => definirEntrega(true)}>Criar projeto de entrega</Botao>}
      {abrirEmpresa && <Botao onClick={() => abrirEmpresa(item.empresaId)}>Abrir empresa</Botao>}
    </div>
  </div>;

  return <ModalComercial titulo={item.titulo} fechar={fechar} ocupado={salvar.isPending}
    filhos={entrega ? <CriarProjeto oportunidade={item} concluir={fechar}/> : editando ? formulario : detalhes}/>;
}

function EtiquetaEtapa({ etapa }: { etapa: Etapa }) {
  return <span className="pipeline-etiqueta" data-etapa={etapa}><span className="pipeline-ponto" aria-hidden="true"/>{etapas[etapa]}</span>;
}

function Cartao({ item, abrir, iniciarArraste, terminarArraste }: {
  item: Oportunidade;
  abrir: (item: Oportunidade) => void;
  iniciarArraste: (evento: DragEvent<HTMLElement>, item: Oportunidade) => void;
  terminarArraste: () => void;
}) {
  const arrastavel = podeMover(item);
  const iniciais = item.empresaNome.trim().split(/\s+/).slice(0, 2).map(palavra => palavra.charAt(0)).join("").toLocaleUpperCase("pt-BR");
  return <li className="pipeline-cartao" draggable={arrastavel}
    onDragStart={evento => iniciarArraste(evento, item)} onDragEnd={terminarArraste}>
    <div className="pipeline-cartao-identidade">
      <span className="pipeline-iniciais" aria-hidden="true">{iniciais}</span>
      <div>
        <button type="button" className="pipeline-abrir" onClick={() => abrir(item)} aria-label={"Abrir oportunidade " + item.titulo + " de " + item.empresaNome}>
          {item.empresaNome}
        </button>
        <p className="pipeline-metadado">{item.titulo}</p>
      </div>
      {arrastavel && <GripVertical size={15} className="pipeline-alca" aria-hidden="true"/>}
    </div>
    <div className="pipeline-cartao-metadados">
      <span><CircleDollarSign size={15} aria-hidden="true"/>{valorExibido(item)}</span>
      <span><UserRound size={14} aria-hidden="true"/>{item.responsavel}</span>
      <span title={item.dataFechamento ? "Fechamento" : "Criação"}><CalendarDays size={14} aria-hidden="true"/>{dataExibida(item)}</span>
    </div>
  </li>;
}

function Cartoes({ itens, abrir, iniciarArraste, terminarArraste }: {
  itens: Oportunidade[];
  abrir: (item: Oportunidade) => void;
  iniciarArraste: (evento: DragEvent<HTMLElement>, item: Oportunidade) => void;
  terminarArraste: () => void;
}) {
  const [limite, definirLimite] = useState(25);
  if (!itens.length) return <p className="pipeline-coluna-vazia">Nenhuma oportunidade</p>;
  return <>
    <ul className="pipeline-cartoes">
      {itens.slice(0, limite).map(item => <Cartao key={item.id} item={item} abrir={abrir}
        iniciarArraste={iniciarArraste} terminarArraste={terminarArraste}/>)}
    </ul>
    {itens.length > limite && <Botao onClick={() => definirLimite(limite + 25)}>
      Mostrar mais ({itens.length - limite})
    </Botao>}
  </>;
}

function ResumoEtapa({ etapa, itens }: { etapa: Etapa; itens: Oportunidade[] }) {
  return <span className="pipeline-resumo-etapa">
    <span className="pipeline-nome-etapa">
      <span className="pipeline-ponto" aria-hidden="true"/>{etapas[etapa]}
      <span className="pipeline-contagem">{itens.length}</span>
    </span>
    {itens.length > 0 && <span className="pipeline-metadado">{totalValores(itens)}</span>}
  </span>;
}

function ListaOportunidades({ itens, abrir }: { itens: Oportunidade[]; abrir: (item: Oportunidade) => void }) {
  const [pagina, mudar] = useState(1);
  const atual = Math.min(pagina, Math.max(1, Math.ceil(itens.length / 25)));
  if (!itens.length) return <p className="pipeline-estado">Nenhuma oportunidade encontrada.</p>;
  return <div className="pipeline-lista">
    <div className="pipeline-scroll">
      <table>
        <caption className="sr-only">Lista de oportunidades</caption>
        <thead><tr><th scope="col">Empresa / negociação</th><th scope="col">Etapa</th><th scope="col">Responsável</th><th scope="col">Valor</th><th scope="col">Criação / fechamento</th></tr></thead>
        <tbody>{itens.slice((atual - 1) * 25, atual * 25).map(item => <tr key={item.id}>
          <th scope="row"><button type="button" className="pipeline-abrir" onClick={() => abrir(item)}
            aria-label={"Abrir oportunidade " + item.titulo + " de " + item.empresaNome}>{item.empresaNome}</button>
            <span className="pipeline-metadado">{item.titulo}</span>
          </th>
          <td><EtiquetaEtapa etapa={item.etapa}/></td>
          <td>{item.responsavel}</td>
          <td>{valorExibido(item)}</td>
          <td>{dataExibida(item)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <Paginacao pagina={atual} total={itens.length} mudar={mudar}/>
  </div>;
}

export function Pipeline({ abrirEmpresa }: { abrirEmpresa?: (id: string) => void } = {}) {
  const [quadro, alternar] = useState(true);
  const [novo, criar] = useState(false);
  const [perdas, mostrarPerdas] = useState(false);
  const [busca, pesquisar] = useState("");
  const [responsavel, filtrarResponsavel] = useState("");
  const [periodo, filtrarPeriodo] = useState("");
  const [etapa, filtrarEtapa] = useState("");
  const [aberta, abrir] = useState<{ item: Oportunidade; destino?: Etapa } | null>(null);
  const [emArraste, definirArraste] = useState<Oportunidade | null>(null);
  const [alvo, definirAlvo] = useState<Etapa | null>(null);
  const carteira = useQuery({
    queryKey: chaveCarteira,
    queryFn: ({ signal }) => listarCarteira("oportunidades", ehOportunidade, signal),
  });

  const responsaveis = useMemo(() => [...new Set(carteira.data?.map(item => item.responsavel).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "pt-BR")), [carteira.data]);
  const itens = useMemo(() => {
    const termo = normalizarBusca(busca);
    const inicio = periodo ? dataCarteira.format(Date.now() - (Number(periodo) - 1) * 86_400_000) : "";
    const hoje = dataCarteira.format(Date.now());
    return carteira.data?.filter(item => {
      const criada = dataCriacao(item);
      return (!responsavel || item.responsavel === responsavel) &&
        (!periodo || (criada !== null && criada >= inicio && criada <= hoje)) &&
        (!etapa || item.etapa === etapa) &&
        (!termo || normalizarBusca(item.titulo + " " + item.empresaNome).includes(termo));
    }) ?? [];
  }, [carteira.data, busca, responsavel, periodo, etapa]);
  const grupos = useMemo(() => {
    const resultado: Record<Etapa, Oportunidade[]> = {
      contato: [], diagnostico: [], proposta: [], negociacao: [], ganho: [], perdido: [],
    };
    for (const item of itens) resultado[item.etapa].push(item);
    return resultado;
  }, [itens]);
  const emAberto = itens.filter(item => !encerrada(item.etapa));
  const filtrado = Boolean(busca.trim() || responsavel || periodo || etapa);
  const chaveFiltros = JSON.stringify([busca.trim(), responsavel, periodo, etapa]);
  const pronta = carteira.data !== undefined;
  const contar = (valor: number) => pronta ? valor : "—";
  const abrirItem = (item: Oportunidade) => abrir({ item });

  function iniciarArraste(evento: DragEvent<HTMLElement>, item: Oportunidade) {
    if (!podeMover(item)) return;
    evento.dataTransfer.setData("text/plain", item.id);
    evento.dataTransfer.effectAllowed = "move";
    definirArraste(item);
  }

  function terminarArraste() {
    definirArraste(null);
    definirAlvo(null);
  }

  function destinoDoArraste(destino: Etapa) {
    return {
      onDragOver: (evento: DragEvent<HTMLElement>) => {
        if (!emArraste || emArraste.etapa === destino) return;
        evento.preventDefault();
        evento.dataTransfer.dropEffect = "move";
        if (alvo !== destino) definirAlvo(destino);
      },
      onDragLeave: (evento: DragEvent<HTMLElement>) => {
        if (!(evento.relatedTarget instanceof Node) || !evento.currentTarget.contains(evento.relatedTarget))
          definirAlvo(atual => atual === destino ? null : atual);
      },
      onDrop: (evento: DragEvent<HTMLElement>) => {
        if (!emArraste || emArraste.etapa === destino) return;
        evento.preventDefault();
        if (evento.dataTransfer.getData("text/plain") !== emArraste.id) return;
        abrir({ item: emArraste, destino });
        terminarArraste();
      },
    };
  }

  return <section className="pipeline">
    <header className="pipeline-cabecalho">
      <div>
        <h1>Oportunidades</h1>
        <p>Acompanhe o andamento das negociações.</p>
      </div>
      <Botao icone={Plus} variante="primario" onClick={() => criar(true)}>Nova oportunidade</Botao>
    </header>
    <section className="pipeline-indicadores" aria-label="Indicadores das oportunidades">
      <IndicadoresComerciais itens={[
        { rotulo: "Abertas", valor: contar(emAberto.length) },
        { rotulo: "Em negociação", valor: contar(grupos.negociacao.length) },
        { rotulo: "Ganhas", valor: contar(grupos.ganho.length) },
        { rotulo: "Perdidas", valor: contar(grupos.perdido.length) },
        { rotulo: "Valor potencial", valor: pronta ? (emAberto.length ? totalValores(emAberto) : moeda.format(0)) : "—" },
      ]}/>
      <p className="pipeline-metadado">{filtrado ? "Resultados dos filtros aplicados." : "Oportunidades da sua carteira."} O potencial soma os valores disponíveis das oportunidades abertas.</p>
    </section>

    <div className="pipeline-ferramentas">
      <ModosComerciais grade={quadro} alterar={valor => { alternar(valor); if (valor) filtrarEtapa(""); }} rotuloGrade="Quadro"/>
      <div className="pipeline-filtros" role="group" aria-label="Filtros de oportunidades">
        <label className="campo pipeline-busca">
          <span className="sr-only">Buscar oportunidade ou empresa</span>
          <Search size={17} aria-hidden="true"/>
          <input type="search" placeholder="Buscar oportunidade ou empresa" value={busca} onChange={evento => pesquisar(evento.target.value)}/>
        </label>
        <label className="campo"><span className="sr-only">Responsável</span>
          <select aria-label="Responsável" value={responsavel} onChange={evento => filtrarResponsavel(evento.target.value)}>
            <option value="">Responsável</option>
            {responsaveis.map(nome => <option key={nome} value={nome}>{nome}</option>)}
          </select>
        </label>
        <label className="campo"><span className="sr-only">Período de criação</span>
          <select aria-label="Período de criação" value={periodo} onChange={evento => filtrarPeriodo(evento.target.value)}>
            <option value="">Período de criação</option>
            <option value="7">Criadas nos últimos 7 dias</option>
            <option value="30">Criadas nos últimos 30 dias</option>
            <option value="90">Criadas nos últimos 90 dias</option>
          </select>
        </label>
        {!quadro && <label className="campo"><span className="sr-only">Etapa</span>
          <select aria-label="Etapa" value={etapa} onChange={evento => filtrarEtapa(evento.target.value)}>
            <option value="">Todas as etapas</option>
            {Object.entries(etapas).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
        </label>}
        {filtrado && <Botao variante="discreto" onClick={() => {
          pesquisar(""); filtrarResponsavel(""); filtrarPeriodo(""); filtrarEtapa("");
        }}>Limpar filtros</Botao>}
      </div>
    </div>

    {carteira.isPending && <p className="pipeline-estado" role="status">Carregando oportunidades…</p>}
    {carteira.isError && <div className="pipeline-estado pipeline-falha" role="alert">
      <p>{erroComercial(carteira.error)}</p><Botao onClick={() => void carteira.refetch()}>Tentar novamente</Botao>
    </div>}
    {pronta && !carteira.isError && (quadro ? <>
      {filtrado && itens.length === 0 && <p className="pipeline-metadado" role="status">Nenhuma oportunidade corresponde aos filtros.</p>}
      <div className="pipeline-scroll" tabIndex={0} aria-label="Quadro de oportunidades" role="region">
        <div className="pipeline-quadro">
          {etapasQuadro.map(coluna => <section key={coluna} className="pipeline-coluna" aria-label={etapas[coluna]} data-etapa={coluna} data-destino={alvo === coluna} {...destinoDoArraste(coluna)}>
            <h2><ResumoEtapa etapa={coluna} itens={grupos[coluna]}/></h2>
            <Cartoes key={chaveFiltros} itens={grupos[coluna]} abrir={abrirItem} iniciarArraste={iniciarArraste} terminarArraste={terminarArraste}/>
            {coluna === "contato" && <Botao className="pipeline-adicionar" icone={Plus} onClick={() => criar(true)}>Adicionar oportunidade</Botao>}
          </section>)}
        </div>
      </div>
      <section className="pipeline-perdas" aria-label="Perdido" data-etapa="perdido" data-destino={alvo === "perdido"} {...destinoDoArraste("perdido")}>
        <h2><button type="button" className="pipeline-perdas-botao" aria-expanded={perdas} aria-controls="pipeline-perdas"
          onClick={() => mostrarPerdas(!perdas)}>
          <ResumoEtapa etapa="perdido" itens={grupos.perdido}/><ChevronDown size={19} aria-hidden="true"/>
        </button></h2>
        <div id="pipeline-perdas" hidden={!perdas}>
          <Cartoes key={chaveFiltros} itens={grupos.perdido} abrir={abrirItem} iniciarArraste={iniciarArraste} terminarArraste={terminarArraste}/>
        </div>
      </section>
    </> : <ListaOportunidades key={chaveFiltros} itens={itens} abrir={abrirItem}/>)}

    {novo && <CriarOportunidade modal concluir={() => criar(false)}/>}
    {aberta && <EditarOportunidade item={aberta.item} destino={aberta.destino}
      fechar={() => abrir(atual => atual === aberta ? null : atual)} abrirEmpresa={abrirEmpresa}/>}
  </section>;
}
