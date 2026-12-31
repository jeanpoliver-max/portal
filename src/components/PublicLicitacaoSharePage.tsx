import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarCheck2,
  CalendarClock,
  CheckCircle2,
  Download,
  FileText,
  Landmark,
  Loader2,
  MapPin,
  MessageCircle,
  Stethoscope,
} from 'lucide-react';
import {
  DEFAULT_HEMERA_WHATSAPP_DISPLAY,
  buildWhatsappUrl,
  downloadPublicLicitacaoResumoPdf,
  formatWhatsappDisplay,
  getPublicLicitacaoShare,
} from '../services/licitacoes';
import { PublicLicitacaoShare } from '../types/dashboard';

interface PublicLicitacaoSharePageProps {
  token: string;
}

function formatCurrencyBr(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return 'A consultar';
  return val.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function formatDateTimePtBr(raw: string): string {
  if (!raw) return 'A definir';
  const datePart = raw.slice(0, 10);
  const m = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return raw;
  const timePart = raw.length >= 16 && raw[10] === 'T' ? ` às ${raw.slice(11, 16)}` : '';
  return `${m[3]}/${m[2]}/${m[1]}${timePart}`;
}

function getDeadlineBadgeInfo(raw: string): {
  label: string;
  toneClass: string;
} | null {
  if (!raw) return null;
  const m = raw.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59);
  const now = new Date();
  const diffDays = Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return {
      label: 'Prazo encerrado',
      toneClass: 'border-rose-200 bg-rose-50 text-rose-700',
    };
  }
  if (diffDays === 0) {
    return {
      label: 'Encerra hoje',
      toneClass: 'border-amber-200 bg-amber-50 text-amber-800',
    };
  }
  if (diffDays <= 5) {
    return {
      label: `Faltam ${diffDays} ${diffDays === 1 ? 'dia' : 'dias'}`,
      toneClass: 'border-amber-200 bg-amber-50 text-amber-800',
    };
  }
  return {
    label: `Em aberto · ${diffDays} dias`,
    toneClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  };
}

