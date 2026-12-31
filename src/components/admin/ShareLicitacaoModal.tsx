import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck2,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  MessageCircle,
  Send,
  ShieldOff,
  Stethoscope,
  X,
} from 'lucide-react';
import {
  DEFAULT_HEMERA_WHATSAPP_DISPLAY,
  buildClientWhatsappShareMessage,
  buildPublicEditalShareUrl,
  buildWhatsappSharePickerUrl,
  publishLicitacaoShareLink,
  revokeLicitacaoShareLink,
} from '../../services/licitacoes';
import { LicitacaoRecord, PortalUser } from '../../types/dashboard';

interface ShareLicitacaoModalProps {
  record: LicitacaoRecord | null;
  portalUser: PortalUser;
  onClose: () => void;
  onUpdated: (updated: LicitacaoRecord) => void;
  onNotify: (msg: string) => void;
}

function formatDatePtBr(raw?: string): string {
  if (!raw) return '';
  const m = raw.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return raw;
  const timePart = raw.length >= 16 && raw[10] === 'T' ? ` às ${raw.slice(11, 16)}` : '';
  return `${m[3]}/${m[2]}/${m[1]}${timePart}`;
}

export const ShareLicitacaoModal: React.FC<ShareLicitacaoModalProps> = ({
  record,
  portalUser,
  onClose,
  onUpdated,
  onNotify,
}) => {
  const [destinatarioNome, setDestinatarioNome] = useState('');
  const [whatsappContato, setWhatsappContato] = useState(DEFAULT_HEMERA_WHATSAPP_DISPLAY);
  const [permitirPdf, setPermitirPdf] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [copiedMode, setCopiedMode] = useState<'link' | 'message' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const hasPdfResumo = Boolean(
    record?.resumo_pdf_nome && record?.resumo_pdf_partes && record.resumo_pdf_partes > 0
  );

  useEffect(() => {
    if (!record) return;
    setDestinatarioNome(
      record.share_destinatario || record.participantes_nomes?.[0] || ''
    );
    setWhatsappContato(record.whatsapp_contato || DEFAULT_HEMERA_WHATSAPP_DISPLAY);
    setPermitirPdf(
      record.share_ativo
        ? Boolean(record.share_permitir_pdf && hasPdfResumo)
        : hasPdfResumo
    );
    setConfirmRevoke(false);
    setCopiedMode(null);
    setErrorMsg(null);
  }, [record, hasPdfResumo]);

  const activeToken =
    record?.share_ativo && record?.share_token ? record.share_token : '';

  const productionShareUrl = useMemo(
    () => (activeToken ? buildPublicEditalShareUrl(activeToken, 'production') : ''),
    [activeToken]
  );

  const previewShareUrl = useMemo(
    () => (activeToken ? buildPublicEditalShareUrl(activeToken, 'current') : ''),
    [activeToken]
  );

  const whatsappMessage = useMemo(() => {
    if (!record || !productionShareUrl) return '';
    return buildClientWhatsappShareMessage(
      {
        numero_edital: record.numero_edital,
        orgao: record.orgao,
        municipio: record.municipio,
        estado: record.estado,
        modalidade: record.modalidade,
        data_sessao: record.data_sessao,
        data_limite_credenciamento: record.data_limite_credenciamento,
        destinatario_nome: destinatarioNome,
      },
      productionShareUrl
    );
  }, [record, productionShareUrl, destinatarioNome]);

  if (!record) return null;

  const handlePublish = async () => {
    setPublishing(true);
    setErrorMsg(null);
    try {
      const { share, token } = await publishLicitacaoShareLink(
        record,
        {
          destinatarioNome,
          whatsappContato,
          permitirDownloadPdf: permitirPdf && hasPdfResumo,
        },
        portalUser
      );
      const updatedRecord: LicitacaoRecord = {
        ...record,
        share_token: token,
        share_ativo: true,
        share_permitir_pdf: share.permitir_download_pdf,
        share_destinatario: share.destinatario_nome,
        share_updated_at: share.updated_at,
        whatsapp_contato: share.whatsapp_contato,
      };
      onUpdated(updatedRecord);
      onNotify(
        activeToken
          ? 'Link público de validação atualizado com os dados mais recentes.'
          : 'Link público de validação gerado e pronto para envio no WhatsApp.'
      );
    } catch (err) {
      console.error('Erro ao publicar link de validação:', err);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível gerar o link público agora. Tente novamente.'
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleRevoke = async () => {
    setRevoking(true);
    setErrorMsg(null);
    try {
      await revokeLicitacaoShareLink(record, portalUser);
      const updatedRecord: LicitacaoRecord = {
        ...record,
        share_ativo: false,
        share_permitir_pdf: false,
        share_updated_at: new Date().toISOString(),
      };
      onUpdated(updatedRecord);
      setConfirmRevoke(false);
      onNotify('Link público desativado. O cliente não poderá mais acessar esta página.');
    } catch (err) {
      console.error('Erro ao desativar link:', err);
      setErrorMsg('Não foi possível desativar o link agora. Tente novamente.');
    } finally {
      setRevoking(false);
    }
  };

  const handleCopy = async (text: string, mode: 'link' | 'message') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      onNotify(mode === 'link' ? 'Link copiado para a área de transferência.' : 'Mensagem e link copiados.');
      window.setTimeout(() => setCopiedMode(null), 2200);
    } catch {
      onNotify('Não foi possível copiar automaticamente. Selecione o texto e copie.');
    }
  };

  const especialidadesCount = record.especialidades_valores?.length || 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-licitacao-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#06182c] via-[#0a2540] to-[#003b66] px-5 py-4 text-white">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#93d0ff]">
              Compartilhar Edital para Validação
            </p>
            <h3
              id="share-licitacao-title"
              className="mt-0.5 truncate font-display text-base font-bold text-white"
            >
              {record.numero_edital || 'Edital'} · {record.orgao || 'Licitação'}
            </h3>
            <p className="mt-0.5 text-xs text-slate-300">
              {[record.municipio, record.estado].filter(Boolean).join(' / ') || record.modalidade}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
            aria-label="Fechar janela de compartilhamento"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Conteúdo rolável */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Resumo do que aparecerá na página do cliente */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <Stethoscope className="h-3.5 w-3.5 text-[#00609e]" />
                Especialidades
              </div>
              <p className="mt-1 text-xs font-bold text-slate-900">
                {especialidadesCount > 0
                  ? `${especialidadesCount} ${especialidadesCount === 1 ? 'cadastrada' : 'cadastradas'}`
                  : 'Nenhuma cadastrada'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <CalendarCheck2 className="h-3.5 w-3.5 text-[#00609e]" />
                Prazo Credenciamento
              </div>
              <p className="mt-1 text-xs font-bold text-slate-900 tabular-nums">
                {record.data_limite_credenciamento
                  ? formatDatePtBr(record.data_limite_credenciamento)
                  : 'Não informado'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <FileText className="h-3.5 w-3.5 text-[#00609e]" />
                PDF de Resumo
              </div>
              <p className="mt-1 truncate text-xs font-bold text-slate-900">
                {hasPdfResumo ? record.resumo_pdf_nome : 'Não anexado'}
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {errorMsg}
            </div>
          )}

          {/* Configurações do cartão público */}
          <div className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-4">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Nome do Cliente / Parceiro (opcional)
                </label>
                <input
                  type="text"
                  value={destinatarioNome}
                  onChange={(e) => setDestinatarioNome(e.target.value)}
                  maxLength={160}
                  placeholder="Ex.: Dr. Carlos ou Clínica Vida"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
                {record.participantes_nomes && record.participantes_nomes.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {record.participantes_nomes.slice(0, 4).map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setDestinatarioNome(name)}
                        className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:border-[#00609e]/40 hover:text-[#00609e] cursor-pointer"
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  WhatsApp de Retorno (Hêmera)
                </label>
                <input
                  type="text"
                  value={whatsappContato}
                  onChange={(e) => setWhatsappContato(e.target.value)}
                  maxLength={30}
                  placeholder="(17) 99717-6084"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Os botões &ldquo;Tenho interesse&rdquo; e &ldquo;Tirar dúvida&rdquo; abrem conversa neste número.
                </p>
              </div>
            </div>

            <label
              className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs ${
                hasPdfResumo
                  ? 'border-slate-200 bg-slate-50/70 cursor-pointer'
                  : 'border-slate-100 bg-slate-50/40 opacity-60 cursor-not-allowed'
              }`}
            >
              <input
                type="checkbox"
                checked={permitirPdf && hasPdfResumo}
                disabled={!hasPdfResumo}
                onChange={(e) => setPermitirPdf(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#00609e]"
              />
              <div>
                <span className="font-semibold text-slate-800">
                  Liberar download do PDF de Resumo na página do cliente
                </span>
                <p className="text-[11px] text-slate-500">
                  {hasPdfResumo
                    ? `O botão "Baixar PDF" disponibilizará o arquivo ${record.resumo_pdf_nome} sem exigir login.`
                    : 'Para liberar o botão de download, anexe primeiro o PDF de Resumo no cadastro deste edital.'}
                </p>
              </div>
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-[11px] text-slate-500">
                Apenas os dados públicos deste edital (resumo, especialidades, datas e PDF se liberado) ficam visíveis pelo link.
              </p>
              <button
                type="button"
                disabled={publishing}
                onClick={() => void handlePublish()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-60 cursor-pointer"
              >
                {publishing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Publicando...
                  </>
                ) : (
                  <>
                    <Link2 className="h-3.5 w-3.5" />
                    {activeToken ? 'Atualizar Página do Cliente' : 'Gerar Link de Validação'}
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Painel de Envio (quando o link está ativo) */}
          {activeToken && (
            <div className="space-y-3.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                  <span className="text-xs font-bold text-emerald-900">
                    Link público ativo e pronto para envio
                  </span>
                </div>
                <a
                  href={previewShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#00609e] hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Visualizar página do cliente
                </a>
              </div>

              {/* URL gerada */}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={productionShareUrl}
                  className="h-9 flex-1 rounded-lg border border-emerald-200 bg-white px-3 font-mono text-[11px] text-slate-700"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy(productionShareUrl, 'link')}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {copiedMode === 'link' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copiar Link
                    </>
                  )}
                </button>
              </div>

              {/* Prévia da mensagem de WhatsApp */}
              <div>
                <p className="mb-1 text-[11px] font-semibold text-slate-600">
                  Mensagem pronta para enviar no WhatsApp:
                </p>
                <div className="whitespace-pre-line rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
                  {whatsappMessage}
                </div>
              </div>

              {/* Ações de envio e revogação */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={buildWhatsappSharePickerUrl(whatsappMessage)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#16a34a] px-4 text-xs font-semibold text-white shadow-xs hover:bg-[#15803d]"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Enviar no WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopy(whatsappMessage, 'message')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {copiedMode === 'message' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Mensagem copiada
                      </>
                    ) : (
                      <>
                        <MessageCircle className="h-3.5 w-3.5 text-[#16a34a]" />
                        Copiar Mensagem + Link
                      </>
                    )}
                  </button>
                </div>

                {confirmRevoke ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={revoking}
                      onClick={() => void handleRevoke()}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60 cursor-pointer"
                    >
                      {revoking ? 'Desativando...' : 'Confirmar desativação'}
                    </button>
                    <button
                      type="button"
                      disabled={revoking}
                      onClick={() => setConfirmRevoke(false)}
                      className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRevoke(true)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <ShieldOff className="h-3.5 w-3.5" />
                    Desativar Link
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
