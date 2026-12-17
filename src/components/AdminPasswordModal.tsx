import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { LogOut, ShieldCheck, X } from 'lucide-react';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  checkIsAdminUser,
  signInAdminWithGoogle,
  signOutAdmin,
} from '../firebase';

interface AdminPasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (user: User) => void;
  authUser: User | null;
  isAuthorized: boolean;
}

export const AdminPasswordModal: React.FC<AdminPasswordModalProps> = ({
  isOpen,
  onClose,
  onAuthenticated,
  authUser,
  isAuthorized,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleGoogleLogin = async () => {
    setError('');
    setLoading(true);
    try {
      const user = await signInAdminWithGoogle();
      const allowed = await checkIsAdminUser(user);
      if (allowed) {
        onAuthenticated(user);
      } else {
        setError(
          `A conta ${user.email || 'selecionada'} não tem permissão administrativa para editar a base.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('popup-closed-by-user')) {
        setError('Login cancelado antes da conclusão.');
      } else if (msg.includes('unauthorized-domain')) {
        setError(
          'Domínio ainda não autorizado no Firebase Authentication. Adicione este domínio em Authentication > Settings > Authorized domains no Console do Firebase.'
        );
      } else {
        setError('Não foi possível autenticar com o Google. Tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchAccount = async () => {
    setError('');
    setLoading(true);
    try {
      await signOutAdmin();
      await handleGoogleLogin();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-login-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-lg">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0F4C5C]/10 text-[#0F4C5C]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="admin-login-title"
                className="font-display text-lg font-bold text-slate-900"
              >
                Área Administrativa
              </h2>
              <p className="text-xs text-slate-500">
                Autenticação em nuvem protegida pelo Firebase Auth.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setError('');
              onClose();
            }}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            aria-label="Fechar janela de login"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {authUser && !isAuthorized ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              <p className="font-semibold">Conta conectada sem permissão de edição</p>
              <p className="mt-1">
                Você entrou como <span className="font-mono font-semibold">{authUser.email}</span>.
                Entre com a conta administradora autorizada ({BOOTSTRAPPED_ADMIN_EMAIL}) para gerenciar os dados na nuvem.
              </p>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-slate-600">
              A visualização pública do painel funciona sem login para reuniões. Para cadastrar, editar ou excluir indicadores salvos na nuvem, entre com sua conta Google administradora.
            </p>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <div className="flex flex-col gap-2.5 pt-1">
            {authUser && !isAuthorized ? (
              <button
                type="button"
                disabled={loading}
                onClick={handleSwitchAccount}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0B3A47] disabled:opacity-60 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                {loading ? 'Conectando...' : 'Trocar Conta Google'}
              </button>
            ) : (
              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleLogin}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0B3A47] disabled:opacity-60 cursor-pointer"
              >
                {loading ? 'Autenticando com Google...' : 'Entrar com Google'}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setError('');
                onClose();
              }}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer"
            >
              Voltar ao Painel Público
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
