import { CriarOportunidade } from "./Pipeline";
import { useState, type FormEvent } from "react";
import { Botao } from "../../components/ui/Botao";
import {
  ehQualificacao,
  mensagemErroCrm,
  salvarCrm,
  type Empresa,
  type Qualificacao,
} from "../../services/crm";

export function QualificacaoLead({
  empresa,
  empresaId,
  qualificacao,
  atualizar,
}: {
  empresa: Empresa;
  empresaId: string;
  qualificacao: Qualificacao;
  atualizar: () => void;
}) {
  const [situacao, definirSituacao] = useState(qualificacao.situacao);
  const [motivo, definirMotivo] = useState(qualificacao.motivo);
  const [estaSalvando, definirEstaSalvando] = useState(false);
  const [erro, definirErro] = useState("");
  const [sucesso, definirSucesso] = useState(false);
  const [convertendo, converter] = useState(false);
  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    definirEstaSalvando(true);
    definirErro("");
    definirSucesso(false);
    try {
      await salvarCrm(
        `empresas/${empresaId}/qualificacao`,
        ehQualificacao,
        { situacao, motivo, version: qualificacao.version },
        true,
      );
      definirSucesso(true);
      atualizar();
    } catch (falha) {
      definirErro(mensagemErroCrm(falha));
    } finally {
      definirEstaSalvando(false);
    }
  }
  if (qualificacao.situacao === "convertido") return <section className="painel"><h2>Lead convertido</h2><p>A negociação está no menu Oportunidades.</p></section>;
  if (convertendo) return <CriarOportunidade empresaInicial={empresa} versaoLead={qualificacao.version} concluir={()=>{converter(false); atualizar();}}/>;
  return (
    <section className="painel crm-formulario">
      <h2>Qualificação do lead</h2>
      <form onSubmit={(evento) => void salvar(evento)}>
        <div className="crm-campos">
          <label className="campo">
            <span>Qualificação</span>
            <select
              value={situacao}
              onChange={(evento) => {
                definirSituacao(
                  evento.target.value as Qualificacao["situacao"],
                );
                definirSucesso(false);
              }}
            >
              <option value="novo">Novo</option>
              <option value="analise">Em análise</option>
              <option value="qualificado">Qualificado</option>
              <option value="desqualificado">Desqualificado</option>
            </select>
          </label>
          <label className="campo">
            <span>Motivo / observação</span>
            <textarea
              value={motivo}
              onChange={(evento) => {
                definirMotivo(evento.target.value);
                definirSucesso(false);
              }}
              maxLength={1000}
              required={situacao === "desqualificado"}
            />
          </label>
        </div>
        {qualificacao.situacao === "qualificado" && <Botao onClick={()=>converter(true)}>Converter em oportunidade</Botao>}
        {erro && (
          <p role="alert" className="aviso">
            {erro}
          </p>
        )}
        {sucesso && <p role="status">Qualificação salva.</p>}
        <Botao type="submit" variante="primario" carregando={estaSalvando}>
          Salvar qualificação
        </Botao>
      </form>
    </section>
  );
}
