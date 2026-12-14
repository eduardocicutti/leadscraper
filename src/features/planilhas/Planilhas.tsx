import { useQuery } from "@tanstack/react-query";
import {
  Activity, Check, ChevronRight, CircleAlert, Download, Eye, FileSpreadsheet,
  FileText, History, Info, Layers, Search, TriangleAlert, Upload, Users,
} from "lucide-react";
import { useRef, useState } from "react";
import { Botao } from "../../components/ui/Botao";
import { ModalComercial } from "../../components/ui/Comercial";
import { useAppStore } from "../../store";
import { AssistenteImportacao } from "./AssistenteImportacao";
import { ExportarPlanilha } from "./ExportarPlanilha";
import { CHAVE_OPERACOES_PLANILHAS, listarOperacoes, ORIGENS_PLANILHAS, type OperacaoPlanilha } from "./servico";
import "./planilhas.css";

const POR_PAGINA = 10;
const formatoNumero = new Intl.NumberFormat("pt-BR");
const formatoData = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const rotuloOperacao = { importacao: "Importação", exportacao: "Exportação" };
const hojeMenos30Dias = () => Date.now() - 30 * 24 * 60 * 60 * 1_000;

function textoBusca(valor: string) {
  return valor.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

function SeloStatus({ status }: { status: OperacaoPlanilha["status"] }) {
  return status === "concluido"
    ? <span className="planilhas-status planilhas-status--concluido"><Check size={14} aria-hidden="true" />Concluído</span>
    : <span className="planilhas-status planilhas-status--erro"><CircleAlert size={14} aria-hidden="true" />Erro</span>;
}

function DetalhesOperacao({ operacao, fechar }: { operacao: OperacaoPlanilha; fechar: () => void }) {
  return <ModalComercial titulo="Detalhes da operação" fechar={fechar} filhos={
    <div className="planilhas-dialogo">
      <p className="planilhas-arquivo"><strong>{operacao.arquivo}</strong><SeloStatus status={operacao.status} /></p>
      <dl className="planilhas-detalhes">
        <dt>Operação</dt><dd>{rotuloOperacao[operacao.operacao]}</dd>
        <dt>Origem</dt><dd>{ORIGENS_PLANILHAS[operacao.origem]}{operacao.referencia && ` · ${operacao.referencia}`}</dd>
        <dt>Data</dt><dd>{formatoData.format(new Date(operacao.data))}</dd>
        <dt>Registros {operacao.operacao === "importacao" ? "adicionados" : "exportados"}</dt>
        <dd>{formatoNumero.format(operacao.registros)}</dd>
        {operacao.linhas_lidas !== null && <><dt>Linhas lidas</dt><dd>{formatoNumero.format(operacao.linhas_lidas)}</dd></>}
        {operacao.ignorados !== null && <><dt>Linhas ignoradas</dt><dd>{formatoNumero.format(operacao.ignorados)}</dd></>}
      </dl>
      {operacao.mensagem && <p className="planilhas-erro">{operacao.mensagem}</p>}
      <footer className="planilhas-dialogo-acoes"><Botao onClick={fechar}>Fechar</Botao></footer>
    </div>
  } />;
}

export function Planilhas() {
  const navegar = useAppStore((estado) => estado.setActiveView);
  const entrada = useRef<HTMLInputElement>(null);
  const [arquivo, alterarArquivo] = useState<File>();
  const [exportar, alterarExportar] = useState<"lista" | "historico">();
  const [detalhes, alterarDetalhes] = useState<OperacaoPlanilha>();
  const [arrastando, alterarArrastando] = useState(false);
  const [busca, alterarBusca] = useState("");
  const [origem, alterarOrigem] = useState("");
  const [status, alterarStatus] = useState("");
  const [formato, alterarFormato] = useState("");
  const [pagina, alterarPagina] = useState(1);
  const [mensagem, alterarMensagem] = useState("");
  const consulta = useQuery({ queryKey: CHAVE_OPERACOES_PLANILHAS, queryFn: listarOperacoes });
  const operacoes = consulta.data || [];
  const formatos = [...new Set(["XLSX", "CSV", "TSV", ...operacoes.map((item) => item.formato).filter(Boolean)])].sort();
  const filtradas = operacoes.filter((item) =>
    (!origem || item.origem === origem) &&
    (!status || item.status === status) &&
    (!formato || item.formato === formato) &&
    textoBusca(`${item.arquivo} ${ORIGENS_PLANILHAS[item.origem]} ${item.referencia}`).includes(textoBusca(busca)),
  );
  const concluidas = operacoes.filter((item) => item.status === "concluido");
  const indicadores = [
    { icone: FileSpreadsheet, rotulo: "Planilhas importadas", valor: concluidas.filter((item) => item.operacao === "importacao").length },
    { icone: Users, rotulo: "Registros processados", valor: concluidas.reduce((total, item) => total + item.registros, 0) },
    { icone: TriangleAlert, rotulo: "Falhas nos últimos 30 dias", valor: operacoes.filter((item) =>
      item.status === "erro" && new Date(item.data).valueOf() >= hojeMenos30Dias()).length },
  ];
  const totalPaginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const paginaAtual = Math.min(pagina, totalPaginas);
  const historico = filtradas.slice((paginaAtual - 1) * POR_PAGINA, paginaAtual * POR_PAGINA);
  const mensagemVazia = operacoes.length ? "Nenhuma operação corresponde aos filtros." : "As importações e exportações aparecerão aqui.";

  function aplicarFiltro(alterar: (valor: string) => void, valor: string) {
    alterar(valor);
    alterarPagina(1);
  }

  return (
    <div className="planilhas">
      <div className="planilhas-acoes">
        <Botao variante="primario" icone={Upload} onClick={() => entrada.current?.click()}>Importar planilha</Botao>
        <Botao icone={Download} onClick={() => alterarExportar("lista")}>Exportar registros</Botao>
      </div>
      <input ref={entrada} type="file" accept=".xlsx,.csv,.tsv" hidden onChange={(evento) => {
        alterarArquivo(evento.target.files?.[0]);
        evento.target.value = "";
      }} />
      <div className="planilhas-filtros" aria-label="Filtrar operações">
        <label className="planilhas-busca">
          <Search size={18} aria-hidden="true" />
          <input aria-label="Buscar por arquivo ou origem" type="search" placeholder="Buscar por arquivo ou origem…" value={busca}
            onChange={(evento) => aplicarFiltro(alterarBusca, evento.target.value)} />
        </label>
        <label className="planilhas-filtro"><Layers size={18} aria-hidden="true" /><span>Origem
          <select value={origem} onChange={(evento) => aplicarFiltro(alterarOrigem, evento.target.value)}>
            <option value="">Todas</option>
            {Object.entries(ORIGENS_PLANILHAS).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
          </select>
        </span></label>
        <label className="planilhas-filtro"><Activity size={18} aria-hidden="true" /><span>Status
          <select value={status} onChange={(evento) => aplicarFiltro(alterarStatus, evento.target.value)}>
            <option value="">Todos</option><option value="concluido">Concluído</option><option value="erro">Erro</option>
          </select>
        </span></label>
        <label className="planilhas-filtro"><FileText size={18} aria-hidden="true" /><span>Formato
          <select value={formato} onChange={(evento) => aplicarFiltro(alterarFormato, evento.target.value)}>
            <option value="">Todos</option>{formatos.map((valor) => <option key={valor}>{valor}</option>)}
          </select>
        </span></label>
      </div>

      {mensagem && <p className="planilhas-mensagem" role="status">{mensagem}</p>}
      <div className="planilhas-resumo">
        <section className="planilhas-transferencia" aria-labelledby="planilhas-transferencia">
          <header className="planilhas-titulo">
            <span className="planilhas-icone"><Upload size={20} aria-hidden="true" /></span>
            <div><h2 id="planilhas-transferencia">Importação e exportação</h2><p>Adicione leads à Lista Preferencial ou exporte uma lista filtrada ou prospecção salva.</p></div>
          </header>
          <div className="planilhas-transferencia-conteudo">
            <div className="planilhas-soltar" data-ativo={arrastando}
              onDragOver={(evento) => { evento.preventDefault(); alterarArrastando(true); }}
              onDragLeave={(evento) => {
                if (!(evento.relatedTarget instanceof Node) || !evento.currentTarget.contains(evento.relatedTarget)) alterarArrastando(false);
              }}
              onDrop={(evento) => { evento.preventDefault(); alterarArrastando(false); alterarArquivo(evento.dataTransfer.files[0]); }}>
              <Upload size={24} aria-hidden="true" />
              <div><strong>Arraste e solte sua planilha aqui</strong><p>ou selecione um arquivo no computador</p></div>
              <Botao icone={FileText} onClick={() => entrada.current?.click()}>Selecionar arquivo</Botao>
              <small>XLSX, CSV ou TSV · até 8 MB</small>
            </div>
            <div className="planilhas-atalhos">
              <button type="button" onClick={() => navegar("selected")}>
                <span className="planilhas-icone"><Layers size={18} aria-hidden="true" /></span>
                <span><strong>Abrir a Lista Preferencial</strong><small>Consulte os leads e filtre os registros da lista.</small></span>
                <ChevronRight size={17} aria-hidden="true" />
              </button>
              <button type="button" onClick={() => alterarExportar("historico")}>
                <span className="planilhas-icone"><Download size={18} aria-hidden="true" /></span>
                <span><strong>Exportar pelo histórico</strong><small>Escolha uma prospecção salva para baixar.</small></span>
                <ChevronRight size={17} aria-hidden="true" />
              </button>
              <p><Info size={15} aria-hidden="true" /> Revise as colunas e os registros antes de importar.</p>
            </div>
          </div>
        </section>
        <dl className="planilhas-indicadores" aria-label="Indicadores das operações">
          {indicadores.map(({ icone: Icone, rotulo, valor }) => (
            <div key={rotulo}>
              <span className="planilhas-icone"><Icone size={20} aria-hidden="true" /></span>
              <dt>{rotulo}</dt>
              <dd>{consulta.isSuccess ? formatoNumero.format(valor) : "—"}</dd>
            </div>
          ))}
        </dl>
      </div>

      <section aria-labelledby="planilhas-recentes">
        <header className="planilhas-titulo planilhas-titulo--secao">
          <Layers size={20} aria-hidden="true" /><h2 id="planilhas-recentes">Planilhas recentes</h2>
          {filtradas.length > 0 && <a href="#historico-planilhas">Ver histórico <ChevronRight size={15} aria-hidden="true" /></a>}
        </header>
        {consulta.isSuccess && (
          filtradas.length ? <ul className="planilhas-recentes">
            {filtradas.slice(0, 4).map((item) => (
              <li key={item.id}>
                <header><span className="planilhas-formato">{item.formato || "Arquivo"}</span><SeloStatus status={item.status} /></header>
                <h3 title={item.arquivo}>{item.arquivo}</h3>
                <p><Layers size={14} aria-hidden="true" />{ORIGENS_PLANILHAS[item.origem]}</p>
                <p><History size={14} aria-hidden="true" />{formatoData.format(new Date(item.data))}</p>
                <p><Users size={14} aria-hidden="true" />{formatoNumero.format(item.registros)} registros</p>
                <Botao icone={Eye} onClick={() => alterarDetalhes(item)} aria-label={`Ver detalhes de ${item.arquivo}`}>Ver detalhes</Botao>
              </li>
            ))}
          </ul> : <p className="planilhas-vazio"><FileSpreadsheet size={20} aria-hidden="true" />{mensagemVazia}</p>
        )}
      </section>

      <section id="historico-planilhas" aria-labelledby="planilhas-historico">
        <header className="planilhas-titulo planilhas-titulo--secao">
          <History size={20} aria-hidden="true" /><div><h2 id="planilhas-historico">Histórico de operações</h2><p>Acompanhe as importações e exportações registradas neste computador.</p></div>
        </header>
        {consulta.isPending && <p className="planilhas-vazio" role="status">Carregando operações…</p>}
        {consulta.isError && <div className="planilhas-vazio" role="alert">
          Não foi possível carregar as operações.
          <Botao onClick={() => void consulta.refetch()} carregando={consulta.isFetching}>Tentar novamente</Botao>
        </div>}
        {consulta.isSuccess && <div className="planilhas-tabela" tabIndex={0} role="region" aria-label="Operações de planilhas">
          <table>
            <thead><tr><th scope="col">Operação</th><th scope="col">Arquivo</th><th scope="col">Origem</th><th scope="col">Data</th><th scope="col">Registros</th><th scope="col">Status</th><th scope="col" aria-label="Detalhes" /></tr></thead>
            <tbody>
              {historico.map((item) => {
                const Icone = item.operacao === "importacao" ? Upload : Download;
                return <tr key={item.id}>
                  <td><span><Icone size={15} aria-hidden="true" />{rotuloOperacao[item.operacao]}</span></td>
                  <td><button type="button" title={item.arquivo} onClick={() => alterarDetalhes(item)}>{item.arquivo}</button></td>
                  <td>{ORIGENS_PLANILHAS[item.origem]}</td>
                  <td>{formatoData.format(new Date(item.data))}</td>
                  <td>{formatoNumero.format(item.registros)}</td>
                  <td><SeloStatus status={item.status} /></td>
                  <td><Botao variante="discreto" icone={Eye} aria-label={`Ver detalhes de ${item.arquivo}`} onClick={() => alterarDetalhes(item)} /></td>
                </tr>;
              })}
              {!historico.length && <tr><td colSpan={7}>{mensagemVazia}</td></tr>}
            </tbody>
          </table>
        </div>}
        {totalPaginas > 1 && <nav className="planilhas-paginacao" aria-label="Páginas do histórico">
          <span>Página {paginaAtual} de {totalPaginas}</span>
          <Botao onClick={() => alterarPagina(paginaAtual - 1)} disabled={paginaAtual === 1}>Anterior</Botao>
          <Botao onClick={() => alterarPagina(paginaAtual + 1)} disabled={paginaAtual === totalPaginas}>Próxima</Botao>
        </nav>}
      </section>
      {arquivo && <AssistenteImportacao arquivo={arquivo} fechar={() => alterarArquivo(undefined)} />}
      {exportar && <ExportarPlanilha origemInicial={exportar} fechar={() => alterarExportar(undefined)} aoExportar={() => {
        alterarExportar(undefined);
        alterarMensagem("Planilha gerada. Verifique a pasta de downloads.");
      }} />}
      {detalhes && <DetalhesOperacao operacao={detalhes} fechar={() => alterarDetalhes(undefined)} />}
    </div>
  );
}
