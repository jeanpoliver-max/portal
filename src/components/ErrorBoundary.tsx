import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Erro inesperado ao carregar o painel.',
    };
  }

  render() {
    if (this.state.hasError) {
      let friendlyMessage =
        'Ocorreu uma falha de comunicação ou permissão ao acessar os dados do painel.';
      if (this.state.errorMessage.includes('Quota exceeded')) {
        friendlyMessage =
          'O limite diário gratuito de leituras/gravações do Firestore foi atingido. A cota é redefinida automaticamente à meia-noite (horário do Pacífico).';
      } else if (this.state.errorMessage.includes('Missing or insufficient permissions')) {
        friendlyMessage =
          'Permissão insuficiente para executar esta operação. Verifique se entrou com a conta Google administradora.';
      }

      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
          <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-3 text-red-700">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h1 className="font-display text-base font-bold text-slate-900">
                Não foi possível concluir a operação
              </h1>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-slate-600">{friendlyMessage}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Recarregar Painel
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
