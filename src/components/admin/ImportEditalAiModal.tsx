import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ClipboardPaste,
  FileText,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  EditalAiError,
  MAX_EDITAL_PDF_BYTES,
  analyzeEditalWithAi,
} from '../../services/licitacoes';
import { LicitacaoAiExtractionResult } from '../../types/dashboard';
import { formatFileSizeBR } from '../../utils/temporal';

export interface EditalImportCompletionPayload {
  extracted: LicitacaoAiExtractionResult;
  arquivo_origem: string;
  arquivo_tamanho_bytes: number | null;
  origem_carregamento: string;
  data_importacao: string; // ISO
  link_drive: string;
  caminho_drive: string;
}

interface ImportEditalAiModalProps {
  open: boolean;
  onClose: () => void;
  onApplyExtraction: (payload: EditalImportCompletionPayload) => void;
}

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

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado no navegador.'));
    reader.readAsDataURL(file);
  });
}

export const ImportEditalAiModal: React.FC<ImportEditalAiModalProps> = ({
  open,
  onClose,
  onApplyExtraction,
}) => {
  const [activeTab, setActiveTab] = useState<'pdf' | 'text'>('pdf');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedAtIso, setSelectedAtIso] = useState<string>('');
  const [pastedText, setPastedText] = useState('');
  const [driveInput, setDriveInput] = useState('');
  const [caminhoDriveExtra, setCaminhoDriveExtra] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [suggestTextMode, setSuggestTextMode] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const autoOrigemPreview = useMemo(() => {
    const timestampLabel = formatDateTimeBR(selectedAtIso || new Date());
    if (activeTab === 'pdf') {
      if (!selectedFile) return 'Aguardando seleção do arquivo PDF...';
      return `${selectedFile.name} · ${formatFileSizeBR(selectedFile.size)} · ${timestampLabel}`;
    }
    if (!pastedText.trim()) return 'Aguardando colagem do texto do edital...';
    return `Texto colado manualmente · ${timestampLabel}`;
  }, [activeTab, selectedFile, selectedAtIso, pastedText]);

  if (!open) return null;

  const handleSelectFile = (file: File | null) => {
    setErrorMsg(null);
    setSuggestTextMode(false);
    if (!file) {
      setSelectedFile(null);
      setSelectedAtIso('');
      return;
    }

    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setSelectedFile(null);
      setErrorMsg('Envie um arquivo no formato PDF (.pdf) ou utilize a aba "Colar Texto / Primeira Página".');
      setSuggestTextMode(true);
      return;
    }

    if (file.size <= 0) {
      setSelectedFile(null);
      setErrorMsg('O arquivo PDF selecionado está vazio.');
      setSuggestTextMode(true);
      return;
    }

    if (file.size > MAX_EDITAL_PDF_BYTES) {
      setSelectedFile(null);
      setErrorMsg(
        `O arquivo "${file.name}" (${formatFileSizeBR(file.size)}) excede o limite de ${formatFileSizeBR(
          MAX_EDITAL_PDF_BYTES
        )} para leitura direta. Copie a primeira página / preâmbulo do edital e use a aba "Colar Texto / Primeira Página".`
      );
      setSuggestTextMode(true);
      return;
    }

    setSelectedFile(file);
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

  const handleSwitchToTextTab = () => {
    setActiveTab('text');
    setErrorMsg(null);
    setSuggestTextMode(false);
  };

  const handleAnalyze = async () => {
    setErrorMsg(null);
    setSuggestTextMode(false);

    if (activeTab === 'pdf' && !selectedFile) {
      setErrorMsg('Selecione um arquivo PDF do edital antes de analisar.');
      return;
    }
    if (activeTab === 'text' && pastedText.trim().length < 20) {
      setErrorMsg(
        'Cole ao menos o cabeçalho, objeto ou preâmbulo do edital (mínimo de 20 caracteres).'
      );
      return;
    }

    setIsAnalyzing(true);
    try {
      let extracted: LicitacaoAiExtractionResult;

      if (activeTab === 'pdf' && selectedFile) {
        const pdfBase64 = await readFileAsBase64(selectedFile);
        extracted = await analyzeEditalWithAi({
          mode: 'pdf',
          pdfBase64,
          fileName: selectedFile.name,
        });
      } else {
        extracted = await analyzeEditalWithAi({
          mode: 'text',
          text: pastedText.trim(),
        });
      }

      const nowIso = new Date().toISOString();
      const nowLabel = formatDateTimeBR(nowIso);

      // Separa link_drive (se for URL http/https) e caminho_drive (pasta/local editável)
      const trimmedDrive = driveInput.trim();
      const isDriveUrl = /^https?:\/\//i.test(trimmedDrive);
      const link_drive = isDriveUrl ? trimmedDrive : '';
      const caminho_drive = caminhoDriveExtra.trim() || (!isDriveUrl ? trimmedDrive : '');

      const arquivo_origem =
        activeTab === 'pdf' && selectedFile ? selectedFile.name : 'Texto colado';
      const arquivo_tamanho_bytes =
        activeTab === 'pdf' && selectedFile ? selectedFile.size : null;
      const origem_carregamento =
        activeTab === 'pdf' && selectedFile
          ? `${selectedFile.name} · ${formatFileSizeBR(selectedFile.size)} · ${nowLabel}`
          : `Texto colado manualmente · ${nowLabel}`;

      onApplyExtraction({
        extracted,
        arquivo_origem,
        arquivo_tamanho_bytes,
        origem_carregamento,
        data_importacao: nowIso,
        link_drive,
        caminho_drive,
      });

      // Limpa o estado transitório do modal (PDF não é mantido em memória nem salvo no banco)
      setSelectedFile(null);
      setSelectedAtIso('');
      setPastedText('');
      setDriveInput('');
      setCaminhoDriveExtra('');
      onClose();
    } catch (err) {
      if (err instanceof EditalAiError) {
        setErrorMsg(err.message);
        setSuggestTextMode(err.suggestTextMode);
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Falha ao analisar o edital com IA. Tente usar a aba "Colar Texto / Primeira Página".'
        );
        setSuggestTextMode(activeTab === 'pdf');
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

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
                Importar Edital com IA
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Envie o PDF do edital ou cole a primeira página/preâmbulo. Os dados serão extraídos para sua revisão antes de salvar — o PDF não pesa no banco de dados.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isAnalyzing}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-50 cursor-pointer"
            aria-label="Fechar janela de importação"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo com scroll */}
        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {/* Abas simples */}
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={() => {
                setActiveTab('pdf');
                setErrorMsg(null);
                setSuggestTextMode(false);
              }}
              className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'pdf'
                  ? 'bg-white text-[#00609e] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              1. Enviar PDF do Edital
            </button>
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={() => {
                setActiveTab('text');
                setErrorMsg(null);
                setSuggestTextMode(false);
              }}
              className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'text'
                  ? 'bg-white text-[#00609e] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              2. Colar Texto / Primeira Página
            </button>
          </div>

          {/* Conteúdo da Aba 1: PDF */}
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
                      Tamanho: {formatFileSizeBR(selectedFile.size)} · Pronto para análise com IA
                    </p>
                    <div className="pt-1.5 flex items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={isAnalyzing}
                        onClick={() => fileInputRef.current?.click()}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Trocar PDF
                      </button>
                      <button
                        type="button"
                        disabled={isAnalyzing}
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
                      Apenas arquivos <strong>.pdf</strong> (até {formatFileSizeBR(MAX_EDITAL_PDF_BYTES)}). O arquivo é lido apenas para extração e não é gravado no banco.
                    </p>
                    <div className="pt-1">
                      <button
                        type="button"
                        disabled={isAnalyzing}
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
            </div>
          )}

          {/* Conteúdo da Aba 2: Colar Texto */}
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
                disabled={isAnalyzing}
                onChange={(e) => {
                  setPastedText(e.target.value);
                  if (!selectedAtIso) setSelectedAtIso(new Date().toISOString());
                }}
                placeholder="Cole aqui o cabeçalho do edital, número do pregão/processo, órgão, data/hora da sessão, objeto, valor estimado e principais exigências de habilitação..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
              />
              <p className="text-[11px] text-slate-500">
                Ideal quando o PDF completo tem centenas de páginas ou anexos pesados.
              </p>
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
                disabled={isAnalyzing}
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
                disabled={isAnalyzing}
                onChange={(e) => setCaminhoDriveExtra(e.target.value)}
                placeholder="Ex.: Servidor/Editais/2026/SC ou Pasta Drive > Editais em Análise"
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Por segurança do navegador, o caminho físico do computador não é lido automaticamente; use este campo se desejar registrar a pasta local ou do Drive.
              </p>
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
              {suggestTextMode && activeTab === 'pdf' && (
                <div className="pl-6">
                  <button
                    type="button"
                    onClick={handleSwitchToTextTab}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 cursor-pointer"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    Usar aba &ldquo;Colar Texto / Primeira Página&rdquo;
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <span className="text-[11px] text-slate-500">
            Modelo: <strong>gemini-2.5-flash</strong> · Revisão obrigatória antes de salvar
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={onClose}
              className="h-9 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={
                isAnalyzing ||
                (activeTab === 'pdf' && !selectedFile) ||
                (activeTab === 'text' && pastedText.trim().length < 20)
              }
              onClick={() => void handleAnalyze()}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-50 cursor-pointer"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Analisando edital com IA...
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  Analisar e Preencher Cadastro
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
