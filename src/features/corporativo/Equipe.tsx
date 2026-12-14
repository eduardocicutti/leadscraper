import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, UserPlus } from "lucide-react";
import { Botao } from "../../components/ui/Botao";
import { IndicadoresComerciais, ModalComercial } from "../../components/ui/Comercial";
import { Compartilhamentos } from "./Compartilhamentos";
import { cargos, consultar, enviar, motivo, podeGerirCompartilhamentos, type Cargo, type Membro } from "./servico";
import "./equipe.css";

type EditorMembro = { pessoa: Membro | null; propriaConta: boolean };

function normalizarBusca(texto: string) {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR").trim();
}

function FormularioMembro({ editor, fechar, concluir }: {
  editor: EditorMembro;
  fechar: () => void;
  concluir: (mensagem: string) => Promise<void>;
}) {
  const { pessoa, propriaConta } = editor;
  const [cargo, definirCargo] = useState<Cargo>(pessoa?.cargo ?? "assessor");
  const [acumulaDiretoria, definirAcumulo] = useState(pessoa?.acumulaDiretoriaComercial ?? false);
  const [acessoAtivo, definirAcessoAtivo] = useState(pessoa?.ativo ?? true);
  const vaiDesativar = pessoa?.ativo === true && !acessoAtivo;
  const gravacao = useMutation({
    mutationFn: (campos: object) => pessoa
      ? enviar("membros/" + pessoa.id, "PATCH", campos)
      : enviar("membros", "POST", campos),
    onSuccess: () => concluir(pessoa ? "Acesso atualizado." : "Membro autorizado."),
  });

  function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (gravacao.isPending) return;
    const dados = new FormData(evento.currentTarget);
    if (propriaConta) {
      gravacao.mutate({ acumulaDiretoriaComercial: acumulaDiretoria });
      return;
    }
    const escopo = { cargo, equipeId: dados.get("equipeId"), acumulaDiretoriaComercial: cargo === "presidente" && acumulaDiretoria };
    gravacao.mutate(pessoa ? { ...escopo, ativo: acessoAtivo } : {
      ...escopo, nome: dados.get("nome"), email: dados.get("email"),
    });
  }

  return (
    <ModalComercial titulo={propriaConta ? "Acúmulo de cargo" : pessoa ? "Editar acesso" : "Autorizar membro"}
      fechar={fechar} ocupado={gravacao.isPending} filhos={
        <form className="equipe-formulario" onSubmit={salvar}>
          {pessoa && (
            <div className="equipe-formulario-pessoa">
              <strong>{pessoa.nome}</strong>
              <span>{pessoa.email}</span>
            </div>
          )}
          <fieldset className="equipe-formulario-campos" disabled={gravacao.isPending}>
            {!pessoa && <>
              <label className="campo">Nome<input required name="nome" maxLength={160} autoComplete="name" /></label>
              <label className="campo">E-mail corporativo<input required type="email" name="email" maxLength={254} autoComplete="email" /></label>
            </>}
            {!propriaConta && <>
              <label className="campo">Cargo
                <select name="cargo" value={cargo} onChange={evento => definirCargo(evento.currentTarget.value as Cargo)}>
                  <optgroup label="Cargos">
                    <option value="presidente">{cargos.presidente}</option>
                    <option value="diretorComercial">{cargos.diretorComercial}</option>
                    <option value="gerenteComercial">{cargos.gerenteComercial}</option>
                    <option value="assessor">{cargos.assessor}</option>
                  </optgroup>
                  {pessoa && <optgroup label="Cargos legados">
                    <option value="diretorComercialMarketing">{cargos.diretorComercialMarketing}</option>
                    <option value="gerenteMarketing">{cargos.gerenteMarketing}</option>
                    <option value="assessorComercial">{cargos.assessorComercial}</option>
                    <option value="assessorMarketing">{cargos.assessorMarketing}</option>
                  </optgroup>}
                </select>
              </label>
              <label className="campo">Setor
                <input required name="equipeId" maxLength={80} defaultValue={pessoa?.equipeId} />
              </label>
            </>}
            {cargo === "presidente" && <label className="equipe-formulario-ativo">
              <input type="checkbox" checked={acumulaDiretoria}
                onChange={evento => definirAcumulo(evento.currentTarget.checked)} /> Acumula o cargo de Diretor Comercial
            </label>}
            {pessoa && !propriaConta && <label className="equipe-formulario-ativo">
              <input type="checkbox" checked={acessoAtivo}
                onChange={evento => definirAcessoAtivo(evento.currentTarget.checked)} /> Acesso ativo
            </label>}
          </fieldset>
          {vaiDesativar && <p className="equipe-alerta" role="status">A desativação revoga os compartilhamentos concedidos a este membro.</p>}
          {gravacao.error && <p className="equipe-erro" role="alert">{motivo(gravacao.error)}</p>}
          <div className="equipe-formulario-acoes">
            <Botao onClick={fechar} disabled={gravacao.isPending}>Cancelar</Botao>
            <Botao type="submit" variante="primario" carregando={gravacao.isPending}>
              {vaiDesativar ? "Desativar acesso" : pessoa ? "Salvar alterações" : "Autorizar membro"}
            </Botao>
          </div>
        </form>
      } />
  );
}

