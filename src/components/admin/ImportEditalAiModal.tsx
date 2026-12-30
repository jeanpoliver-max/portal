import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardPaste,
  Copy,
  ExternalLink,
  FileJson2,
  FileText,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { LicitacaoAiExtractionResult } from '../../types/dashboard';
import {
  EDITAL_AI_PROMPT_TEMPLATE,
  EditalLocalParseError,
  MAX_LOCAL_PDF_PAGES,
  extractTextFromPdfFile,
  parseEditalJsonFromAi,
  parseEditalTextLocally,
} from '../../utils/editalLocalParser';
import { formatFileSizeBR } from '../../utils/temporal';

export type EditalImportSourceMethod = 'pdf_local' | 'texto_local' | 'ia_json';

export interface EditalImportCompletionPayload {
  extracted: LicitacaoAiExtractionResult;
  sourceMethod: EditalImportSourceMethod;
  arquivo_origem: string;
  arquivo_tamanho_bytes: number | null;
  origem_carregamento: string;
  data_importacao: string; // ISO
  link_drive: string;
  caminho_drive: string;
  detailNote?: string;
}

interface ImportEditalAiModalProps {
  open: boolean;
  onClose: () => void;
  onApplyExtraction: (payload: EditalImportCompletionPayload) => void;
}

const MAX_LOCAL_BROWSER_PDF_BYTES = 50 * 1024 * 1024; // 50 MB (leitura local no navegador, sem envio ao servidor)

