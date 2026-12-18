import React, { useEffect, useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { ActivityReport, FinancialExpense } from '../types/dashboard';
import {
  formatCompetenciaLabel,
  loadAttachmentPreviewDataUrl,
  REPORT_STATUS_LABELS,
} from '../services/activityReports';
import { formatTimestampSaoPaulo } from '../services/auditLogs';
import { formatCurrencyBR, formatDateBR, formatFileSizeBR } from '../utils/temporal';

interface ActivityReportPrintModalProps {
  report: ActivityReport;
  linkedExpenses: FinancialExpense[];
  canDownload: boolean;
  isExportingPdf: boolean;
  onClose: () => void;
  onExportPdf: (preloadedThumbnails: Record<string, string>) => Promise<void>;
}

function isImageFile(mime?: string, fileName?: string): boolean {
  const m = (mime || '').toLowerCase();
  const n = (fileName || '').toLowerCase();
  return (
    m === 'image/jpeg' ||
    m === 'image/png' ||
    n.endsWith('.jpg') ||
    n.endsWith('.jpeg') ||
    n.endsWith('.png')
  );
}

export const ActivityReportPrintModal: React.FC<ActivityReportPrintModalProps> = ({
  report,
  linkedExpenses,
  canDownload,
  isExportingPdf,
  onClose,
  onExportPdf,
}) => {
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [loadingThumbs, setLoadingThumbs] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const imageAtts = report.attachments.filter((a) => isImageFile(a.file_type, a.file_name));
    if (imageAtts.length === 0) return;
    setLoadingThumbs(true);
    void (async () => {
      const next: Record<string, string> = {};
      for (const att of imageAtts) {
        const url = await loadAttachmentPreviewDataUrl(report, att);
        if (cancelled) return;
        if (url) next[att.id] = url;
      }
      if (!cancelled) {
        setThumbnails(next);
        setLoadingThumbs(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [report]);

  const linkedTotal = linkedExpenses.reduce((acc, e) => acc + Number(e.valor || 0), 0);
  const adHocTotal = report.attachments.reduce((acc, a) => acc + Number(a.valor || 0), 0);
  const totalDespesas = linkedTotal + adHocTotal;
  const repasse = typeof report.repasse_previsto === 'number' ? report.repasse_previsto : null;
  const saldo = repasse !== null ? repasse - totalDespesas : null;
  const compLabel = formatCompetenciaLabel(report.competencia);
  const emissionStr = formatTimestampSaoPaulo(new Date().toISOString());
  const imageAtts = report.attachments.filter((a) => isImageFile(a.file_type, a.file_name));

  return (
    <div className="print-only-root fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 p-4 sm:p-6">
      {/* Toolbar (hidden on print) */}
      <div className="no-print mx-auto mb-4 flex max-w-[900px] flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-lg">
        <div>
          <p className="font-display text-sm font-bold text-slate-900">
            Prévia Executiva — {compLabel}
          </p>
          <p className="text-xs text-slate-500">
            Layout otimizado para impressão em folha A4 e exportação em PDF.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            Imprimir
          </button>
          {canDownload && (
            <button
              type="button"
              disabled={isExportingPdf}
              onClick={() => void onExportPdf(thumbnails)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-60 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              {isExportingPdf ? 'Gerando PDF...' : 'Exportar PDF'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
            aria-label="Fechar prévia"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Printable A4 Sheet */}
      <article className="print-sheet mx-auto max-w-[900px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Institutional Header */}
        <header className="block bg-[#00609e] px-8 py-6 text-white">
          <p className="text-[11px] font-semibold tracking-wider text-sky-100 uppercase">
            Hêmera Gestão · Prestação de Contas e Governança
          </p>
          <h1 className="mt-1.5 font-display text-xl font-bold leading-snug sm:text-2xl">
            {report.titulo}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sky-100">
            <span>Unidade: {report.unit_nome}</span>
            <span aria-hidden="true">·</span>
            <span>Competência: {compLabel}</span>
            <span aria-hidden="true">·</span>
            <span>Situação: {REPORT_STATUS_LABELS[report.status]}</span>
          </div>
        </header>
        <div className="h-1 bg-[#003b66]" />

        <div className="space-y-6 px-8 py-7 text-slate-900">
          {/* Identification Metadata */}
          <section className="print-break-inside-avoid grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-3">
            <div>
              <p className="font-semibold text-slate-500 uppercase">Instituição / Gestora</p>
              <p className="mt-0.5 font-medium text-slate-900">{report.gestora_nome || '—'}</p>
            </div>
            <div>
              <p className="font-semibold text-slate-500 uppercase">Município</p>
              <p className="mt-0.5 font-medium text-slate-900">{report.municipio || '—'}</p>
            </div>
            <div>
              <p className="font-semibold text-slate-500 uppercase">Contrato de Referência</p>
              <p className="mt-0.5 font-medium text-slate-900">
                {report.contrato_referencia || 'Não informado'}
              </p>
            </div>
            <div>
              <p className="font-semibold text-slate-500 uppercase">Responsável Técnico</p>
              <p className="mt-0.5 font-medium text-slate-900">
                {report.responsavel_tecnico || '—'}
              </p>
            </div>
            <div>
              <p className="font-semibold text-slate-500 uppercase">Data de Emissão</p>
              <p className="mt-0.5 font-mono text-slate-900">{emissionStr}</p>
            </div>
            <div>
              <p className="font-semibold text-slate-500 uppercase">Registro de Entrega</p>
              <p className="mt-0.5 font-mono text-slate-900">
                {report.delivered_at
                  ? `${formatTimestampSaoPaulo(report.delivered_at)} (${report.delivered_by_nome || ''})`
                  : 'Pendente de entrega'}
              </p>
            </div>
          </section>

          {/* 1. Resumo Executivo */}
          <section className="print-break-inside-avoid">
            <h2 className="border-l-4 border-[#00609e] pl-3 font-display text-sm font-bold text-slate-900">
              1. Resumo Executivo do Período
            </h2>
            <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-slate-700">
              {report.resumo_executivo || 'Nenhum resumo executivo informado.'}
            </p>
          </section>

          {/* 2. Atividades */}
          <section className="print-break-inside-avoid">
            <h2 className="border-l-4 border-[#00609e] pl-3 font-display text-sm font-bold text-slate-900">
              2. Atividades Desenvolvidas
            </h2>
            {report.atividades.length === 0 ? (
              <p className="mt-2 text-xs italic text-slate-500">
                Nenhuma atividade detalhada cadastrada.
              </p>
            ) : (
              <div className="mt-2.5 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700">
                      <th className="px-3 py-2">Atividade</th>
                      <th className="px-3 py-2">Descrição</th>
                      <th className="px-3 py-2 whitespace-nowrap">Período</th>
                      <th className="px-3 py-2">Responsável</th>
                      <th className="px-3 py-2 whitespace-nowrap">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.atividades.map((a) => (
                      <tr key={a.id}>
                        <td className="px-3 py-2 font-semibold text-slate-900">{a.titulo}</td>
                        <td className="px-3 py-2 text-slate-700">{a.descricao || '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                          {a.periodo || '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{a.responsavel || '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-800">
                          {a.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 3. Indicadores e Entregas */}
          <section className="print-break-inside-avoid">
            <h2 className="border-l-4 border-[#00609e] pl-3 font-display text-sm font-bold text-slate-900">
              3. Indicadores e Entregas Realizadas
            </h2>
            {report.entregas.length === 0 ? (
              <p className="mt-2 text-xs italic text-slate-500">
                Nenhum indicador ou entrega cadastrada.
              </p>
            ) : (
              <div className="mt-2.5 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700">
                      <th className="px-3 py-2">Indicador / Entrega</th>
                      <th className="px-3 py-2">Meta / Previsto</th>
                      <th className="px-3 py-2">Entregue / Realizado</th>
                      <th className="px-3 py-2">Observação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {report.entregas.map((d) => (
                      <tr key={d.id}>
                        <td className="px-3 py-2 font-semibold text-slate-900">{d.indicador}</td>
                        <td className="px-3 py-2 text-slate-700">{d.meta || '—'}</td>
                        <td className="px-3 py-2 font-mono font-medium text-slate-900">
                          {d.entregue || '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{d.observacao || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 4. Resumo Financeiro */}
          <section className="print-break-inside-avoid">
            <h2 className="border-l-4 border-[#00609e] pl-3 font-display text-sm font-bold text-slate-900">
              4. Resumo Financeiro da Competência
            </h2>
            <div className="mt-2.5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-medium text-slate-500">Repasse / Previsto</p>
                <p className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {repasse !== null ? formatCurrencyBR(repasse) : 'Não informado'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-medium text-slate-500">Despesas Vinculadas</p>
                <p className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {formatCurrencyBR(linkedTotal)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-medium text-slate-500">Comprovantes Avulsos</p>
                <p className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {formatCurrencyBR(adHocTotal)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-medium text-slate-500">
                  {saldo !== null ? 'Saldo do Período' : 'Total Comprovado'}
                </p>
                <p
                  className={`mt-1 font-mono text-sm font-bold tabular-nums ${
                    saldo !== null && saldo < 0 ? 'text-red-700' : 'text-teal-800'
                  }`}
                >
                  {saldo !== null ? formatCurrencyBR(saldo) : formatCurrencyBR(totalDespesas)}
                </p>
              </div>
            </div>

            {linkedExpenses.length > 0 ? (
              <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700">
                      <th className="px-3 py-2 whitespace-nowrap">Data</th>
                      <th className="px-3 py-2">Categoria</th>
                      <th className="px-3 py-2">Fornecedor</th>
                      <th className="px-3 py-2">Descrição</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right whitespace-nowrap">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {linkedExpenses.map((e) => (
                      <tr key={e.id}>
                        <td className="px-3 py-2 font-mono whitespace-nowrap text-slate-600">
                          {formatDateBR(e.data_lancamento)}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{e.categoria}</td>
                        <td className="px-3 py-2 text-slate-800">{e.fornecedor}</td>
                        <td className="px-3 py-2 text-slate-700">{e.descricao}</td>
                        <td className="px-3 py-2 text-slate-700">{e.status}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {formatCurrencyBR(e.valor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-2 text-xs italic text-slate-500">
                Nenhuma despesa do módulo financeiro vinculada.
              </p>
            )}
          </section>

          {/* 5. Pendências, Recomendações */}
          <section className="print-break-inside-avoid">
            <h2 className="border-l-4 border-[#00609e] pl-3 font-display text-sm font-bold text-slate-900">
              5. Pendências, Recomendações e Próximos Passos
            </h2>
            <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-slate-700">
              {report.recomendacoes || 'Sem pendências críticas ou recomendações registradas.'}
            </p>
          </section>

          {/* 6. Anexos e Evidências */}
          <section className="print-break-inside-avoid">
            <h2 className="border-l-4 border-[#00609e] pl-3 font-display text-sm font-bold text-slate-900">
              6. Índice de Anexos, Comprovantes e Evidências
            </h2>
            {report.attachments.length === 0 ? (
              <p className="mt-2 text-xs italic text-slate-500">
                Nenhum anexo vinculado ao relatório.
              </p>
            ) : (
              <>
                <div className="mt-2.5 overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700">
                        <th className="px-3 py-2">Categoria</th>
                        <th className="px-3 py-2">Descrição</th>
                        <th className="px-3 py-2 whitespace-nowrap">Data</th>
                        <th className="px-3 py-2">Arquivo</th>
                        <th className="px-3 py-2 text-right whitespace-nowrap">Valor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {report.attachments.map((att) => (
                        <tr key={att.id}>
                          <td className="px-3 py-2 font-medium text-slate-800">{att.categoria}</td>
                          <td className="px-3 py-2 text-slate-700">{att.descricao}</td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap text-slate-600">
                            {att.data ? formatDateBR(att.data) : '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-600">
                            {att.file_name} ({formatFileSizeBR(att.file_size)})
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-900 whitespace-nowrap">
                            {att.valor && att.valor > 0 ? formatCurrencyBR(att.valor) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {imageAtts.length > 0 && (
                  <div className="mt-4">
                    <p className="mb-2 text-xs font-semibold text-slate-700">
                      Miniaturas das Evidências Fotográficas
                      {loadingThumbs ? ' (carregando...)' : ''}
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {imageAtts.map((att) => (
                        <figure
                          key={att.id}
                          className="print-break-inside-avoid overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                        >
                          {thumbnails[att.id] ? (
                            <img
                              src={thumbnails[att.id]}
                              alt={att.descricao}
                              className="h-44 w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-32 items-center justify-center text-xs text-slate-400">
                              {loadingThumbs ? 'Carregando imagem...' : att.file_name}
                            </div>
                          )}
                          <figcaption className="border-t border-slate-200 px-3 py-2 text-[11px] text-slate-600">
                            <span className="font-semibold text-slate-800">{att.categoria}:</span>{' '}
                            {att.descricao}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Signature Footer */}
          <section className="print-break-inside-avoid border-t border-slate-200 pt-10">
            <div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
              <div className="text-center">
                <div className="mx-auto w-56 border-b border-slate-800" />
                <p className="mt-2 text-xs font-semibold text-slate-900">
                  {report.responsavel_tecnico || 'Responsável Técnico'}
                </p>
                <p className="text-[11px] text-slate-500">
                  Hêmera Gestão · Emissão em {emissionStr}
                </p>
              </div>
              <div className="text-center">
                <div className="mx-auto w-56 border-b border-slate-800" />
                <p className="mt-2 text-xs font-semibold text-slate-900">
                  {report.delivered_by_nome || 'Recebimento / Contratante'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {report.delivered_at
                    ? `Entregue em ${formatTimestampSaoPaulo(report.delivered_at)}`
                    : 'Assinatura e data de recebimento'}
                </p>
              </div>
            </div>
          </section>
        </div>
      </article>
    </div>
  );
};