export function Equipe({ membro }: { membro: Membro }) {
  const consultas = useQueryClient();
  const equipe = useQuery({ queryKey: ["equipe", membro.id], queryFn: () => consultar<Membro[]>("membros") });
  const [editor, definirEditor] = useState<EditorMembro | null>(null);
  const [busca, definirBusca] = useState("");
  const [cargo, definirCargo] = useState("");
  const [situacao, definirSituacao] = useState("");
  const [mensagem, definirMensagem] = useState("");
  const tituloEquipe = useRef<HTMLHeadingElement>(null);
  const botaoAnterior = useRef<HTMLButtonElement>(null);
  const podeEditar = membro.cargo === "presidente";
  const podeCompartilhar = podeGerirCompartilhamentos(membro);
  const pessoas = equipe.data ?? [];
  const termo = normalizarBusca(busca);
  const pessoasFiltradas = pessoas.filter(pessoa =>
    (!cargo || pessoa.cargo === cargo || (cargo === "diretorComercial" && pessoa.acumulaDiretoriaComercial)) &&
    (!situacao || pessoa.ativo === (situacao === "ativo")) &&
    (!termo || normalizarBusca([pessoa.nome, pessoa.email, pessoa.equipeId].join(" ")).includes(termo)));
  const totalAtivos = pessoas.filter(pessoa => pessoa.ativo).length;

  function abrirEditor(pessoa: Membro | null, botao: HTMLButtonElement) {
    botaoAnterior.current = botao;
    definirMensagem("");
    definirEditor({ pessoa, propriaConta: pessoa?.id === membro.id });
  }

  function fecharEditor() {
    definirEditor(null);
    requestAnimationFrame(() => {
      const botao = botaoAnterior.current;
      (botao?.isConnected ? botao : tituloEquipe.current)?.focus({ preventScroll: true });
    });
  }

  async function concluirEdicao(resultado: string) {
    await Promise.all([
      equipe.refetch(),
      consultas.invalidateQueries({ queryKey: ["membro"] }),
      consultas.invalidateQueries({ queryKey: ["concessoes", membro.id] }),
      consultas.invalidateQueries({ queryKey: ["membrosDisponiveis"] }),
    ]);
    fecharEditor();
    definirMensagem(resultado);
  }

  function limparFiltros() {
    definirBusca("");
    definirCargo("");
    definirSituacao("");
  }

  return (
    <section className="equipe-corporativa" aria-labelledby="titulo-equipe">
      <header className="equipe-cabecalho">
        <div>
          <h2 id="titulo-equipe" tabIndex={-1} ref={tituloEquipe}>Equipe</h2>
          <p>{podeEditar ? "Consulte os membros e gerencie o acesso à Plataforma Comercial." : "Consulte os membros, cargos e equipes disponíveis para o seu acesso."}</p>
        </div>
        {podeEditar && <Botao variante="primario" icone={UserPlus} onClick={evento => abrirEditor(null, evento.currentTarget)}>Autorizar membro</Botao>}
      </header>

      {mensagem && <p className="equipe-sucesso" role="status">{mensagem}</p>}
      {podeCompartilhar && equipe.data && <IndicadoresComerciais itens={[
        { rotulo: "Membros visíveis", valor: pessoas.length },
        { rotulo: "Acessos ativos", valor: totalAtivos },
        { rotulo: "Acessos desativados", valor: pessoas.length - totalAtivos },
      ]} />}

      <section className="equipe-diretorio" aria-labelledby="titulo-membros">
        <div className="equipe-diretorio-topo">
          <h3 id="titulo-membros">Membros</h3>
          {equipe.data && <p role="status">
            {pessoasFiltradas.length} de {pessoas.length} {pessoas.length === 1 ? "membro" : "membros"}
          </p>}
        </div>

        {equipe.data && pessoas.length > 0 && <div className="equipe-filtros">
          <label className="campo">Buscar membros
            <input type="search" value={busca} onChange={evento => definirBusca(evento.currentTarget.value)}
              placeholder="Nome, e-mail ou setor" />
          </label>
          <label className="campo">Cargo
            <select value={cargo} onChange={evento => definirCargo(evento.currentTarget.value)}>
              <option value="">Todos os cargos</option>
              {Object.entries(cargos).map(([id, rotulo]) => <option key={id} value={id}>{rotulo}</option>)}
            </select>
          </label>
          {podeCompartilhar && <label className="campo">Status do acesso
            <select value={situacao} onChange={evento => definirSituacao(evento.currentTarget.value)}>
              <option value="">Todos os status</option>
              <option value="ativo">Ativo</option>
              <option value="desativado">Desativado</option>
            </select>
          </label>}
        </div>}

        {equipe.isPending && <p className="equipe-estado" role="status">Carregando membros…</p>}
        {equipe.isError && <div className="equipe-estado equipe-falha">
          <p className="equipe-erro" role="alert">{motivo(equipe.error)}</p>
          <Botao carregando={equipe.isFetching} onClick={() => void equipe.refetch()}>Tentar novamente</Botao>
        </div>}
        {equipe.data && pessoasFiltradas.length === 0 && <div className="equipe-estado">
          <p>{pessoas.length ? "Nenhum membro encontrado com esses filtros." : "Nenhum membro disponível no seu escopo."}</p>
          {pessoas.length > 0 && <Botao onClick={limparFiltros}>Limpar filtros</Botao>}
        </div>}

        {pessoasFiltradas.length > 0 && <div className="equipe-listagem" data-editavel={podeEditar}>
          <div className="equipe-linha equipe-colunas" aria-hidden="true">
            <span>Membro</span><span>Cargo</span><span>Setor</span><span>Status</span>{podeEditar && <span>Ação</span>}
          </div>
          <ul aria-label="Membros disponíveis">
            {pessoasFiltradas.map(pessoa => <li key={pessoa.id} className="equipe-linha">
              <div className="equipe-identidade">
                <strong>{pessoa.nome}</strong>
                <span>{pessoa.email}</span>
              </div>
              <span className="equipe-cargo"><span className="sr-only">Cargo </span>{cargos[pessoa.cargo]}{pessoa.acumulaDiretoriaComercial && " · Diretor Comercial"}</span>
              <span className="equipe-setor"><span className="sr-only">Setor </span>{pessoa.equipeId}</span>
              <span className="equipe-status" data-ativo={pessoa.ativo}><span className="sr-only">Status </span>{pessoa.ativo ? "Ativo" : "Desativado"}</span>
              {podeEditar && <Botao variante="discreto" icone={Pencil} className="equipe-editar"
                aria-label={pessoa.id === membro.id ? "Editar seu acúmulo de cargo" : "Editar acesso de " + pessoa.nome}
                onClick={evento => abrirEditor(pessoa, evento.currentTarget)}>{pessoa.id === membro.id ? "Acúmulo" : "Editar"}</Botao>}
            </li>)}
          </ul>
        </div>}
      </section>

      {podeCompartilhar && <div className="equipe-compartilhamentos">
        <Compartilhamentos membro={membro} pessoas={pessoas} />
      </div>}
      {podeEditar && editor && <FormularioMembro editor={editor}
        fechar={fecharEditor} concluir={concluirEdicao} />}
    </section>
  );
}