function formatDateTimeBR(isoOrDate: Date | string): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback abaixo
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const ImportEditalAiModal: React.FC<ImportEditalAiModalProps> = ({
  open,
  onClose,
  onApplyExtraction,
}) => {
  const [activeTab, setActiveTab] = useState<'pdf' | 'text' | 'ai_json'>('pdf');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedAtIso, setSelectedAtIso] = useState<string>('');
  const [pastedText, setPastedText] = useState('');
  const [pastedJson, setPastedJson] = useState('');
  const [aiSourceFileName, setAiSourceFileName] = useState('');
  const [driveInput, setDriveInput] = useState('');
  const [caminhoDriveExtra, setCaminhoDriveExtra] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [suggestAiPrompt, setSuggestAiPrompt] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const autoOrigemPreview = useMemo(() => {
    const timestampLabel = formatDateTimeBR(selectedAtIso || new Date());
    if (activeTab === 'pdf') {
      if (!selectedFile) return 'Aguardando seleção do arquivo PDF...';
      return `${selectedFile.name} · ${formatFileSizeBR(selectedFile.size)} · Leitura local · ${timestampLabel}`;
    }
    if (activeTab === 'text') {
      if (!pastedText.trim()) return 'Aguardando colagem do texto do edital...';
      return `Texto colado (leitura local) · ${timestampLabel}`;
    }
    if (!pastedJson.trim()) return 'Aguardando JSON retornado pela IA gratuita...';
    const refFile = aiSourceFileName.trim();
    return refFile
      ? `${refFile} · IA Gratuita (JSON) · ${timestampLabel}`
      : `IA Gratuita (JSON) · ${timestampLabel}`;
  }, [activeTab, selectedFile, selectedAtIso, pastedText, pastedJson, aiSourceFileName]);

  if (!open) return null;

  const handleSelectFile = (file: File | null) => {
    setErrorMsg(null);
    setSuggestAiPrompt(false);
    if (!file) {
      setSelectedFile(null);
      setSelectedAtIso('');
      return;
    }

    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setSelectedFile(null);
      setErrorMsg(
        'Envie um arquivo no formato PDF (.pdf) ou utilize as abas "2. Colar Texto" ou "3. IA Gratuita (JSON)".'
      );
      return;
    }

    if (file.size <= 0) {
      setSelectedFile(null);
      setErrorMsg('O arquivo PDF selecionado está vazio.');
      return;
    }

    if (file.size > MAX_LOCAL_BROWSER_PDF_BYTES) {
      setSelectedFile(null);
      setErrorMsg(
        `O arquivo "${file.name}" (${formatFileSizeBR(file.size)}) excede ${formatFileSizeBR(
          MAX_LOCAL_BROWSER_PDF_BYTES
        )}. Use a aba "3. IA Gratuita (Prompt + JSON)" ou cole o preâmbulo na aba "2. Colar Texto".`
      );
      setSuggestAiPrompt(true);
      return;
    }

    setSelectedFile(file);
    setAiSourceFileName(file.name);
    setSelectedAtIso(new Date().toISOString());
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    handleSelectFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0] || null;
    handleSelectFile(file);
  };

  const handleCopyPrompt = async () => {
    const ok = await copyTextToClipboard(EDITAL_AI_PROMPT_TEMPLATE);
    if (ok) {
      setPromptCopied(true);
      window.setTimeout(() => setPromptCopied(false), 2600);
    } else {
      setErrorMsg(
        'Não foi possível copiar automaticamente pelo navegador. Selecione e copie o texto do prompt manualmente.'
      );
    }
  };

  const handleSwitchTab = (tab: 'pdf' | 'text' | 'ai_json') => {
    setActiveTab(tab);
    setErrorMsg(null);
    setSuggestAiPrompt(false);
  };

  const handleProcess = async () => {
    setErrorMsg(null);
    setSuggestAiPrompt(false);

    if (activeTab === 'pdf' && !selectedFile) {
      setErrorMsg('Selecione um arquivo PDF do edital antes de extrair os dados.');
      return;
    }
    if (activeTab === 'text' && pastedText.trim().length < 20) {
      setErrorMsg(
        'Cole ao menos o cabeçalho, objeto ou preâmbulo do edital (mínimo de 20 caracteres).'
      );
      return;
    }
    if (activeTab === 'ai_json' && pastedJson.trim().length < 5) {
      setErrorMsg('Cole o bloco JSON devolvido pelo Gemini (ou outra IA) antes de importar.');
      return;
    }

    setIsProcessing(true);
    try {
      const nowIso = new Date().toISOString();
      const nowLabel = formatDateTimeBR(nowIso);

      // Separa link_drive (URL https://...) e caminho_drive (pasta/local editável)
      const trimmedDrive = driveInput.trim();
      const isDriveUrl = /^https?:\/\//i.test(trimmedDrive);
      const link_drive = isDriveUrl ? trimmedDrive : '';
      const caminho_drive = caminhoDriveExtra.trim() || (!isDriveUrl ? trimmedDrive : '');

      let extracted: LicitacaoAiExtractionResult;
      let sourceMethod: EditalImportSourceMethod;
      let arquivo_origem: string;
      let arquivo_tamanho_bytes: number | null;
      let origem_carregamento: string;
      let detailNote: string | undefined;

      if (activeTab === 'pdf' && selectedFile) {
        const pdfResult = await extractTextFromPdfFile(selectedFile, MAX_LOCAL_PDF_PAGES);
        const report = parseEditalTextLocally(pdfResult.text);
        extracted = report.extracted;
        sourceMethod = 'pdf_local';
        arquivo_origem = selectedFile.name;
        arquivo_tamanho_bytes = selectedFile.size;
        origem_carregamento = `${selectedFile.name} · ${formatFileSizeBR(selectedFile.size)} · Leitura local · ${nowLabel}`;
        detailNote =
          pdfResult.pageCount > pdfResult.pagesRead
            ? `${pdfResult.pagesRead} de ${pdfResult.pageCount} páginas lidas localmente · ${report.matchedFieldsCount} campos identificados.`
            : `${pdfResult.pagesRead} página(s) lida(s) localmente · ${report.matchedFieldsCount} campos identificados.`;
      } else if (activeTab === 'text') {
        const report = parseEditalTextLocally(pastedText.trim());
        extracted = report.extracted;
        sourceMethod = 'texto_local';
        arquivo_origem = 'Texto colado';
        arquivo_tamanho_bytes = null;
        origem_carregamento = `Texto colado (leitura local) · ${nowLabel}`;
        detailNote = `${report.matchedFieldsCount} campos identificados automaticamente no texto.`;
      } else {
        extracted = parseEditalJsonFromAi(pastedJson);
        sourceMethod = 'ia_json';
        const refName = aiSourceFileName.trim();
        arquivo_origem = refName || 'IA Gratuita (JSON)';
        arquivo_tamanho_bytes = selectedFile && selectedFile.name === refName ? selectedFile.size : null;
        origem_carregamento = refName
          ? `${refName} · IA Gratuita (JSON) · ${nowLabel}`
          : `IA Gratuita (JSON) · ${nowLabel}`;
        detailNote = 'Dados importados do JSON da IA com sucesso.';
      }

      onApplyExtraction({
        extracted,
        sourceMethod,
        arquivo_origem,
        arquivo_tamanho_bytes,
        origem_carregamento,
        data_importacao: nowIso,
        link_drive,
        caminho_drive,
        detailNote,
      });

      // Limpa o estado transitório do modal (PDF não é mantido em memória nem gravado no banco)
      setSelectedFile(null);
      setSelectedAtIso('');
      setPastedText('');
      setPastedJson('');
      setAiSourceFileName('');
      setDriveInput('');
      setCaminhoDriveExtra('');
      onClose();
    } catch (err) {
      if (err instanceof EditalLocalParseError) {
        setErrorMsg(err.message);
        setSuggestAiPrompt(err.suggestAiPrompt);
      } else {
        setErrorMsg(
          err instanceof Error
            ? `Não foi possível ler o arquivo no navegador (${err.message}). Tente a aba "3. IA Gratuita (Prompt + JSON)".`
            : 'Falha ao processar o edital localmente. Tente usar a aba "3. IA Gratuita (Prompt + JSON)".'
        );
        setSuggestAiPrompt(activeTab === 'pdf');
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const isSubmitDisabled =
    isProcessing ||
    (activeTab === 'pdf' && !selectedFile) ||
    (activeTab === 'text' && pastedText.trim().length < 20) ||
    (activeTab === 'ai_json' && pastedJson.trim().length < 5);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-edital-ai-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#00609e] text-white">
              <Sparkles className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3
                id="import-edital-ai-title"
                className="font-display text-base font-bold text-slate-900"
              >
                Importar Edital (PDF Local ou IA Gratuita)
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Funciona 100% no seu navegador, sem custo adicional e sem gravar o PDF no banco. Todos os campos abrem para sua revisão antes de salvar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-50 cursor-pointer"
            aria-label="Fechar janela de importação"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo com scroll */}
        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {/* 3 Abas 100% navegador */}
          <div className="grid grid-cols-1 gap-1.5 rounded-xl bg-slate-100 p-1 sm:grid-cols-3">
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => handleSwitchTab('pdf')}
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'pdf'
                  ? 'bg-white text-[#00609e] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Upload className="h-3.5 w-3.5 shrink-0" />
              1. Ler PDF Local
            </button>
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => handleSwitchTab('text')}
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'text'
                  ? 'bg-white text-[#00609e] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardPaste className="h-3.5 w-3.5 shrink-0" />
              2. Colar Texto
            </button>
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => handleSwitchTab('ai_json')}
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'ai_json'
                  ? 'bg-white text-[#00609e] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileJson2 className="h-3.5 w-3.5 shrink-0" />
              3. IA Gratuita (JSON)
            </button>
          </div>

          {/* Aba 1: Ler PDF Localmente */}
          {activeTab === 'pdf' && (
            <div className="space-y-2.5">
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDrop}
                className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 text-center transition-colors hover:border-[#00609e]/60 hover:bg-sky-50/30"
              >
                <FileText className="h-8 w-8 text-[#00609e]" />
                {selectedFile ? (
                  <div className="mt-2 space-y-1">
                    <p className="text-sm font-semibold text-slate-900 break-all">
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      Tamanho: {formatFileSizeBR(selectedFile.size)} · Pronto para leitura instantânea no navegador
                    </p>
                    <div className="pt-1.5 flex items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => fileInputRef.current?.click()}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Trocar PDF
                      </button>
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => handleSelectFile(null)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-red-600 cursor-pointer"
                      >
                        Remover
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 space-y-1.5">
                    <p className="text-xs font-semibold text-slate-800">
                      Arraste o PDF do edital aqui ou selecione no computador
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Extrai automaticamente número, órgão, UF, município, modalidade, data da sessão, valor e resumo das primeiras {MAX_LOCAL_PDF_PAGES} páginas — direto no seu navegador.
                    </p>
                    <div className="pt-1">
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Selecionar PDF do Edital
                      </button>
                    </div>
                  </div>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={handleFileInputChange}
                  className="hidden"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-100 bg-sky-50/70 px-3 py-2 text-[11px] text-slate-600">
                <span>
                  Quer resumo completo com IA ou o PDF é escaneado (imagem)?
                </span>
                <button
                  type="button"
                  onClick={() => handleSwitchTab('ai_json')}
                  className="font-semibold text-[#00609e] hover:underline cursor-pointer"
                >
                  Usar aba 3. IA Gratuita (JSON) →
                </button>
              </div>
            </div>
          )}

          {/* Aba 2: Colar Texto */}
          {activeTab === 'text' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  Texto do Objeto / Preâmbulo / Primeira Página do Edital
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {pastedText.length.toLocaleString('pt-BR')} caracteres
                </span>
              </div>
              <textarea
                rows={7}
                value={pastedText}
                disabled={isProcessing}
                onChange={(e) => {
                  setPastedText(e.target.value);
                  if (!selectedAtIso) setSelectedAtIso(new Date().toISOString());
                }}
                placeholder="Cole aqui o cabeçalho do edital, número do pregão/processo, órgão, data/hora da sessão, objeto, valor estimado e exigências de habilitação..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
              />
              <p className="text-[11px] text-slate-500">
                Leitura instantânea no navegador, útil quando você copiou apenas o aviso de licitação ou a capa do edital.
              </p>
            </div>
          )}

          {/* Aba 3: IA Gratuita (Copiar Prompt + Colar JSON) */}
          {activeTab === 'ai_json' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-[#00609e]/20 bg-[#f0f7fc] p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-slate-900">
                  Como preencher com IA gratuitamente em 3 passos:
                </p>
                <ol className="space-y-1.5 text-xs text-slate-700 list-decimal pl-4">
                  <li>
                    Clique em <strong>Copiar Prompt do Portal</strong> abaixo.
                  </li>
                  <li>
                    Abra o <strong>Gemini gratuito</strong> (ou ChatGPT), anexe o PDF completo do edital e cole o prompt.
                  </li>
                  <li>
                    Copie o bloco <strong>JSON</strong> devolvido pela IA, cole no campo abaixo e clique em <strong>Importar JSON</strong>.
                  </li>
                </ol>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt()}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                      promptCopied
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[#00609e] text-white hover:bg-[#004b7d]'
                    }`}
                  >
                    {promptCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Prompt Copiado!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        1. Copiar Prompt do Portal
                      </>
                    )}
                  </button>
                  <a
                    href="https://gemini.google.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-[#00609e]" />
                    2. Abrir Gemini Gratuito
                  </a>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Nome do arquivo PDF analisado (opcional, para rastreio)
                </label>
                <input
                  type="text"
                  value={aiSourceFileName}
                  disabled={isProcessing}
                  onChange={(e) => {
                    setAiSourceFileName(e.target.value);
                    if (!selectedAtIso) setSelectedAtIso(new Date().toISOString());
                  }}
                  placeholder="Ex.: Edital_PE_014_2026_Joinville.pdf"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  3. Cole aqui o JSON devolvido pela IA *
                </label>
                <textarea
                  rows={6}
                  value={pastedJson}
                  disabled={isProcessing}
                  onChange={(e) => {
                    setPastedJson(e.target.value);
                    if (!selectedAtIso) setSelectedAtIso(new Date().toISOString());
                  }}
                  placeholder={`{\n  "numero_edital": "PE 014/2026",\n  "orgao": "Fundo Municipal de Saúde de ...",\n  "estado": "SC",\n  "municipio": "...",\n  "modalidade": "Pregão Eletrônico",\n  "data_sessao": "2026-05-28T09:00",\n  "valor_estimado": 1250000.00,\n  "resumo": "(1) Objeto: ..."\n}`}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 font-mono text-[11px] text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Link ou Caminho do Google Drive + Origem do Carregamento */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Link2 className="h-3.5 w-3.5 text-[#00609e]" />
                Link ou Caminho do Google Drive (opcional)
              </label>
              <input
                type="text"
                value={driveInput}
                disabled={isProcessing}
                onChange={(e) => setDriveInput(e.target.value)}
                placeholder="Ex.: https://drive.google.com/file/d/... ou Drive Compartilhado / Licitações 2026 / SC"
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <FolderOpen className="h-3.5 w-3.5 text-slate-500" />
                Complemento de Pasta / Caminho Local ou Drive (opcional)
              </label>
              <input
                type="text"
                value={caminhoDriveExtra}
                disabled={isProcessing}
                onChange={(e) => setCaminhoDriveExtra(e.target.value)}
                placeholder="Ex.: Servidor/Editais/2026/SC ou Pasta Drive > Editais em Análise"
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
              />
            </div>

            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                <HardDrive className="h-3.5 w-3.5 text-[#00609e]" />
                Origem do Carregamento (preenchido automaticamente)
              </div>
              <p className="mt-1 font-mono text-xs text-slate-800 break-all">
                {autoOrigemPreview}
              </p>
            </div>
          </div>

          {/* Alerta de erro amigável */}
          {errorMsg && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <p className="leading-relaxed">{errorMsg}</p>
              </div>
              {suggestAiPrompt && activeTab !== 'ai_json' && (
                <div className="pl-6">
                  <button
                    type="button"
                    onClick={() => handleSwitchTab('ai_json')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 cursor-pointer"
                  >
                    <FileJson2 className="h-3.5 w-3.5" />
                    Usar aba &ldquo;3. IA Gratuita (JSON)&rdquo;
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <span className="text-[11px] text-slate-500">
            Processamento local no navegador · Revisão obrigatória antes de salvar
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isProcessing}
              onClick={onClose}
              className="h-9 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={isSubmitDisabled}
              onClick={() => void handleProcess()}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-50 cursor-pointer"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Lendo edital...
                </>
              ) : activeTab === 'ai_json' ? (
                <>
                  <FileJson2 className="h-3.5 w-3.5" />
                  Importar JSON e Preencher
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  Extrair e Preencher Cadastro
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
