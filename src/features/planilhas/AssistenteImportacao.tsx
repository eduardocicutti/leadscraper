import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Upload } from "lucide-react";
import { useState } from "react";
import { Botao } from "../../components/ui/Botao";
import { ModalComercial } from "../../components/ui/Comercial";
import { useAppStore } from "../../store";
import {
  CAMPOS_PLANILHA, CHAVE_OPERACOES_PLANILHAS, carregarPlanilha, importarPlanilha,
  mensagemFalha, obterPrevia, type CampoPlanilha, type Mapeamento, type PreviaPlanilha,
} from "./servico";
import "./planilhas.css";

function mapeamentoDetectado(previa: PreviaPlanilha): Mapeamento {
  const campos = new Set<CampoPlanilha>();
  const mapeamento: Mapeamento = {};
  for (const { indice, campo } of previa.colunas) {
    if (campo && !campos.has(campo)) {
      mapeamento[indice] = campo;
      campos.add(campo);
    }
  }
  return mapeamento;
}

export function AssistenteImportacao({ arquivo, fechar }: { arquivo: File; fechar: () => void }) {
  const prospectador = useAppStore((estado) => estado.prospectador);
  const consultas = useQueryClient();
  const [ajustes, alterarAjustes] = useState<Record<number, CampoPlanilha | "">>({});
  const [revisao, alterarRevisao] = useState<PreviaPlanilha>();
  const [erro, alterarErro] = useState("");
  const leitura = useQuery({
    queryKey: ["previa-planilha", arquivo.name, arquivo.size, arquivo.lastModified],
    queryFn: async () => {
      try {
        const planilha = await carregarPlanilha(arquivo, prospectador);
        return { planilha, previa: await obterPrevia(planilha) };
      } catch (falha) {
        throw new Error(await mensagemFalha(falha, "Não foi possível preparar a prévia."));
      }
    },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const previa = leitura.data?.previa;
  const mapeamento = previa ? mapeamentoDetectado(previa) : {};
  for (const [indice, campo] of Object.entries(ajustes)) {
    if (campo) mapeamento[Number(indice)] = campo;
    else delete mapeamento[Number(indice)];
  }
  const revisar = useMutation({
    mutationFn: (planilha: NonNullable<typeof leitura.data>["planilha"]) => obterPrevia(planilha, mapeamento),
    onMutate: () => alterarErro(""),
    onSuccess: alterarRevisao,
    onError: async (falha) => alterarErro(await mensagemFalha(falha, "Não foi possível revisar as colunas.")),
  });
  const importar = useMutation({
    mutationFn: (planilha: NonNullable<typeof leitura.data>["planilha"]) => importarPlanilha(planilha, mapeamento),
    onMutate: () => alterarErro(""),
    onSettled: () => consultas.invalidateQueries({ queryKey: CHAVE_OPERACOES_PLANILHAS }),
    onSuccess: () => consultas.invalidateQueries({ queryKey: ["selected-leads"] }),
    onError: async (falha) => alterarErro(await mensagemFalha(falha, "Não foi possível importar a planilha.")),
  });
  const ocupado = revisar.isPending || importar.isPending;
  const resultado = importar.data;

  return (
    <ModalComercial titulo="Importar planilha" fechar={fechar} ocupado={ocupado} filhos={
      <div className="planilhas-dialogo">
        <p className="planilhas-arquivo"><strong>{arquivo.name}</strong><span>Lista Preferencial</span></p>
        {leitura.isPending && <p role="status">Lendo planilha e detectando colunas…</p>}
        {leitura.error && <p className="planilhas-erro" role="alert">{leitura.error.message}</p>}
        {erro && <p className="planilhas-erro" role="alert">{erro}</p>}
        {resultado ? (
          <div role="status" className="planilhas-resultado">
            <CheckCircle2 size={20} aria-hidden="true" />
            <div>
              <strong>Importação concluída</strong>
              <p>{resultado.imported_count} registros adicionados. {resultado.rows_read - resultado.imported_count} linhas ignoradas.</p>
            </div>
          </div>
        ) : revisao ? (
          <>
            <p>Confira a amostra antes de adicionar os registros à Lista Preferencial.</p>
            {revisao.contagem && <dl className="planilhas-detalhes">
              <dt>Linhas válidas</dt><dd>{revisao.contagem.validos}</dd>
              <dt>Duplicadas</dt><dd>{revisao.contagem.duplicados}</dd>
              <dt>Inválidas (sem nome)</dt><dd>{revisao.contagem.invalidos}</dd>
            </dl>}
            {revisao.amostra.length > 0 && (
              <div className="planilhas-tabela">
                <table>
                  <thead><tr><th>Empresa</th><th>Telefone</th><th>Segmento</th><th>Cidade</th></tr></thead>
                  <tbody>{revisao.amostra.map((linha, indice) => (
                    <tr key={indice}><td>{linha.nome || "—"}</td><td>{linha.telefone || "—"}</td><td>{linha.categoria || "—"}</td><td>{linha.cidade || "—"}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </>
        ) : previa && (
          <>
            <p>Associe as colunas do arquivo aos campos dos leads. O nome da empresa é obrigatório.</p>
            {previa.linhasLidas === 0 ? (
              <p className="planilhas-erro" role="status">A planilha não tem linhas para importar.</p>
            ) : (
              <div className="planilhas-mapeamento">
                {previa.colunas.map(({ indice, titulo }) => (
                  <label key={indice}>
                    <span>{titulo || `Coluna ${indice + 1}`}</span>
                    <select value={mapeamento[indice] || ""} onChange={(evento) =>
                      alterarAjustes((anteriores) => ({ ...anteriores, [indice]: evento.target.value as CampoPlanilha | "" }))
                    }>
                      <option value="">Ignorar coluna</option>
                      {Object.entries(CAMPOS_PLANILHA).map(([campo, rotulo]) => (
                        <option key={campo} value={campo} disabled={
                          mapeamento[indice] !== campo && Object.values(mapeamento).includes(campo as CampoPlanilha)
                        }>{rotulo}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            )}
          </>
        )}
        <footer className="planilhas-dialogo-acoes">
          <Botao onClick={revisao && !resultado ? () => { alterarRevisao(undefined); alterarErro(""); } : fechar} disabled={ocupado}>
            {resultado ? "Fechar" : revisao ? "Voltar ao mapeamento" : "Cancelar"}
          </Botao>
          {revisao && !resultado ? (
            <Botao icone={Upload} variante="primario" onClick={() => leitura.data && importar.mutate(leitura.data.planilha)}
              carregando={importar.isPending} disabled={!revisao.contagem?.validos}>
              Confirmar importação
            </Botao>
          ) : previa && !resultado && (
            <Botao variante="primario" onClick={() => leitura.data && revisar.mutate(leitura.data.planilha)} carregando={revisar.isPending}
              disabled={!previa.linhasLidas || !Object.values(mapeamento).includes("nome")}>
              Revisar registros
            </Botao>
          )}
        </footer>
      </div>
    } />
  );
}
