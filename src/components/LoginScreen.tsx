import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import {
  changeCurrentUserPassword,
  resendVerificationEmail,
  resetUserPassword,
  signInAdminWithGoogle,
  signInWithEmailPassword,
  signOutAdmin,
} from '../firebase';

interface LoginScreenProps {
  blockedMessage?: string | null;
  pendingEmailVerifyUser?: User | null;
  mustChangePasswordUser?: {
    firebaseUser: User;
    nome: string;
    email: string;
  } | null;
  onPasswordChanged: () => Promise<void>;
  onRefreshVerification: () => Promise<void>;
  onOpenLgpd: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  blockedMessage,
  pendingEmailVerifyUser,
  mustChangePasswordUser,
  onPasswordChanged,
  onRefreshVerification,
  onOpenLgpd,
}) => {
  const [authTab, setAuthTab] = useState<'google' | 'email'>('google');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await signInAdminWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('popup-closed-by-user')) {
        setLocalError('Autenticação cancelada antes da conclusão.');
      } else if (msg.includes('unauthorized-domain')) {
        setLocalError(
          'Domínio não autorizado no Firebase Auth. Verifique Authentication > Settings > Authorized domains.'
        );
      } else {
        setLocalError('Não foi possível entrar com a conta Google. Tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMsg(null);
    if (!email.trim() || !password) {
      setLocalError('Informe seu e-mail corporativo e senha.');
      return;
    }
    setLoading(true);
    try {
      await signInWithEmailPassword(email, password);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('invalid-credential') || msg.includes('wrong-password') || msg.includes('user-not-found')) {
        setLocalError('E-mail ou senha inválidos, ou usuário ainda não habilitado no Firebase Auth.');
      } else if (msg.includes('too-many-requests')) {
        setLocalError('Muitas tentativas seguidas. Aguarde alguns minutos ou redefina a senha.');
      } else {
        setLocalError('Falha ao autenticar com e-mail e senha.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setLocalError(null);
    setInfoMsg(null);
    if (!email.trim()) {
      setLocalError('Digite seu e-mail acima para receber o link de redefinição de senha.');
      return;
    }
    setLoading(true);
    try {
      await resetUserPassword(email);
      setInfoMsg('E-mail de redefinição de senha enviado. Verifique sua caixa de entrada.');
    } catch {
      setLocalError('Não foi possível enviar o e-mail de redefinição. Verifique o endereço digitado.');
    } finally {
      setLoading(false);
    }
  };

  const handleForceChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mustChangePasswordUser) return;
    setLocalError(null);
    if (newPass.length < 8) {
      setLocalError('A nova senha deve ter pelo menos 8 caracteres.');
      return;
    }
    if (newPass !== confirmPass) {
      setLocalError('A confirmação da senha não confere.');
      return;
    }
    setLoading(true);
    try {
      await changeCurrentUserPassword(mustChangePasswordUser.firebaseUser, newPass);
      await onPasswordChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('requires-recent-login')) {
        setLocalError('Por segurança, saia e entre novamente antes de redefinir sua senha.');
      } else {
        setLocalError('Não foi possível atualizar a senha. Tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  const activeError = localError || blockedMessage;

  return (
    <div className="bg-hemera-login flex min-h-screen flex-col justify-between px-4 py-8 sm:px-6">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <div className="rounded-xl border border-[#48a6f7]/25 bg-white p-6 shadow-2xl shadow-slate-950/40 sm:p-8">
          <div className="flex flex-col items-center text-center">
            {!logoFailed ? (
              <img
                src={`${import.meta.env.BASE_URL}assets/hemera-logo.png`}
                alt="Hêmera Gestão — Governança, Estratégia e Performance"
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="max-h-36 w-auto object-contain select-none"
              />
            ) : (
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#00609e] text-white shadow-sm shadow-[#00609e]/30">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div className="text-left">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#00609e]">
                    Hemera Gestão em Saúde
                  </p>
                  <p className="font-display text-lg font-bold text-slate-900">
                    Portal Gerencial
                  </p>
                </div>
              </div>
            )}
            <h1 className="mt-3 font-display text-base font-bold text-slate-900">
              Portal Gerencial e Contratos
            </h1>
          </div>

          {mustChangePasswordUser ? (
            <form onSubmit={(e) => void handleForceChangePassword(e)} className="mt-6 space-y-4">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                <p className="font-semibold">Troca Obrigatória de Senha no Primeiro Acesso</p>
                <p className="mt-1">
                  Olá, <strong>{mustChangePasswordUser.nome}</strong> ({mustChangePasswordUser.email}). Defina uma nova senha pessoal (mínimo 8 caracteres) para continuar.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Nova Senha</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 outline-none transition-colors focus:border-[#00609e] focus:ring-2 focus:ring-[#48a6f7]/25"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Confirmar Nova Senha
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPass}
                  onChange={(e) => setConfirmPass(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 outline-none transition-colors focus:border-[#00609e] focus:ring-2 focus:ring-[#48a6f7]/25"
                />
              </div>

              {activeError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {activeError}
                </div>
              )}

              <div className="flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#004b7d] disabled:opacity-60 cursor-pointer"
                >
                  <KeyRound className="h-4 w-4" />
                  {loading ? 'Salvando nova senha...' : 'Atualizar Senha e Continuar'}
                </button>
                <button
                  type="button"
                  onClick={() => void signOutAdmin()}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sair
                </button>
              </div>
            </form>
          ) : pendingEmailVerifyUser ? (
            <div className="mt-6 space-y-4">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-2">
                <p className="font-semibold">Verificação de E-mail Necessária</p>
                <p>
                  A conta <span className="font-mono font-semibold">{pendingEmailVerifyUser.email}</span> ainda não foi verificada. Clique no link enviado para sua caixa de entrada e depois confirme abaixo.
                </p>
              </div>

              {infoMsg && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
                  {infoMsg}
                </div>
              )}
              {activeError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {activeError}
                </div>
              )}

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void onRefreshVerification()}
                  className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#004b7d] cursor-pointer"
                >
                  Já verifiquei meu e-mail — Entrar
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setLoading(true);
                    try {
                      await resendVerificationEmail(pendingEmailVerifyUser);
                      setInfoMsg('Novo e-mail de verificação enviado.');
                    } catch {
                      setLocalError('Aguarde um momento antes de reenviar o e-mail.');
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Reenviar e-mail de verificação
                </button>
                <button
                  type="button"
                  onClick={() => void signOutAdmin()}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Trocar conta
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-6 space-y-5">
              <p className="text-xs leading-relaxed text-slate-600">
                Ambiente restrito a usuários previamente cadastrados pelo Master Admin. Todas as sessões e operações são auditadas conforme a LGPD.
              </p>

              {activeError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs font-medium text-red-800"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{activeError}</span>
                </div>
              )}

              {infoMsg && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
                  {infoMsg}
                </div>
              )}

              <div className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('google');
                    setLocalError(null);
                  }}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    authTab === 'google'
                      ? 'bg-white text-[#00609e] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Conta Google
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('email');
                    setLocalError(null);
                  }}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    authTab === 'email'
                      ? 'bg-white text-[#00609e] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  E-mail e Senha
                </button>
              </div>

              {authTab === 'google' ? (
                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleGoogleSignIn()}
                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#004b7d] disabled:opacity-60 cursor-pointer"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {loading ? 'Conectando...' : 'Entrar com Conta Google Autorizada'}
                  </button>
                </div>
              ) : (
                <form onSubmit={(e) => void handleEmailSignIn(e)} className="space-y-3.5">
                  <div>
                    <label htmlFor="login-email" className="block text-xs font-medium text-slate-700">
                      E-mail Corporativo
                    </label>
                    <input
                      id="login-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="usuario@hemeragestao.com.br"
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 outline-none transition-colors focus:border-[#00609e] focus:ring-2 focus:ring-[#48a6f7]/25"
                    />
                  </div>
                  <div>
                    <label htmlFor="login-password" className="block text-xs font-medium text-slate-700">
                      Senha
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 outline-none transition-colors focus:border-[#00609e] focus:ring-2 focus:ring-[#48a6f7]/25"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#004b7d] disabled:opacity-60 cursor-pointer"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {loading ? 'Autenticando...' : 'Entrar no Portal'}
                  </button>
                  <div className="text-right">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleForgotPassword()}
                      className="text-[11px] font-medium text-[#00609e] hover:underline cursor-pointer"
                    >
                      Esqueci ou quero definir minha senha
                    </button>
                  </div>
                </form>
              )}

              <div className="border-t border-slate-100 pt-4 text-center">
                <button
                  type="button"
                  onClick={onOpenLgpd}
                  className="text-xs font-medium text-[#00609e] hover:underline cursor-pointer"
                >
                  Regras de LGPD, Privacidade e Termo de Uso
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="mx-auto mt-6 w-full max-w-md text-center text-[11px] text-sky-100/80">
        Hemera Gestão em Saúde · Acesso protegido e auditado (LGPD Lei nº 13.709/2018)
      </footer>
    </div>
  );
};
