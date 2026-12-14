import { useState, type FormEvent } from "react";
import { Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { Botao } from "../../components/ui/Botao";
import { LogoAdapti } from "../../components/ui/LogoAdapti";
import { cliente } from "./servico";
import "./acesso.css";

type TelaAcesso = "entrar" | "cadastro" | "esqueci" | "redefinir";
const minimoSenha = 12;

export function enderecoRetorno(recuperacao = false) {
  const retorno = new URL(window.location.pathname, window.location.origin);
  if (recuperacao) retorno.searchParams.set("recuperar", "1");
  return retorno.href;
}

export function Acesso({ esperando, recuperacao, autorizouRecuperacao, erroRetorno, sairDaRecuperacao }: {
  esperando:boolean;
  recuperacao:boolean;
  autorizouRecuperacao:boolean;
  erroRetorno:string;
  sairDaRecuperacao:()=>void;
}) {
  const [selecionada, selecionar] = useState<TelaAcesso>("entrar");
  const [email, alterarEmail] = useState("");
  const [senha, alterarSenha] = useState("");
  const [confirmacao, alterarConfirmacao] = useState("");
  const [mostrar, mostrarSenha] = useState(false);
  const [ocupado, definirOcupado] = useState(false);
  const [erro, avisar] = useState("");
  const [mensagem, informar] = useState("");
  const tela = recuperacao ? "redefinir" : selecionada;
  const novaSenha = tela === "cadastro" || tela === "redefinir";
  const titulo = {entrar:"Entrar", cadastro:"Criar conta", esqueci:"Recuperar senha", redefinir:"Definir nova senha"}[tela];

  function mudar(destino:TelaAcesso) {
    selecionar(destino);
    alterarSenha("");
    alterarConfirmacao("");
    mostrarSenha(false);
    avisar("");
    informar("");
  }

  async function enviar(evento:FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!cliente || ocupado || (recuperacao && !autorizouRecuperacao)) return;
    informar("");
    if (novaSenha && senha !== confirmacao) {
      avisar("As senhas precisam ser iguais.");
      return;
    }
    avisar("");
    definirOcupado(true);
    const enderecoEmail = email.trim();
    try {
      if (tela === "entrar") {
        const resultado = await cliente.auth.signInWithPassword({email:enderecoEmail, password:senha});
        if (resultado.error) avisar("Confira o e-mail, a senha e a confirmação do seu cadastro.");
      } else if (tela === "cadastro") {
        const resultado = await cliente.auth.signUp({
          email:enderecoEmail, password:senha, options:{emailRedirectTo:enderecoRetorno()},
        });
        if (resultado.error?.code === "weak_password") {
          avisar("Escolha uma senha mais forte. Use uma senha longa e exclusiva.");
        } else if (resultado.error && [429, 500, 502, 503, 504].includes(resultado.error.status ?? 0)) {
          avisar("Não foi possível enviar a confirmação agora. Tente novamente mais tarde.");
        } else {
          mudar("entrar");
          informar("Verifique sua caixa de entrada para confirmar o cadastro. O acesso depende de autorização da equipe.");
        }
      } else if (tela === "esqueci") {
        const resultado = await cliente.auth.resetPasswordForEmail(enderecoEmail, {redirectTo:enderecoRetorno(true)});
        if (resultado.error && [429, 500, 502, 503, 504].includes(resultado.error.status ?? 0)) {
          avisar("Não foi possível enviar o link agora. Tente novamente mais tarde.");
        } else {
          informar("Se houver uma conta para este e-mail, você receberá um link para trocar a senha. Abra-o no mesmo navegador.");
        }
      } else {
        const resultado = await cliente.auth.updateUser({password:senha});
        if (resultado.error) {
          avisar("Não foi possível alterar a senha. Use uma senha nova ou solicite outro link.");
          return;
        }
        alterarSenha("");
        alterarConfirmacao("");
        const saida = await cliente.auth.signOut({scope:"global"});
        if (saida.error) {
          const local = await cliente.auth.signOut({scope:"local"});
          if (local.error) {
            avisar("Senha atualizada. Feche esta aba e solicite um novo link se ainda precisar recuperar o acesso.");
            return;
          }
        }
        sairDaRecuperacao();
        mudar("entrar");
        informar("Senha atualizada. Entre com a nova senha.");
      }
    } catch {
      avisar("Não foi possível conectar ao serviço de acesso. Tente novamente.");
    } finally {
      definirOcupado(false);
    }
  }

  async function entrarComGoogle() {
    if (!cliente || ocupado) return;
    definirOcupado(true);
    avisar("");
    try {
      const resultado = await cliente.auth.signInWithOAuth({provider:"google", options:{redirectTo:enderecoRetorno()}});
      if (resultado.error) avisar("Não foi possível iniciar o login com Google.");
    } catch {
      avisar("Não foi possível iniciar o login com Google.");
    } finally {
      definirOcupado(false);
    }
  }

  return <main className="entrada-comercial">
    <div className="entrada-marca"><LogoAdapti/><h1>Adapti</h1></div>
    <section className="entrada-painel" aria-label={titulo}>
      {!cliente ? <p role="alert">A configuração de acesso corporativo está incompleta.</p>
        : esperando ? <p role="status">Carregando sessão…</p>
        : recuperacao && !autorizouRecuperacao ? <>
          <p role="alert">Este link de recuperação está indisponível. Solicite outro link para continuar.</p>
          <Botao carregando={ocupado} onClick={async()=>{
            definirOcupado(true);
            try {
              const resultado = await cliente?.auth.signOut({scope:"local"});
              if (resultado?.error) throw resultado.error;
              sairDaRecuperacao();
              mudar("esqueci");
            } catch {
              avisar("Não foi possível encerrar a sessão. Tente novamente.");
            } finally {
              definirOcupado(false);
            }
          }}>Solicitar novo link</Botao>
          {erro && <p className="entrada-erro" role="alert">{erro}</p>}
        </> : <>
          {tela !== "entrar" && <h2>{titulo}</h2>}
          {erroRetorno && tela === "entrar" && <p className="entrada-erro" role="alert">{erroRetorno}</p>}
          {tela === "cadastro" && <p>Use o e-mail autorizado pela equipe.</p>}
          <form onSubmit={enviar}>
            {tela !== "redefinir" && <label className="campo">E-mail
              <span className="entrada-campo"><Mail size={19} aria-hidden="true"/>
                <input type="email" autoComplete="email" maxLength={254} required value={email}
                  onChange={evento=>alterarEmail(evento.target.value)} placeholder="Seu e-mail"/>
              </span>
            </label>}
            {tela !== "esqueci" && <div className="entrada-senhas">
              <label className="campo" htmlFor="senha-adapti">{novaSenha ? "Nova senha" : "Senha"}</label>
              <div className="entrada-campo"><LockKeyhole size={19} aria-hidden="true"/>
                <input id="senha-adapti" type={mostrar ? "text" : "password"} autoComplete={novaSenha ? "new-password" : "current-password"}
                  value={senha} onChange={evento=>alterarSenha(evento.target.value)} placeholder="Sua senha"
                  minLength={novaSenha ? minimoSenha : undefined} required aria-describedby={novaSenha ? "regras-senha-adapti" : undefined}/>
                <button type="button" className="comercial-icone" aria-label={mostrar ? "Ocultar senha" : "Mostrar senha"}
                  aria-pressed={mostrar} onClick={()=>mostrarSenha(!mostrar)}>
                  {mostrar ? <EyeOff size={19}/> : <Eye size={19}/>}
                </button>
              </div>
              {novaSenha && <>
                <small id="regras-senha-adapti">Use pelo menos {minimoSenha} caracteres.</small>
                <label className="campo">Confirmar senha
                  <span className="entrada-campo"><LockKeyhole size={19} aria-hidden="true"/>
                    <input type={mostrar ? "text" : "password"} autoComplete="new-password" required
                      value={confirmacao} onChange={evento=>alterarConfirmacao(evento.target.value)}/>
                  </span>
                </label>
              </>}
            </div>}
            {erro && <p className="entrada-erro" role="alert">{erro}</p>}
            {mensagem && <p className="entrada-confirmacao" role="status">{mensagem}</p>}
            <Botao type="submit" variante="primario" carregando={ocupado}>{tela === "esqueci" ? "Enviar link de recuperação" : titulo}</Botao>
          </form>
          {tela === "entrar" && <div className="entrada-opcoes">
            <Botao variante="discreto" disabled={ocupado} onClick={()=>mudar("esqueci")}>Esqueci minha senha</Botao>
            <Botao variante="discreto" disabled={ocupado} onClick={()=>mudar("cadastro")}>Criar conta</Botao>
          </div>}
          {tela === "entrar" && import.meta.env.VITE_LOGIN_GOOGLE === "true" &&
            <Botao className="entrada-google" disabled={ocupado} onClick={()=>void entrarComGoogle()}>Entrar com Google</Botao>}
          {tela !== "entrar" && !recuperacao &&
            <Botao variante="discreto" disabled={ocupado} onClick={()=>mudar("entrar")}>Voltar ao login</Botao>}
        </>}
    </section>
  </main>;
}
