import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileCheck2,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { LGPD_CURRENT_VERSION } from '../services/auditLogs';

interface LgpdPageProps {
  isAuthenticated: boolean;
  mustAccept: boolean;
  acceptedAt?: string | null;
  acceptedVersion?: string | null;
  userName?: string | null;
  onAcceptTerms?: () => Promise<void>;
  onBack: () => void;
}

export const LgpdPage: React.FC<LgpdPageProps> = ({
  isAuthenticated,
  mustAccept,
  acceptedAt,
  acceptedVersion,
  userName,
  onAcceptTerms,
  onBack,
}) => {
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (!onAcceptTerms || !checked) return;
    setError(null);
    setSubmitting(true);
    try {
      await onAcceptTerms();
    } catch {
      setError('Não foi possível registrar o aceite agora. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-hemera-portal min-h-screen px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#00609e] text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#00609e]">
                Hemera Gestão · Governança e Compliance
              </p>
              <h1 className="font-display text-xl font-bold text-slate-900 sm:text-2xl">
                Política de Privacidade, LGPD e Termo de Uso
              </h1>
            </div>
          </div>

          {!mustAccept && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {isAuthenticated ? 'Voltar ao Portal' : 'Voltar ao Login'}
            </button>
          )}
        </div>

        {mustAccept && (
          <div className="rounded-xl border border-[#48a6f7]/40 bg-sky-50/80 p-4 text-xs text-slate-900">
            <p className="font-semibold text-[#00609e]">
              Ciência Obrigatória de Primeiro Acesso ({userName || 'Usuário'})
            </p>
            <p className="mt-1 leading-relaxed text-slate-700">
              Para liberar o acesso às unidades, indicadores e contratos do portal, leia os termos abaixo e registre sua ciência eletrônica (versão {LGPD_CURRENT_VERSION}).
            </p>
          </div>
        )}

        {acceptedAt && !mustAccept && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
            <span className="inline-flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
              Termo aceito eletronicamente (Versão {acceptedVersion || LGPD_CURRENT_VERSION})
            </span>
            <span className="font-mono text-[11px] text-emerald-800">
              Registrado em {new Date(acceptedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (Brasília)
            </span>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6 text-sm leading-relaxed text-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4 text-xs text-slate-500">
            <span>Controladora: Hemera Gestão em Saúde</span>
            <span className="font-mono">Versão vigente: {LGPD_CURRENT_VERSION} · Lei nº 13.709/2018</span>
          </div>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              1. Finalidade do Tratamento de Dados e Auditoria
            </h2>
            <p>
              Os dados pessoais e registros operacionais tratados neste portal destinam-se exclusivamente à autenticação segura de usuários autorizados, ao controle de acesso por unidade de saúde/projeto (RBAC), à rastreabilidade de alterações em indicadores assistenciais e contratos administrativos e à prestação de contas institucional.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              2. Base Legal Aplicável (Art. 7º da LGPD)
            </h2>
            <p>
              O tratamento fundamenta-se na <strong>execução de contrato e procedimentos preliminares</strong> vinculados à gestão das unidades de saúde (Art. 7º, V), no <strong>cumprimento de obrigação legal ou regulatória</strong> aplicável à prestação de contas no setor público de saúde (Art. 7º, II) e no <strong>legítimo interesse</strong> para segurança da informação, integridade de registros e prevenção a fraudes ou acessos indevidos (Art. 7º, IX).
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              3. Dados Pessoais Coletados e Trilha de Auditoria
            </h2>
            <p>São mantidos estritamente os dados necessários à governança do portal:</p>
            <ul className="list-disc pl-5 space-y-1 text-slate-700">
              <li>
                <strong>Dados cadastrais de acesso:</strong> nome completo, e-mail corporativo/institucional, cargo, empresa, setor/unidade de lotação, perfil de permissão, data de validade do acesso e histórico de criação/inativação.
              </li>
              <li>
                <strong>Logs imutáveis de segurança e auditoria:</strong> data e hora (UTC e fuso America/Sao_Paulo), identificador do usuário, rota acessada, eventos de autenticação (sucesso, bloqueio por expiração ou inatividade, logout), inclusões, edições e exclusões de registros e ações de upload/download de documentos contratuais.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              4. Prazo de Retenção e Segurança da Informação
            </h2>
            <p>
              Os registros de auditoria são armazenados em coleção de apensamento contínuo (<em>append-only</em>), protegida contra alteração ou exclusão por usuários finais, sendo mantidos pelo prazo necessário ao cumprimento das obrigações contratuais de gestão, fiscalização pelos órgãos de controle e defesa regular de direitos. Contas com prazo determinado têm o acesso automaticamente bloqueado no servidor após a data/hora de expiração configurada.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              5. Termo de Uso e Sigilo Profissional
            </h2>
            <p>
              O acesso é pessoal, intransferível e restrito às unidades e ações expressamente autorizadas ao seu perfil. É vedado compartilhar credenciais, tentar contornar restrições de permissão ou extrair documentos contratuais e relatórios fora das finalidades institucionais da Hemera Gestão e dos entes contratantes.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              6. Direitos do Titular e Canal de Contato (Encarregado / DPO)
            </h2>
            <p>
              Nos termos do Art. 18 da LGPD, o titular poderá solicitar confirmação de tratamento, acesso aos seus dados cadastrais, correção de dados incompletos ou desatualizados e esclarecimentos sobre compartilhamento e retenção diretamente junto à equipe de governança da Hemera Gestão:
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                <Mail className="h-3.5 w-3.5 text-[#00609e]" />
                privacidade@hemeragestao.com.br
              </span>
              <span aria-hidden="true" className="text-slate-300">|</span>
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-[#00609e]" />
                Canal exclusivo de Encarregado (DPO) · Hemera Gestão
              </span>
            </div>
          </section>

          {mustAccept && onAcceptTerms && (
            <div className="border-t border-slate-200 pt-5 space-y-4">
              <label className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#00609e] focus:ring-[#00609e]"
                />
                <span className="text-xs leading-relaxed text-slate-800">
                  Declaro que li e compreendi a <strong>Política de Privacidade, Regras de LGPD e Termo de Uso</strong> do Portal Hemera Gestão (Versão {LGPD_CURRENT_VERSION}), estando ciente do registro imutável de auditoria das minhas ações de acesso, consulta, inclusão, alteração, exclusão, upload e download.
                </span>
              </label>

              {error && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={!checked || submitting}
                  onClick={() => void handleConfirm()}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#00609e] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#004b7d] disabled:opacity-50 cursor-pointer"
                >
                  <FileCheck2 className="h-4 w-4" />
                  {submitting ? 'Registrando aceite...' : 'Confirmar Ciência e Acessar o Portal'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