function formatBytes(bytes: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const PublicLicitacaoSharePage: React.FC<PublicLicitacaoSharePageProps> = ({
  token,
}) => {
  const [loading, setLoading] = useState(true);
  const [share, setShare] = useState<PublicLicitacaoShare | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setShare(null);
    setPdfError(null);

    getPublicLicitacaoShare(token)
      .then((data) => {
        if (!active) return;
        setShare(data);
        if (data) {
          const titlePrefix = data.numero_edital || data.orgao || 'Resumo do Edital';
          document.title = `${titlePrefix} — Hêmera Gestão`;
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const localDisplay = useMemo(() => {
    if (!share) return '';
    return [share.municipio, share.estado].filter(Boolean).join(' / ');
  }, [share]);

  const whatsappDisplay = useMemo(
    () => formatWhatsappDisplay(share?.whatsapp_contato || DEFAULT_HEMERA_WHATSAPP_DISPLAY),
    [share?.whatsapp_contato]
  );

  const confirmWhatsAppUrl = useMemo(() => {
    if (!share) return '#';
    const editalLabel = share.numero_edital
      ? `Edital ${share.numero_edital}`
      : share.modalidade || 'Edital';
    const parts = [
      `Olá! Analisei o resumo do ${editalLabel}`,
      share.orgao ? `(${share.orgao}${localDisplay ? ` - ${localDisplay}` : ''})` : '',
      'e tenho interesse em participar / confirmar o credenciamento.',
    ].filter(Boolean);
    return buildWhatsappUrl(share.whatsapp_contato, parts.join(' '));
  }, [share, localDisplay]);

  const doubtWhatsAppUrl = useMemo(() => {
    if (!share) return '#';
    const editalLabel = share.numero_edital
      ? `Edital ${share.numero_edital}`
      : share.modalidade || 'Edital';
    const parts = [
      `Olá! Tenho uma dúvida sobre o ${editalLabel}`,
      share.orgao ? `(${share.orgao}${localDisplay ? ` - ${localDisplay}` : ''}).` : '.',
      'Pode me ajudar?',
    ].filter(Boolean);
    return buildWhatsappUrl(share.whatsapp_contato, parts.join(' '));
  }, [share, localDisplay]);

  const handleDownloadPdf = async () => {
    if (!share || downloadingPdf) return;
    setDownloadingPdf(true);
    setPdfError(null);
    try {
      await downloadPublicLicitacaoResumoPdf(share);
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : 'Não foi possível baixar o PDF de resumo agora. Tente novamente.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#f1f5f9] px-4 py-12">
        <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-white px-7 py-8 text-center shadow-sm">
          {!logoFailed && (
            <img
              src={`${import.meta.env.BASE_URL}assets/hemera-favicon.png`}
              alt="Hêmera Gestão"
              onError={() => setLogoFailed(true)}
              className="h-14 w-14 rounded-xl object-contain"
            />
          )}
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <Loader2 className="h-4 w-4 animate-spin text-[#00609e]" />
            Carregando resumo do edital...
          </div>
        </div>
      </div>
    );
  }

  if (!share) {
    const fallbackWa = buildWhatsappUrl(
      DEFAULT_HEMERA_WHATSAPP_DISPLAY,
      'Olá! Tentei acessar um link de resumo de edital da Hêmera Gestão, mas ele apareceu como indisponível.'
    );
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#f1f5f9] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100">
            {!logoFailed ? (
              <img
                src={`${import.meta.env.BASE_URL}assets/hemera-favicon.png`}
                alt="Hêmera Gestão"
                onError={() => setLogoFailed(true)}
                className="h-10 w-10 object-contain"
              />
            ) : (
              <AlertCircle className="h-7 w-7 text-slate-500" />
            )}
          </div>
          <h1 className="font-display text-lg font-bold text-slate-900">
            Link indisponível ou expirado
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Este resumo de edital não está mais ativo ou o endereço informado está incompleto.
            Caso precise de uma nova cópia, fale diretamente com a equipe da Hêmera Gestão.
          </p>
          <a
            href={fallbackWa}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-6 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#16a34a] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#15803d]"
          >
            <MessageCircle className="h-4 w-4" />
            Falar no WhatsApp ({DEFAULT_HEMERA_WHATSAPP_DISPLAY})
          </a>
        </div>
      </div>
    );
  }

  const deadlineBadge = getDeadlineBadgeInfo(share.data_limite_credenciamento);
  const canDownloadPdf = Boolean(
    share.permitir_download_pdf &&
      share.resumo_pdf_nome &&
      share.resumo_pdf_partes &&
      share.resumo_pdf_partes > 0
  );
  const updatedDateShort = share.updated_at ? formatDateTimePtBr(share.updated_at).slice(0, 10) : '';

  return (
    <div className="min-h-screen bg-[#f1f5f9] text-slate-900 pb-40">
      <div className="mx-auto w-full max-w-[540px] sm:py-6 sm:px-4">
        {/* Cabeçalho escuro institucional Hêmera */}
        <header className="relative overflow-hidden bg-gradient-to-br from-[#06182c] via-[#0a2540] to-[#003b66] px-5 pt-5 pb-6 text-white sm:rounded-t-3xl shadow-lg">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 -right-12 h-48 w-48 rounded-full bg-[#48a6f7]/15 blur-2xl"
          />

          <div className="relative flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {!logoFailed && (
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white p-1.5 shadow-sm">
                  <img
                    src={`${import.meta.env.BASE_URL}assets/hemera-favicon.png`}
                    alt="Hêmera Gestão"
                    onError={() => setLogoFailed(true)}
                    className="h-full w-full object-contain"
                  />
                </div>
              )}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#93d0ff]">
                  Hêmera Gestão
                </p>
                <p className="text-[11px] text-slate-300">Resumo de Edital</p>
              </div>
            </div>

            <div className="text-right">
              {share.numero_edital && (
                <p className="text-xs font-semibold text-white">
                  Edital {share.numero_edital}
                </p>
              )}
              {updatedDateShort && (
                <p className="mt-0.5 text-[11px] tabular-nums text-slate-300">
                  {updatedDateShort}
                </p>
              )}
            </div>
          </div>

          <div className="relative mt-5">
            <p className="text-xs font-medium text-sky-200/95">
              {share.destinatario_nome
                ? `${share.destinatario_nome}, aqui está o resumo do edital`
                : 'Confira as informações principais para validação'}
            </p>
            <h1 className="mt-1 font-display text-xl font-bold leading-snug text-white sm:text-2xl">
              {share.orgao || (share.numero_edital ? `Edital ${share.numero_edital}` : 'Processo Licitatório')}
            </h1>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
              {localDisplay && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-[#7cc4ff]" />
                  {localDisplay}
                </span>
              )}
              {share.modalidade && (
                <span className="inline-flex items-center gap-1">
                  <Landmark className="h-3.5 w-3.5 text-[#7cc4ff]" />
                  {share.modalidade}
                </span>
              )}
            </div>

            {share.valor_estimado !== null && (
              <div className="mt-4 pt-3.5 border-t border-white/10">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-300">
                  Valor estimado do edital
                </p>
                <p className="mt-0.5 font-display text-2xl font-bold tracking-tight tabular-nums text-white sm:text-3xl">
                  {formatCurrencyBr(share.valor_estimado)}
                </p>
              </div>
            )}
          </div>
        </header>

        {/* Corpo de cartões empilhados */}
        <main className="space-y-3.5 px-3.5 pt-4 sm:px-0">
          {/* Destaque imediato: Abertura e Vigência / Prazo Limite */}
          {(share.data_sessao || share.data_limite_credenciamento) && (
            <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Datas Importantes do Edital
                </p>
                {deadlineBadge && (
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${deadlineBadge.toneClass}`}
                  >
                    {deadlineBadge.label}
                  </span>
                )}
              </div>

              <div
                className={`grid gap-3 ${
                  share.data_sessao && share.data_limite_credenciamento
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : 'grid-cols-1'
                }`}
              >
                {share.data_sessao && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#e6f2fb] text-[#00609e]">
                      <CalendarClock className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-slate-500">
                        Abertura do edital / credenciamento
                      </p>
                      <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                        {formatDateTimePtBr(share.data_sessao)}
                      </p>
                    </div>
                  </div>
                )}

                {share.data_limite_credenciamento && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-emerald-100 bg-emerald-50/50 p-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                      <CalendarCheck2 className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-emerald-800">
                        Prazo limite / Vigência
                      </p>
                      <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                        {formatDateTimePtBr(share.data_limite_credenciamento)}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Tabela de Especialidades e Valores (Valor Hora / Valor Pago) */}
          {share.especialidades_valores.length > 0 && (
            <section className="rounded-2xl border border-slate-200/90 bg-white shadow-sm overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <div className="flex items-center gap-2">
                  <Stethoscope className="h-4 w-4 text-[#00609e]" />
                  <h2 className="font-display text-sm font-bold text-slate-900">
                    Especialidades e Valores
                  </h2>
                </div>
                <span className="text-xs font-medium tabular-nums text-slate-500">
                  {share.especialidades_valores.length}{' '}
                  {share.especialidades_valores.length === 1 ? 'item' : 'itens'}
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {share.especialidades_valores.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 leading-snug">
                        {item.especialidade}
                      </p>
                      {item.observacao && (
                        <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
                          {item.observacao}
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-bold tabular-nums text-[#003b66]">
                        {item.valor_hora !== null ? formatCurrencyBr(item.valor_hora) : 'A definir'}
                      </p>
                      {item.unidade_valor && (
                        <p className="text-[11px] text-slate-500">{item.unidade_valor}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Datas e Informações do Processo */}
          <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
            <h2 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
              Informações do Edital
            </h2>
            <dl className="space-y-3 text-sm">
              {share.data_sessao && (
                <div className="flex items-start gap-3">
                  <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                  <div>
                    <dt className="text-xs text-slate-500">Data da sessão / credenciamento</dt>
                    <dd className="font-semibold tabular-nums text-slate-900">
                      {formatDateTimePtBr(share.data_sessao)}
                    </dd>
                  </div>
                </div>
              )}

              {share.numero_edital && (
                <div className="flex items-start gap-3">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                  <div>
                    <dt className="text-xs text-slate-500">Número do edital</dt>
                    <dd className="font-semibold text-slate-900">{share.numero_edital}</dd>
                  </div>
                </div>
              )}

              {share.orgao && (
                <div className="flex items-start gap-3">
                  <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                  <div>
                    <dt className="text-xs text-slate-500">Órgão contratante</dt>
                    <dd className="font-semibold text-slate-900">{share.orgao}</dd>
                  </div>
                </div>
              )}

              {localDisplay && (
                <div className="flex items-start gap-3">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                  <div>
                    <dt className="text-xs text-slate-500">Município / UF</dt>
                    <dd className="font-semibold text-slate-900">{localDisplay}</dd>
                  </div>
                </div>
              )}

              {share.modalidade && (
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                  <div>
                    <dt className="text-xs text-slate-500">Modalidade</dt>
                    <dd className="font-semibold text-slate-900">{share.modalidade}</dd>
                  </div>
                </div>
              )}
            </dl>
          </section>

          {/* Descrição Básica / Resumo do Objeto */}
          {share.resumo && (
            <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
              <h2 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                Resumo do Objeto
              </h2>
              <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">
                {share.resumo}
              </p>
            </section>
          )}

          {/* Feedback de erro ao baixar PDF (se houver) */}
          {pdfError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {pdfError}
            </div>
          )}

          {/* Rodapé institucional com telefone de contato */}
          <footer className="flex items-center justify-between px-1 pt-1 pb-2 text-xs text-slate-500">
            <div>
              <p className="font-semibold text-slate-700">Hêmera Gestão</p>
              <p className="text-[11px] text-slate-500">
                Validação de oportunidade · Licitações e Credenciamentos
              </p>
            </div>
            <span className="font-semibold tabular-nums text-slate-700">{whatsappDisplay}</span>
          </footer>
        </main>
      </div>

      {/* Barra fixa inferior (zona do polegar no celular) */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/90 bg-white/95 backdrop-blur-md shadow-[0_-6px_20px_rgba(15,23,42,0.06)]">
        <div className="mx-auto w-full max-w-[540px] px-3.5 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <a
            href={confirmWhatsAppUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#16a34a] px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#15803d] active:scale-[0.99]"
          >
            <MessageCircle className="h-4 w-4 shrink-0" />
            Tenho interesse · Falar no WhatsApp
          </a>

          <div
            className={`mt-2 grid gap-2 ${canDownloadPdf ? 'grid-cols-2' : 'grid-cols-1'}`}
          >
            {canDownloadPdf && (
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={downloadingPdf}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
              >
                {downloadingPdf ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#00609e]" />
                ) : (
                  <Download className="h-4 w-4 text-[#00609e]" />
                )}
                <span className="truncate">
                  {downloadingPdf
                    ? 'Baixando...'
                    : `Baixar PDF${
                        share.resumo_pdf_tamanho
                          ? ` (${formatBytes(share.resumo_pdf_tamanho)})`
                          : ''
                      }`}
                </span>
              </button>
            )}

            <a
              href={doubtWhatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100"
            >
              <MessageCircle className="h-4 w-4 text-[#16a34a]" />
              Tirar dúvida
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
