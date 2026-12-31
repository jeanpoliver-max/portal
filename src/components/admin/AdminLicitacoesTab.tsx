import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  CalendarCheck2,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Gavel,
  Handshake,
  HardDrive,
  Link2,
  Loader2,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Stethoscope,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_HEMERA_WHATSAPP_DISPLAY,
  ESTADOS_BR,
  LICITACAO_DOCUMENTO_TIPOS,
  LICITACAO_MODALIDADES,
  LICITACAO_STATUS_ANALISE,
  LICITACAO_UNIDADES_VALOR,
  MAX_RESUMO_PDF_BYTES,
  deleteLicitacao,
  downloadLicitacaoResumoPdf,
  fetchLicitacaoResumoPdfBlob,
  listLicitacoes,
  saveLicitacao,
  validateResumoPdfFile,
} from '../../services/licitacoes';
import {
  DashboardUnitDatabase,
  Institution,
  LicitacaoDocumentoLink,
  LicitacaoEspecialidadeValor,
  LicitacaoModalidade,
  LicitacaoRecord,
  LicitacaoStatusAnalise,
  PortalUser,
} from '../../types/dashboard';
import { formatCurrencyBR, formatFileSizeBR } from '../../utils/temporal';
import { extractResumoPdfClientData } from '../../utils/editalLocalParser';
import {
  EditalImportCompletionPayload,
  ImportEditalAiModal,
} from './ImportEditalAiModal';
import { ShareLicitacaoModal } from './ShareLicitacaoModal';

interface AdminLicitacoesTabProps {
  portalUser: PortalUser;
  units: DashboardUnitDatabase[];
  activeUnitId?: string;
  institutions: Institution[];
  partners: Institution[];
  canDelete: boolean;
  onNotify: (msg: string) => void;
}

function formatDateTimeDisplay(val: string): string {
  if (!val) return 'Não informada';
  // YYYY-MM-DDTHH:mm
  const localMatch = val.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (localMatch) {
    return `${localMatch[3]}/${localMatch[2]}/${localMatch[1]} às ${localMatch[4]}:${localMatch[5]}`;
  }
  const dateOnlyMatch = val.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    return `${dateOnlyMatch[3]}/${dateOnlyMatch[2]}/${dateOnlyMatch[1]}`;
  }
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parseValorEstimadoInput(raw: string): number | null {
  const trimmed = raw.trim().replace(/R\$/gi, '').replace(/\s+/g, '');
  if (!trimmed) return null;
  const normalized = trimmed.includes(',')
    ? trimmed.replace(/\./g, '').replace(',', '.')
    : trimmed;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100) / 100;
}

function toSafeHttpUrl(raw?: string | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function getStatusBadgeClasses(status: LicitacaoStatusAnalise): string {
  switch (status) {
    case 'Em Análise':
      return 'border-sky-200 bg-sky-50 text-sky-800';
    case 'Apto / Participar':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'Em Disputa':
      return 'border-indigo-200 bg-indigo-50 text-indigo-800';
    case 'Homologado':
      return 'border-teal-200 bg-teal-50 text-teal-800';
    case 'Descartado':
      return 'border-red-200 bg-red-50 text-red-700';
    case 'Encerrado':
      return 'border-slate-200 bg-slate-100 text-slate-600';
    default:
      return 'border-amber-200 bg-amber-50 text-amber-800';
  }
}

export const AdminLicitacoesTab: React.FC<AdminLicitacoesTabProps> = ({
  portalUser,
  units,
  activeUnitId,
  institutions,
  partners,
  canDelete,
  onNotify,
}) => {
  const [records, setRecords] = useState<LicitacaoRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Modal de Importação (PDF local / Texto / IA Gratuita JSON)
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiReviewNotice, setAiReviewNotice] = useState(false);
  const [importReviewDetail, setImportReviewDetail] = useState('');

  // Formulário de Licitações
  const [editId, setEditId] = useState<string | null>(null);
  const [numeroEdital, setNumeroEdital] = useState('');
  const [orgao, setOrgao] = useState('');
  const [estado, setEstado] = useState('');
  const [municipio, setMunicipio] = useState('');
  const [modalidade, setModalidade] = useState<LicitacaoModalidade>('Pregão Eletrônico');
  const [dataSessao, setDataSessao] = useState('');
  const [dataLimiteCredenciamento, setDataLimiteCredenciamento] = useState('');
  const [whatsappContato, setWhatsappContato] = useState(DEFAULT_HEMERA_WHATSAPP_DISPLAY);
  const [valorEstimado, setValorEstimado] = useState('');
  const [resumo, setResumo] = useState('');
  const [especialidadesValores, setEspecialidadesValores] = useState<
    LicitacaoEspecialidadeValor[]
  >([]);
  const [newEspNome, setNewEspNome] = useState('');
  const [newEspValor, setNewEspValor] = useState('');
  const [newEspUnidade, setNewEspUnidade] = useState<string>(LICITACAO_UNIDADES_VALOR[0]);
  const [newEspObs, setNewEspObs] = useState('');
  const [statusAnalise, setStatusAnalise] = useState<LicitacaoStatusAnalise>('Não Analisado');
  const [unidadeId, setUnidadeId] = useState('');
  const [participantesIds, setParticipantesIds] = useState<string[]>([]);
  const [participantesFallbackMap, setParticipantesFallbackMap] = useState<Record<string, string>>({});
  const [participantesPickerOpen, setParticipantesPickerOpen] = useState(false);
  const [participantesSearch, setParticipantesSearch] = useState('');
  const [observacoes, setObservacoes] = useState('');

  // Campos de rastreio e documentos
  const [arquivoOrigem, setArquivoOrigem] = useState('');
  const [arquivoTamanhoBytes, setArquivoTamanhoBytes] = useState<number | null>(null);
  const [origemCarregamento, setOrigemCarregamento] = useState('');
  const [dataImportacao, setDataImportacao] = useState('');
  const [linkDrive, setLinkDrive] = useState('');
  const [caminhoDrive, setCaminhoDrive] = useState('');
  const [documentosLinks, setDocumentosLinks] = useState<LicitacaoDocumentoLink[]>([]);
  const [newDocTipo, setNewDocTipo] = useState<string>(LICITACAO_DOCUMENTO_TIPOS[0]);
  const [newDocTitulo, setNewDocTitulo] = useState('');
  const [newDocUrl, setNewDocUrl] = useState('');
  const [resumoPdfFile, setResumoPdfFile] = useState<File | null>(null);
  const [existingResumoPdfNome, setExistingResumoPdfNome] = useState('');
  const [existingResumoPdfTipo, setExistingResumoPdfTipo] = useState('');
  const [existingResumoPdfTamanho, setExistingResumoPdfTamanho] = useState<number | null>(null);
  const [existingResumoPdfPartes, setExistingResumoPdfPartes] = useState<number | null>(null);
  const [removeResumoPdf, setRemoveResumoPdf] = useState(false);
  const [extractingResumoPdf, setExtractingResumoPdf] = useState(false);
  const [preenchidoPorIa, setPreenchidoPorIa] = useState(false);

  // Visualizador em tela do PDF de resumo e Modal de Compartilhamento WhatsApp
  const [pdfActionLoadingId, setPdfActionLoadingId] = useState<string | null>(null);
  const [pdfPreviewState, setPdfPreviewState] = useState<{
    record: LicitacaoRecord;
    blobUrl: string;
  } | null>(null);
  const [shareModalRecord, setShareModalRecord] = useState<LicitacaoRecord | null>(null);

  // Filtros da listagem
  const [searchQuery, setSearchQuery] = useState('');
  const [filterUf, setFilterUf] = useState('');
  const [filterModalidade, setFilterModalidade] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterParticipante, setFilterParticipante] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const formRef = useRef<HTMLFormElement | null>(null);
  const participantesPickerRef = useRef<HTMLDivElement | null>(null);
  const resumoPdfInputRef = useRef<HTMLInputElement | null>(null);

  const sortedInstitutions = useMemo(
    () => [...institutions].sort((a, b) => a.nome_fantasia.localeCompare(b.nome_fantasia, 'pt-BR')),
    [institutions]
  );

  const sortedPartners = useMemo(
    () => [...partners].sort((a, b) => a.nome_fantasia.localeCompare(b.nome_fantasia, 'pt-BR')),
    [partners]
  );

  const entityMap = useMemo(() => {
    const map = new Map<string, Institution>();
    for (const inst of sortedInstitutions) map.set(inst.id, inst);
    for (const partner of sortedPartners) map.set(partner.id, partner);
    return map;
  }, [sortedInstitutions, sortedPartners]);

  useEffect(() => {
    if (!participantesPickerOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        participantesPickerRef.current &&
        !participantesPickerRef.current.contains(event.target as Node)
      ) {
        setParticipantesPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [participantesPickerOpen]);

  const loadAll = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const items = await listLicitacoes();
      setRecords(items);
    } catch (err) {
      console.error('Erro ao carregar licitações:', err);
      setLoadError('Não foi possível carregar as licitações da nuvem.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const resetForm = () => {
    setEditId(null);
    setNumeroEdital('');
    setOrgao('');
    setEstado('');
    setMunicipio('');
    setModalidade('Pregão Eletrônico');
    setDataSessao('');
    setDataLimiteCredenciamento('');
    setWhatsappContato(DEFAULT_HEMERA_WHATSAPP_DISPLAY);
    setValorEstimado('');
    setResumo('');
    setEspecialidadesValores([]);
    setNewEspNome('');
    setNewEspValor('');
    setNewEspUnidade(LICITACAO_UNIDADES_VALOR[0]);
    setNewEspObs('');
    setStatusAnalise('Não Analisado');
    setUnidadeId('');
    setParticipantesIds([]);
    setParticipantesFallbackMap({});
    setParticipantesPickerOpen(false);
    setParticipantesSearch('');
    setObservacoes('');
    setArquivoOrigem('');
    setArquivoTamanhoBytes(null);
    setOrigemCarregamento('');
    setDataImportacao('');
    setLinkDrive('');
    setCaminhoDrive('');
    setDocumentosLinks([]);
    setNewDocTipo(LICITACAO_DOCUMENTO_TIPOS[0]);
    setNewDocTitulo('');
    setNewDocUrl('');
    setResumoPdfFile(null);
    setExistingResumoPdfNome('');
    setExistingResumoPdfTipo('');
    setExistingResumoPdfTamanho(null);
    setExistingResumoPdfPartes(null);
    setRemoveResumoPdf(false);
    setPreenchidoPorIa(false);
    setAiReviewNotice(false);
    setImportReviewDetail('');
  };

  useEffect(() => {
    return () => {
      if (pdfPreviewState?.blobUrl) {
        URL.revokeObjectURL(pdfPreviewState.blobUrl);
      }
    };
  }, [pdfPreviewState]);

  const closePdfPreview = () => {
    if (pdfPreviewState?.blobUrl) {
      URL.revokeObjectURL(pdfPreviewState.blobUrl);
    }
    setPdfPreviewState(null);
  };

  const handleOpenPdfPreview = async (rec: LicitacaoRecord) => {
    setPdfActionLoadingId(rec.id);
    try {
      const blob = await fetchLicitacaoResumoPdfBlob(rec);
      const blobUrl = URL.createObjectURL(blob);
      setPdfPreviewState((prev) => {
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        return { record: rec, blobUrl };
      });
    } catch (err) {
      console.error('Erro ao abrir PDF de resumo:', err);
      onNotify(
        err instanceof Error ? err.message : 'Não foi possível carregar o PDF de resumo.'
      );
    } finally {
      setPdfActionLoadingId(null);
    }
  };

  const handleDownloadPdfResumo = async (rec: LicitacaoRecord) => {
    setPdfActionLoadingId(rec.id);
    try {
      await downloadLicitacaoResumoPdf(rec, portalUser);
      onNotify(`Download iniciado: ${rec.resumo_pdf_nome || 'resumo.pdf'}`);
    } catch (err) {
      console.error('Erro ao baixar PDF de resumo:', err);
      onNotify(
        err instanceof Error ? err.message : 'Não foi possível baixar o PDF de resumo.'
      );
    } finally {
      setPdfActionLoadingId(null);
    }
  };

  const handleSelectResumoPdf = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;
    const validationErr = validateResumoPdfFile(file);
    if (validationErr) {
      onNotify(validationErr);
      return;
    }
    setResumoPdfFile(file);
    setRemoveResumoPdf(false);
  };

  const handleExtractFromResumoPdf = async () => {
    setExtractingResumoPdf(true);
    try {
      let pdfBlob: Blob | null = resumoPdfFile;
      if (!pdfBlob && editId && existingResumoPdfNome && !removeResumoPdf) {
        const currentRec = records.find((r) => r.id === editId);
        if (currentRec) {
          pdfBlob = await fetchLicitacaoResumoPdfBlob(currentRec);
        }
      }
      if (!pdfBlob) {
        onNotify('Anexe primeiro um PDF de Resumo para fazer a leitura.');
        return;
      }

      const extracted = await extractResumoPdfClientData(pdfBlob);
      const updatedParts: string[] = [];

      if (extracted.resumoObjetivo) {
        setResumo(extracted.resumoObjetivo);
        updatedParts.push('resumo objetivo');
      }
      if (extracted.dataAbertura) {
        setDataSessao(extracted.dataAbertura);
        updatedParts.push('data de abertura');
      }
      if (extracted.dataLimiteCredenciamento) {
        setDataLimiteCredenciamento(extracted.dataLimiteCredenciamento);
        updatedParts.push('prazo limite/vigência');
      }
      if (extracted.especialidadesValores.length > 0) {
        setEspecialidadesValores((prev) => {
          const existingKeys = new Set(
            prev.map((item) => item.especialidade.trim().toLowerCase())
          );
          const merged = [...prev];
          for (const esp of extracted.especialidadesValores) {
            const key = esp.especialidade.trim().toLowerCase();
            if (!existingKeys.has(key) && merged.length < 50) {
              existingKeys.add(key);
              merged.push(esp);
            }
          }
          return merged;
        });
        updatedParts.push(
          `${extracted.especialidadesValores.length} especialidade(s) com valor`
        );
      }

      if (updatedParts.length > 0) {
        onNotify(
          `PDF de resumo lido! Preenchido: ${updatedParts.join(', ')}. Revise antes de salvar.`
        );
      } else {
        onNotify(
          'O PDF foi lido, mas não encontramos datas ou valores estruturados. Revise os campos manualmente.'
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler o texto deste PDF (pode ser uma imagem escaneada).'
      );
    } finally {
      setExtractingResumoPdf(false);
    }
  };

  const handleAddDocumentoLink = () => {
    const titulo = newDocTitulo.trim();
    const url = newDocUrl.trim();
    if (!titulo) {
      onNotify('Informe o título/descrição do documento (ex.: Anexo I - Termo de Referência).');
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      onNotify('Informe um link válido começando com https:// (ex.: link do Google Drive).');
      return;
    }
    if (documentosLinks.length >= 15) {
      onNotify('Limite máximo de 15 documentos vinculados por licitação.');
      return;
    }
    setDocumentosLinks((prev) => [
      ...prev,
      {
        id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        tipo: newDocTipo,
        titulo,
        url,
      },
    ]);
    setNewDocTitulo('');
    setNewDocUrl('');
  };

  const handleRemoveDocumentoLink = (docId: string) => {
    setDocumentosLinks((prev) => prev.filter((item) => item.id !== docId));
  };

  const handleAddEspecialidadeValor = () => {
    const esp = newEspNome.trim();
    if (!esp) {
      onNotify('Informe o nome da especialidade (ex.: Clínica Médica, Pediatria, Ortopedia).');
      return;
    }
    if (especialidadesValores.length >= 50) {
      onNotify('Limite máximo de 50 especialidades por licitação.');
      return;
    }
    const parsedValor = newEspValor.trim() ? parseValorEstimadoInput(newEspValor) : null;
    setEspecialidadesValores((prev) => [
      ...prev,
      {
        id: `esp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        especialidade: esp.slice(0, 160),
        valor_hora: parsedValor,
        unidade_valor: newEspUnidade,
        observacao: newEspObs.trim().slice(0, 300),
      },
    ]);
    setNewEspNome('');
    setNewEspValor('');
    setNewEspObs('');
  };

  const handleRemoveEspecialidadeValor = (espId: string) => {
    setEspecialidadesValores((prev) => prev.filter((item) => item.id !== espId));
  };

  const toggleParticipante = (entityId: string) => {
    setParticipantesIds((prev) => {
      if (prev.includes(entityId)) {
        return prev.filter((id) => id !== entityId);
      }
      if (prev.length >= 30) {
        onNotify('Limite máximo de 30 parceiros/instituições por licitação atingido.');
        return prev;
      }
      return [...prev, entityId];
    });
  };

  const handleApplyAiExtraction = (payload: EditalImportCompletionPayload) => {
    const { extracted } = payload;
    setEditId(null);
    setNumeroEdital(extracted.numero_edital || '');
    setOrgao(extracted.orgao || '');
    setEstado(extracted.estado || '');
    setMunicipio(extracted.municipio || '');
    setModalidade(extracted.modalidade || 'Outro');
    setDataSessao(extracted.data_sessao || '');
    setDataLimiteCredenciamento('');
    setWhatsappContato(DEFAULT_HEMERA_WHATSAPP_DISPLAY);
    setValorEstimado(
      extracted.valor_estimado !== null && extracted.valor_estimado !== undefined
        ? String(extracted.valor_estimado)
        : ''
    );
    setResumo(extracted.resumo || '');
    setEspecialidadesValores([]);
    setNewEspNome('');
    setNewEspValor('');
    setNewEspUnidade(LICITACAO_UNIDADES_VALOR[0]);
    setNewEspObs('');

    // Campos automáticos de rastreio e status padrão pós-importação
    setStatusAnalise('Em Análise');
    setUnidadeId('');
    setParticipantesIds([]);
    setParticipantesFallbackMap({});
    setParticipantesPickerOpen(false);
    setParticipantesSearch('');
    setObservacoes('');
    setArquivoOrigem(payload.arquivo_origem);
    setArquivoTamanhoBytes(payload.arquivo_tamanho_bytes);
    setOrigemCarregamento(payload.origem_carregamento);
    setDataImportacao(payload.data_importacao);
    setLinkDrive(payload.link_drive);
    setCaminhoDrive(payload.caminho_drive);
    setDocumentosLinks([]);
    setResumoPdfFile(null);
    setExistingResumoPdfNome('');
    setExistingResumoPdfTipo('');
    setExistingResumoPdfTamanho(null);
    setExistingResumoPdfPartes(null);
    setRemoveResumoPdf(false);
    setPreenchidoPorIa(payload.sourceMethod === 'ia_json');
    setAiReviewNotice(true);
    setImportReviewDetail(payload.detailNote || '');

    onNotify(
      payload.sourceMethod === 'ia_json'
        ? 'Dados importados do JSON da IA. Revise os campos antes de salvar.'
        : 'Dados extraídos localmente no navegador. Revise e complemente os campos antes de salvar.'
    );
    window.setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };

  const handleStartEdit = (rec: LicitacaoRecord) => {
    setEditId(rec.id);
    setNumeroEdital(rec.numero_edital);
    setOrgao(rec.orgao);
    setEstado(rec.estado);
    setMunicipio(rec.municipio);
    setModalidade(rec.modalidade);
    setDataSessao(rec.data_sessao);
    setDataLimiteCredenciamento(rec.data_limite_credenciamento || '');
    setWhatsappContato(rec.whatsapp_contato || DEFAULT_HEMERA_WHATSAPP_DISPLAY);
    setValorEstimado(rec.valor_estimado !== null ? String(rec.valor_estimado) : '');
    setResumo(rec.resumo);
    setEspecialidadesValores(rec.especialidades_valores || []);
    setNewEspNome('');
    setNewEspValor('');
    setNewEspUnidade(LICITACAO_UNIDADES_VALOR[0]);
    setNewEspObs('');
    setStatusAnalise(rec.status_analise);
    setUnidadeId(rec.unidade_id || '');
    const savedIds = rec.participantes_ids || [];
    const savedNames = rec.participantes_nomes || [];
    const fallbackObj: Record<string, string> = {};
    savedIds.forEach((id, idx) => {
      if (savedNames[idx]) fallbackObj[id] = savedNames[idx];
    });
    setParticipantesIds(savedIds);
    setParticipantesFallbackMap(fallbackObj);
    setParticipantesPickerOpen(false);
    setParticipantesSearch('');
    setObservacoes(rec.observacoes || '');
    setArquivoOrigem(rec.arquivo_origem || '');
    setArquivoTamanhoBytes(rec.arquivo_tamanho_bytes);
    setOrigemCarregamento(rec.origem_carregamento || '');
    setDataImportacao(rec.data_importacao || '');
    setLinkDrive(rec.link_drive || '');
    setCaminhoDrive(rec.caminho_drive || '');
    setDocumentosLinks(rec.documentos_links || []);
    setNewDocTipo(LICITACAO_DOCUMENTO_TIPOS[0]);
    setNewDocTitulo('');
    setNewDocUrl('');
    setResumoPdfFile(null);
    setExistingResumoPdfNome(rec.resumo_pdf_nome || '');
    setExistingResumoPdfTipo(rec.resumo_pdf_tipo || '');
    setExistingResumoPdfTamanho(rec.resumo_pdf_tamanho ?? null);
    setExistingResumoPdfPartes(rec.resumo_pdf_partes ?? null);
    setRemoveResumoPdf(false);
    setPreenchidoPorIa(rec.preenchido_por_ia);
    setAiReviewNotice(false);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!numeroEdital.trim() && !orgao.trim()) {
      onNotify('Informe ao menos o Número do Edital ou o Órgão contratante.');
      return;
    }

    const safeValor = parseValorEstimadoInput(valorEstimado);

    const matchedUnit = units.find((u) => u.id === unidadeId);
    const trimmedLink = linkDrive.trim();
    if (trimmedLink && !/^https?:\/\//i.test(trimmedLink)) {
      onNotify('O Link do Google Drive deve começar com https:// (ou utilize o campo Caminho / Pasta).');
      return;
    }

    setSaving(true);
    try {
      const resolvedParticipantesNomes = participantesIds
        .map((id) => {
          const found = entityMap.get(id);
          if (found) return found.nome_fantasia || found.razao_social;
          return participantesFallbackMap[id] || '';
        })
        .filter(Boolean);

      const saved = await saveLicitacao(
        {
          id: editId || undefined,
          numero_edital: numeroEdital.trim(),
          orgao: orgao.trim(),
          estado: estado.trim().toUpperCase(),
          municipio: municipio.trim(),
          modalidade,
          data_sessao: dataSessao.trim(),
          data_limite_credenciamento: dataLimiteCredenciamento.trim(),
          valor_estimado: safeValor,
          resumo: resumo.trim(),
          especialidades_valores: especialidadesValores,
          whatsapp_contato: whatsappContato.trim() || DEFAULT_HEMERA_WHATSAPP_DISPLAY,
          status_analise: statusAnalise,
          arquivo_origem: arquivoOrigem.trim() || 'Cadastro manual',
          arquivo_tamanho_bytes: arquivoTamanhoBytes,
          origem_carregamento: origemCarregamento.trim() || 'Cadastro manual',
          data_importacao: dataImportacao.trim(),
          link_drive: trimmedLink,
          caminho_drive: caminhoDrive.trim(),
          documentos_links: documentosLinks,
          resumo_pdf_nome: existingResumoPdfNome,
          resumo_pdf_tipo: existingResumoPdfTipo,
          resumo_pdf_tamanho: existingResumoPdfTamanho,
          resumo_pdf_partes: existingResumoPdfPartes,
          resumo_pdf_file: resumoPdfFile,
          remove_resumo_pdf: removeResumoPdf,
          unidade_id: matchedUnit?.id || '',
          unidade_nome: matchedUnit?.unidade.nome || '',
          participantes_ids: participantesIds,
          participantes_nomes: resolvedParticipantesNomes,
          preenchido_por_ia: preenchidoPorIa,
          observacoes: observacoes.trim(),
        },
        portalUser
      );

      setRecords((prev) =>
        editId
          ? prev.map((r) =>
              r.id === saved.id
                ? {
                    ...saved,
                    share_token: r.share_token,
                    share_ativo: r.share_ativo,
                    share_permitir_pdf: r.share_permitir_pdf,
                    share_destinatario: r.share_destinatario,
                    share_updated_at: r.share_updated_at,
                    created_by_uid: r.created_by_uid,
                    created_by_nome: r.created_by_nome,
                    created_at: r.created_at,
                  }
                : r
            )
          : [saved, ...prev]
      );
      onNotify(
        editId
          ? `Licitação ${saved.numero_edital || saved.orgao} atualizada na nuvem.`
          : `Licitação ${saved.numero_edital || saved.orgao} salva na nuvem.`
      );
      resetForm();
    } catch (err) {
      console.error('Erro ao salvar licitação:', err);
      onNotify(
        err instanceof Error ? err.message : 'Não foi possível salvar a licitação na nuvem.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rec: LicitacaoRecord) => {
    if (!canDelete) return;
    setDeletingId(rec.id);
    try {
      await deleteLicitacao(rec, portalUser);
      setRecords((prev) => prev.filter((r) => r.id !== rec.id));
      if (editId === rec.id) resetForm();
      setConfirmDeleteId(null);
      onNotify(`Licitação ${rec.numero_edital || rec.orgao} excluída.`);
    } catch (err) {
      console.error('Erro ao excluir licitação:', err);
      onNotify('Não foi possível excluir a licitação.');
    } finally {
      setDeletingId(null);
    }
  };

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (filterUf && rec.estado !== filterUf) return false;
      if (filterModalidade && rec.modalidade !== filterModalidade) return false;
      if (filterStatus && rec.status_analise !== filterStatus) return false;
      if (filterParticipante && !(rec.participantes_ids || []).includes(filterParticipante)) {
        return false;
      }
      if (q) {
        const hay = [
          rec.numero_edital,
          rec.orgao,
          rec.municipio,
          rec.estado,
          rec.resumo,
          rec.arquivo_origem,
          rec.caminho_drive,
          ...(rec.participantes_nomes || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, searchQuery, filterUf, filterModalidade, filterStatus, filterParticipante]);

  const filteredInstitutionsForPicker = useMemo(() => {
    const q = participantesSearch.trim().toLowerCase();
    if (!q) return sortedInstitutions;
    return sortedInstitutions.filter((inst) =>
      `${inst.nome_fantasia} ${inst.razao_social} ${inst.cnpj} ${inst.municipio_sede}`
        .toLowerCase()
        .includes(q)
    );
  }, [sortedInstitutions, participantesSearch]);

  const filteredPartnersForPicker = useMemo(() => {
    const q = participantesSearch.trim().toLowerCase();
    if (!q) return sortedPartners;
    return sortedPartners.filter((p) =>
      `${p.nome_fantasia} ${p.razao_social} ${p.cnpj} ${p.segmento || ''} ${p.municipio_sede}`
        .toLowerCase()
        .includes(q)
    );
  }, [sortedPartners, participantesSearch]);

  const kpis = useMemo(() => {
    const emAnalise = records.filter((r) => r.status_analise === 'Em Análise').length;
    const aptosOuDisputa = records.filter(
      (r) => r.status_analise === 'Apto / Participar' || r.status_analise === 'Em Disputa'
    ).length;
    const valorTotal = records.reduce(
      (acc, r) => acc + (typeof r.valor_estimado === 'number' ? r.valor_estimado : 0),
      0
    );
    return {
      total: records.length,
      emAnalise,
      aptosOuDisputa,
      valorTotal,
    };
  }, [records]);

  const parsedValorPreview = useMemo(
    () => parseValorEstimadoInput(valorEstimado),
    [valorEstimado]
  );

  return (
    <div className="space-y-6">
      {/* Cabeçalho do Módulo Independente de Licitações */}
      <div className="rounded-xl border border-[#0F4C5C]/25 border-t-4 border-t-[#0F4C5C] bg-gradient-to-b from-[#eaf5f7]/90 to-white p-6 shadow-xs sm:p-7">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0F4C5C] text-white shadow-xs">
              <Gavel className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#0F4C5C]">
                Hêmera Gestão · Módulo Independente
              </p>
              <h1 className="mt-0.5 font-display text-2xl font-bold tracking-tight text-slate-900">
                Gestão de Licitações e Editais
              </h1>
              <p className="mt-1 max-w-2xl text-xs text-slate-600 sm:text-sm">
                Centralize editais, credenciamentos, PDFs de resumo e pastas do Drive de forma independente das unidades, vinculando parceiros, instituições e projetos quando necessário.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Atualizar
            </button>
            <button
              type="button"
              onClick={() => setAiModalOpen(true)}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white shadow-xs hover:bg-[#0b3a47] cursor-pointer"
            >
              <Sparkles className="h-4 w-4" />
              Importar Edital (PDF / IA)
            </button>
          </div>
        </div>
      </div>

      {/* Resumo de KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-[11px] font-medium text-slate-500">Editais Cadastrados</p>
          <p className="mt-1 font-display text-xl font-bold text-slate-900 tabular-nums">
            {kpis.total}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-[11px] font-medium text-slate-500">Em Análise</p>
          <p className="mt-1 font-display text-xl font-bold text-[#00609e] tabular-nums">
            {kpis.emAnalise}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-[11px] font-medium text-slate-500">Aptos / Em Disputa</p>
          <p className="mt-1 font-display text-xl font-bold text-emerald-700 tabular-nums">
            {kpis.aptosOuDisputa}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-[11px] font-medium text-slate-500">Volume Estimado Total</p>
          <p className="mt-1 font-display text-lg font-bold text-slate-900 tabular-nums">
            {formatCurrencyBR(kpis.valorTotal)}
          </p>
        </div>
      </div>

      {/* Formulário de Cadastro / Edição */}
      <form
        ref={formRef}
        onSubmit={(e) => void handleSubmit(e)}
        className="scroll-mt-20 rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              {editId ? 'Editar Licitação' : 'Cadastrar Nova Licitação / Edital'}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Preencha os campos abaixo ou utilize &ldquo;Importar Edital (PDF / IA)&rdquo; para ler o PDF localmente ou colar o JSON do Gemini gratuito.
            </p>
          </div>
          {!editId && (
            <button
              type="button"
              onClick={() => setAiModalOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#00609e]/30 bg-[#e6f2fb] px-3 text-xs font-semibold text-[#00609e] hover:bg-[#d5eaf8] cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Importar Edital (PDF / IA)
            </button>
          )}
        </div>

        {/* Aviso discreto pós-preenchimento automático */}
        {aiReviewNotice && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#00609e]" />
              <div>
                <p>
                  <strong>Dados preenchidos automaticamente</strong> — revise antes de salvar.
                </p>
                {importReviewDetail && (
                  <p className="mt-0.5 text-[11px] text-sky-800/80">{importReviewDetail}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAiReviewNotice(false)}
              className="text-[11px] font-medium text-sky-700 hover:underline cursor-pointer"
            >
              Ocultar aviso
            </button>
          </div>
        )}

        {/* Linha 1: Número, Modalidade, Status */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Nº do Edital / Processo *
            </label>
            <input
              type="text"
              value={numeroEdital}
              onChange={(e) => setNumeroEdital(e.target.value)}
              placeholder="Ex.: PE 014/2026 ou Processo 120/2026"
              maxLength={120}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Modalidade</label>
            <select
              value={modalidade}
              onChange={(e) => setModalidade(e.target.value as LicitacaoModalidade)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            >
              {LICITACAO_MODALIDADES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Status de Análise
            </label>
            <select
              value={statusAnalise}
              onChange={(e) => setStatusAnalise(e.target.value as LicitacaoStatusAnalise)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            >
              {LICITACAO_STATUS_ANALISE.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Linha 2: Órgão, UF, Município */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-6">
            <label className="block text-xs font-semibold text-slate-700">
              Órgão / Prefeitura / Fundo Municipal *
            </label>
            <input
              type="text"
              value={orgao}
              onChange={(e) => setOrgao(e.target.value)}
              placeholder="Ex.: Fundo Municipal de Saúde de Balneário Barra do Sul"
              maxLength={240}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">UF</label>
            <select
              value={estado}
              onChange={(e) => setEstado(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            >
              <option value="">—</option>
              {ESTADOS_BR.map((uf) => (
                <option key={uf} value={uf}>
                  {uf}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4">
            <label className="block text-xs font-semibold text-slate-700">Município</label>
            <input
              type="text"
              value={municipio}
              onChange={(e) => setMunicipio(e.target.value)}
              placeholder="Ex.: Joinville"
              maxLength={160}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            />
          </div>
        </div>

        {/* Linha 3: Data da Sessão, Data Limite Credenciamento, Valor Estimado */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Data e Hora da Sessão / Abertura
            </label>
            <input
              type="datetime-local"
              value={dataSessao}
              onChange={(e) => setDataSessao(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Data Limite para Credenciamento
            </label>
            <input
              type="date"
              value={dataLimiteCredenciamento.slice(0, 10)}
              onChange={(e) => setDataLimiteCredenciamento(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Valor Estimado (R$)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={valorEstimado}
              onChange={(e) => setValorEstimado(e.target.value)}
              placeholder="Ex.: 450000.00"
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            />
            {parsedValorPreview !== null && (
              <p className="mt-1 text-[11px] font-medium text-slate-500 tabular-nums">
                {formatCurrencyBR(parsedValorPreview)}
              </p>
            )}
          </div>
        </div>

        {/* Linha 3B: Unidade Vinculada + WhatsApp de Contato para Validação */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Unidade / Projeto Vinculado (opcional)
            </label>
            <select
              value={unidadeId}
              onChange={(e) => setUnidadeId(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            >
              <option value="">Sem vínculo específico (Geral)</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.unidade.nome}
                  {activeUnitId && u.id === activeUnitId ? ' (Ativa)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              WhatsApp de Retorno / Dúvidas (página do cliente)
            </label>
            <input
              type="text"
              value={whatsappContato}
              onChange={(e) => setWhatsappContato(e.target.value)}
              maxLength={30}
              placeholder="(17) 99717-6084"
              className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            />
          </div>
        </div>

        {/* Linha 4: Parceiros / Instituições Participantes (Múltipla Seleção) */}
        <div ref={participantesPickerRef} className="relative">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-slate-700">
              Parceiros / Instituições Participantes (múltipla seleção — opcional)
            </label>
            <div className="flex items-center gap-2">
              {participantesIds.length > 0 && (
                <>
                  <span className="text-[11px] font-medium text-[#00609e]">
                    {participantesIds.length}{' '}
                    {participantesIds.length === 1 ? 'selecionado' : 'selecionados'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setParticipantesIds([])}
                    className="text-[11px] font-medium text-slate-500 hover:text-red-600 hover:underline cursor-pointer"
                  >
                    Limpar seleção
                  </button>
                </>
              )}
            </div>
          </div>

          <div
            onClick={() => setParticipantesPickerOpen((prev) => !prev)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setParticipantesPickerOpen((prev) => !prev);
              }
            }}
            aria-expanded={participantesPickerOpen}
            className="mt-1 flex min-h-9 w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 hover:border-slate-400 focus:border-[#00609e] focus:outline-none cursor-pointer"
          >
            <div className="flex flex-1 flex-wrap items-center gap-1.5">
              {participantesIds.length === 0 ? (
                <span className="text-slate-400">
                  Clique para selecionar uma ou mais instituições e/ou parceiros participantes...
                </span>
              ) : (
                participantesIds.map((id) => {
                  const entity = entityMap.get(id);
                  const isPartner = entity?.entity_type === 'parceiro';
                  const displayName =
                    entity?.nome_fantasia ||
                    entity?.razao_social ||
                    participantesFallbackMap[id] ||
                    id;
                  return (
                    <span
                      key={id}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                        isPartner
                          ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                          : 'border-sky-200 bg-sky-50 text-[#00609e]'
                      }`}
                    >
                      {isPartner ? (
                        <Handshake className="h-3 w-3 shrink-0" />
                      ) : (
                        <Building2 className="h-3 w-3 shrink-0" />
                      )}
                      <span className="opacity-70 text-[10px]">
                        {isPartner ? 'Parceiro:' : 'Inst.:'}
                      </span>
                      <span>{displayName}</span>
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          toggleParticipante(id);
                        }}
                        className="ml-0.5 rounded p-0.5 hover:bg-black/10 cursor-pointer"
                        aria-label={`Remover ${displayName}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })
              )}
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                participantesPickerOpen ? 'rotate-180' : ''
              }`}
            />
          </div>

          {participantesPickerOpen && (
            <div className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              {sortedInstitutions.length + sortedPartners.length > 4 && (
                <div className="border-b border-slate-100 bg-slate-50 p-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={participantesSearch}
                      onChange={(e) => setParticipantesSearch(e.target.value)}
                      placeholder="Buscar instituição ou parceiro por nome, CNPJ ou município..."
                      className="h-8 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="max-h-64 overflow-y-auto p-2 space-y-3">
                {sortedInstitutions.length === 0 && sortedPartners.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-slate-500">
                    Nenhuma instituição ou parceiro cadastrado ainda. Cadastre em{' '}
                    <strong>Instituições</strong> ou <strong>Parceiros</strong> para selecionar aqui.
                  </p>
                ) : filteredInstitutionsForPicker.length === 0 &&
                  filteredPartnersForPicker.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-slate-500">
                    Nenhum resultado encontrado para &ldquo;{participantesSearch}&rdquo;.
                  </p>
                ) : (
                  <>
                    {filteredInstitutionsForPicker.length > 0 && (
                      <div>
                        <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Instituições ({filteredInstitutionsForPicker.length})
                        </p>
                        <div className="space-y-0.5">
                          {filteredInstitutionsForPicker.map((inst) => {
                            const checked = participantesIds.includes(inst.id);
                            return (
                              <button
                                key={inst.id}
                                type="button"
                                onClick={() => toggleParticipante(inst.id)}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer ${
                                  checked
                                    ? 'bg-sky-50 text-[#00609e]'
                                    : 'text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span
                                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                      checked
                                        ? 'border-[#00609e] bg-[#00609e] text-white'
                                        : 'border-slate-300 bg-white'
                                    }`}
                                  >
                                    {checked && <Check className="h-3 w-3" />}
                                  </span>
                                  <Building2 className="h-3.5 w-3.5 shrink-0 text-[#00609e]/80" />
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold">{inst.nome_fantasia}</p>
                                    {(inst.municipio_sede || inst.cnpj) && (
                                      <p className="truncate text-[11px] text-slate-500">
                                        {[
                                          inst.municipio_sede
                                            ? `${inst.municipio_sede}${inst.uf ? `/${inst.uf}` : ''}`
                                            : '',
                                          inst.cnpj,
                                        ]
                                          .filter(Boolean)
                                          .join(' · ')}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                {inst.status === 'inativo' && (
                                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                    Inativo
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {filteredPartnersForPicker.length > 0 && (
                      <div>
                        <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Parceiros ({filteredPartnersForPicker.length})
                        </p>
                        <div className="space-y-0.5">
                          {filteredPartnersForPicker.map((partner) => {
                            const checked = participantesIds.includes(partner.id);
                            return (
                              <button
                                key={partner.id}
                                type="button"
                                onClick={() => toggleParticipante(partner.id)}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer ${
                                  checked
                                    ? 'bg-indigo-50 text-indigo-800'
                                    : 'text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span
                                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                      checked
                                        ? 'border-indigo-600 bg-indigo-600 text-white'
                                        : 'border-slate-300 bg-white'
                                    }`}
                                  >
                                    {checked && <Check className="h-3 w-3" />}
                                  </span>
                                  <Handshake className="h-3.5 w-3.5 shrink-0 text-indigo-600/80" />
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold">{partner.nome_fantasia}</p>
                                    {(partner.segmento || partner.municipio_sede || partner.cnpj) && (
                                      <p className="truncate text-[11px] text-slate-500">
                                        {[
                                          partner.segmento,
                                          partner.municipio_sede
                                            ? `${partner.municipio_sede}${
                                                partner.uf ? `/${partner.uf}` : ''
                                              }`
                                            : '',
                                          partner.cnpj,
                                        ]
                                          .filter(Boolean)
                                          .join(' · ')}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                {partner.status === 'inativo' && (
                                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                    Inativo
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-3 py-2">
                <span className="text-[11px] text-slate-500">
                  Você pode marcar quantas instituições ou parceiros forem participar juntos.
                </span>
                <button
                  type="button"
                  onClick={() => setParticipantesPickerOpen(false)}
                  className="rounded-lg bg-[#00609e] px-3 py-1 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                >
                  Concluir
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Especialidades e Valores (Valor Hora / Valor Pago para página de validação) */}
        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/35 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Stethoscope className="h-4 w-4 text-emerald-700" />
              <div>
                <h4 className="text-xs font-bold text-slate-800">
                  Tabela de Especialidades e Valores Pagos (opcional — aparece no link do cliente)
                </h4>
                <p className="text-[11px] text-slate-500">
                  Informe as especialidades e o valor hora ou valor pago pelo edital para que o cliente valide rapidamente pelo celular.
                </p>
              </div>
            </div>
            {especialidadesValores.length > 0 && (
              <span className="text-[11px] font-semibold text-emerald-800">
                {especialidadesValores.length}{' '}
                {especialidadesValores.length === 1 ? 'especialidade' : 'especialidades'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
            <input
              type="text"
              value={newEspNome}
              onChange={(e) => setNewEspNome(e.target.value)}
              placeholder="Especialidade (ex.: Clínica Médica, Pediatria)"
              maxLength={160}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 md:col-span-4"
            />
            <input
              type="number"
              step="0.01"
              min="0"
              value={newEspValor}
              onChange={(e) => setNewEspValor(e.target.value)}
              placeholder="Valor R$ (ex.: 150.00)"
              className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 md:col-span-2"
            />
            <select
              value={newEspUnidade}
              onChange={(e) => setNewEspUnidade(e.target.value)}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800 md:col-span-2"
            >
              {LICITACAO_UNIDADES_VALOR.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newEspObs}
              onChange={(e) => setNewEspObs(e.target.value)}
              placeholder="Obs. opcional (ex.: Plantão diurno)"
              maxLength={300}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 md:col-span-2"
            />
            <button
              type="button"
              onClick={handleAddEspecialidadeValor}
              className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer md:col-span-2"
            >
              <Plus className="h-3.5 w-3.5" />
              Adicionar
            </button>
          </div>

          {especialidadesValores.length > 0 && (
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white overflow-hidden">
              {especialidadesValores.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-slate-900">{item.especialidade}</span>
                    {item.observacao && (
                      <span className="ml-2 text-[11px] text-slate-500">· {item.observacao}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="font-mono font-bold text-[#003b66] tabular-nums">
                      {item.valor_hora !== null
                        ? formatCurrencyBR(item.valor_hora)
                        : 'A definir'}
                      {item.unidade_valor ? ` / ${item.unidade_valor}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveEspecialidadeValor(item.id)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                      aria-label={`Remover ${item.especialidade}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Resumo Executivo + PDF de Resumo (1-2 páginas) */}
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Resumo Executivo (Objeto, Exigências de Habilitação / Atestados e Prazo / Local)
            </label>
            <textarea
              rows={5}
              value={resumo}
              onChange={(e) => setResumo(e.target.value)}
              maxLength={6000}
              placeholder="(1) Objeto principal; (2) Principais exigências de habilitação e atestados técnicos; (3) Prazo ou local de execução..."
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-[#00609e] focus:outline-none"
            />
          </div>

          {/* Upload do PDF de Resumo (1-2 páginas) */}
          <div className="rounded-xl border border-[#00609e]/20 bg-[#f7fbfe] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[#00609e]" />
                <div>
                  <h4 className="text-xs font-bold text-slate-800">
                    Documento PDF de Resumo (1 a 2 páginas — opcional)
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Disponível para visualização em tela e download apenas para gestores Hêmera e usuários com permissão (até {formatFileSizeBR(MAX_RESUMO_PDF_BYTES)}).
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => resumoPdfInputRef.current?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#00609e]/30 bg-white px-3 text-xs font-semibold text-[#00609e] hover:bg-sky-50 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                {resumoPdfFile || (existingResumoPdfNome && !removeResumoPdf)
                  ? 'Trocar PDF de Resumo'
                  : 'Anexar PDF de Resumo'}
              </button>
              <input
                ref={resumoPdfInputRef}
                type="file"
                accept=".pdf,application/pdf"
                onChange={handleSelectResumoPdf}
                className="hidden"
              />
            </div>

            {resumoPdfFile ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-white px-3 py-2 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-[#00609e]" />
                  <span className="truncate font-semibold text-slate-900">
                    {resumoPdfFile.name}
                  </span>
                  <span className="shrink-0 text-[11px] text-slate-500">
                    ({formatFileSizeBR(resumoPdfFile.size)} · novo arquivo pronto para salvar)
                  </span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={extractingResumoPdf}
                    onClick={() => void handleExtractFromResumoPdf()}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-[#00609e]/30 bg-[#e6f2fb] px-2.5 text-[11px] font-semibold text-[#00609e] hover:bg-[#d5eaf8] disabled:opacity-60 cursor-pointer"
                  >
                    {extractingResumoPdf ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    {extractingResumoPdf ? 'Lendo PDF...' : 'Preencher resumo, datas e valores'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setResumoPdfFile(null)}
                    className="text-[11px] font-medium text-red-600 hover:underline cursor-pointer"
                  >
                    Remover
                  </button>
                </div>
              </div>
            ) : existingResumoPdfNome && !removeResumoPdf ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span className="truncate font-semibold text-slate-900">
                    {existingResumoPdfNome}
                  </span>
                  {existingResumoPdfTamanho ? (
                    <span className="shrink-0 text-[11px] text-slate-500">
                      ({formatFileSizeBR(existingResumoPdfTamanho)} · salvo na nuvem)
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  {editId && (
                    <button
                      type="button"
                      disabled={extractingResumoPdf}
                      onClick={() => void handleExtractFromResumoPdf()}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[#00609e]/30 bg-[#e6f2fb] px-2.5 text-[11px] font-semibold text-[#00609e] hover:bg-[#d5eaf8] disabled:opacity-60 cursor-pointer"
                    >
                      {extractingResumoPdf ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      {extractingResumoPdf ? 'Lendo PDF...' : 'Ler resumo, datas e valores'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setRemoveResumoPdf(true)}
                    className="text-[11px] font-medium text-red-600 hover:underline cursor-pointer"
                  >
                    Remover PDF ao salvar
                  </button>
                </div>
              </div>
            ) : removeResumoPdf ? (
              <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                <span>O PDF de resumo atual será removido ao salvar as alterações.</span>
                <button
                  type="button"
                  onClick={() => setRemoveResumoPdf(false)}
                  className="font-semibold underline cursor-pointer"
                >
                  Desfazer
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Bloco de Rastreio, Origem do Carregamento e Google Drive */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-[#00609e]" />
            <h4 className="text-xs font-bold text-slate-800">
              Rastreio do Edital e Documentos no Google Drive
            </h4>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">
                Arquivo / Origem
              </label>
              <input
                type="text"
                value={arquivoOrigem}
                onChange={(e) => setArquivoOrigem(e.target.value)}
                placeholder="Ex.: Edital_PE_014_2026.pdf ou Texto colado"
                maxLength={260}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">
                Origem do Carregamento (Automático)
              </label>
              <input
                type="text"
                value={origemCarregamento}
                onChange={(e) => setOrigemCarregamento(e.target.value)}
                placeholder="Preenchido automaticamente na importação"
                maxLength={320}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-[11px] text-slate-700"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">
                Data / Hora da Importação
              </label>
              <input
                type="text"
                readOnly
                value={dataImportacao ? formatDateTimeDisplay(dataImportacao) : '—'}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs text-slate-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">
                Link Principal / Pasta da Licitação no Google Drive (URL https://...)
              </label>
              <input
                type="url"
                value={linkDrive}
                onChange={(e) => setLinkDrive(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                maxLength={1000}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600">
                Caminho / Pasta no Drive ou Local (editável)
              </label>
              <input
                type="text"
                value={caminhoDrive}
                onChange={(e) => setCaminhoDrive(e.target.value)}
                placeholder="Ex.: Drive Compartilhado / Licitações 2026 / SC / PE 014"
                maxLength={500}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900"
              />
            </div>
          </div>

          {/* Lista de múltiplos documentos do processo (3 a 5+ arquivos no Drive) */}
          <div className="border-t border-slate-200 pt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5 text-[#00609e]" />
                <span className="text-[11px] font-bold text-slate-700">
                  Documentos do Processo no Drive (opcional — para processos com 3, 5 ou mais arquivos)
                </span>
              </div>
              {documentosLinks.length > 0 && (
                <span className="text-[11px] font-medium text-[#00609e]">
                  {documentosLinks.length} {documentosLinks.length === 1 ? 'documento' : 'documentos'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
              <select
                value={newDocTipo}
                onChange={(e) => setNewDocTipo(e.target.value)}
                className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-800 md:col-span-3"
              >
                {LICITACAO_DOCUMENTO_TIPOS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newDocTitulo}
                onChange={(e) => setNewDocTitulo(e.target.value)}
                placeholder="Título (ex.: Anexo I - Termo de Referência)"
                maxLength={200}
                className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 md:col-span-4"
              />
              <input
                type="url"
                value={newDocUrl}
                onChange={(e) => setNewDocUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/..."
                maxLength={1000}
                className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 md:col-span-3"
              />
              <button
                type="button"
                onClick={handleAddDocumentoLink}
                className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-[#00609e]/30 bg-white px-2.5 text-xs font-semibold text-[#00609e] hover:bg-sky-50 cursor-pointer md:col-span-2"
              >
                <Plus className="h-3.5 w-3.5" />
                Adicionar
              </button>
            </div>

            {documentosLinks.length > 0 && (
              <div className="space-y-1.5">
                {documentosLinks.map((docItem) => (
                  <div
                    key={docItem.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {docItem.tipo}
                      </span>
                      {toSafeHttpUrl(docItem.url) ? (
                        <a
                          href={toSafeHttpUrl(docItem.url)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate font-medium text-[#00609e] hover:underline"
                        >
                          {docItem.titulo}
                        </a>
                      ) : (
                        <span className="truncate font-medium text-slate-600">{docItem.titulo}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveDocumentoLink(docItem.id)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                      aria-label={`Remover ${docItem.titulo}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Observações internas */}
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Observações / Encaminhamentos Internos (opcional)
          </label>
          <input
            type="text"
            value={observacoes}
            onChange={(e) => setObservacoes(e.target.value)}
            maxLength={2000}
            placeholder="Ex.: Verificar certidão técnica junto à engenharia clínica antes do prazo de impugnação..."
            className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900"
          />
        </div>

        {/* Ações do formulário */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
          {(editId || aiReviewNotice || numeroEdital || orgao) && (
            <button
              type="button"
              onClick={resetForm}
              disabled={saving}
              className="h-9 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {editId ? 'Cancelar Edição' : 'Limpar Formulário'}
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] disabled:opacity-60 cursor-pointer"
          >
            {saving ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Salvando...
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                {editId ? 'Salvar Alterações' : 'Salvar Licitação'}
              </>
            )}
          </button>
        </div>
      </form>

      {/* Filtros e Listagem */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <h3 className="font-display text-sm font-bold text-slate-900">
            Licitações Cadastradas ({filteredRecords.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar edital, órgão, município..."
                className="h-8 w-52 rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-xs text-slate-800"
              />
            </div>

            <select
              value={filterUf}
              onChange={(e) => setFilterUf(e.target.value)}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-700"
            >
              <option value="">Todas UFs</option>
              {ESTADOS_BR.map((uf) => (
                <option key={uf} value={uf}>
                  {uf}
                </option>
              ))}
            </select>

            <select
              value={filterModalidade}
              onChange={(e) => setFilterModalidade(e.target.value)}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-700"
            >
              <option value="">Todas Modalidades</option>
              {LICITACAO_MODALIDADES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-700"
            >
              <option value="">Todos Status</option>
              {LICITACAO_STATUS_ANALISE.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            {(sortedInstitutions.length > 0 || sortedPartners.length > 0) && (
              <select
                value={filterParticipante}
                onChange={(e) => setFilterParticipante(e.target.value)}
                className="h-8 max-w-[190px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-700"
              >
                <option value="">Todos Parceiros / Inst.</option>
                {sortedInstitutions.length > 0 && (
                  <optgroup label="Instituições">
                    {sortedInstitutions.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {inst.nome_fantasia}
                      </option>
                    ))}
                  </optgroup>
                )}
                {sortedPartners.length > 0 && (
                  <optgroup label="Parceiros">
                    {sortedPartners.map((partner) => (
                      <option key={partner.id} value={partner.id}>
                        {partner.nome_fantasia}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            )}
          </div>
        </div>

        {loadError && (
          <div className="border-b border-red-100 bg-red-50 px-5 py-3 text-xs font-medium text-red-700">
            {loadError}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 px-6 py-12 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#00609e]" />
            Carregando licitações...
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-2">
            <FileText className="mx-auto h-8 w-8 text-slate-300" />
            <p className="text-sm font-medium text-slate-600">
              {records.length === 0
                ? 'Nenhuma licitação cadastrada ainda.'
                : 'Nenhuma licitação encontrada para os filtros aplicados.'}
            </p>
            {records.length === 0 && (
              <p className="text-xs text-slate-500">
                Clique em <strong>Importar Edital (PDF / IA)</strong> acima para ler um PDF localmente ou importar o JSON do Gemini gratuito.
              </p>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredRecords.map((rec) => {
              const isExpanded = expandedId === rec.id;
              return (
                <div key={rec.id} className="p-4 sm:p-5 hover:bg-slate-50/60 transition-colors">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#00609e]">
                          {rec.numero_edital || 'Sem número'}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getStatusBadgeClasses(
                            rec.status_analise
                          )}`}
                        >
                          {rec.status_analise}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500">
                          {rec.modalidade}
                        </span>
                        {rec.preenchido_por_ia && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#00609e]">
                            <Sparkles className="h-3 w-3" />
                            IA
                          </span>
                        )}
                      </div>

                      <p className="text-sm font-semibold text-slate-900">
                        {rec.orgao || 'Órgão não informado'}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        {(rec.municipio || rec.estado) && (
                          <span>
                            {[rec.municipio, rec.estado].filter(Boolean).join(' / ')}
                          </span>
                        )}
                        {rec.data_sessao && (
                          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                            <CalendarClock className="h-3.5 w-3.5 text-[#00609e]" />
                            Sessão: {formatDateTimeDisplay(rec.data_sessao)}
                          </span>
                        )}
                        {rec.data_limite_credenciamento && (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                            <CalendarCheck2 className="h-3.5 w-3.5 text-emerald-600" />
                            Limite Credenc.: {formatDateTimeDisplay(rec.data_limite_credenciamento)}
                          </span>
                        )}
                        {rec.especialidades_valores && rec.especialidades_valores.length > 0 && (
                          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                            <Stethoscope className="h-3.5 w-3.5 text-[#00609e]" />
                            {rec.especialidades_valores.length}{' '}
                            {rec.especialidades_valores.length === 1
                              ? 'especialidade'
                              : 'especialidades'}
                          </span>
                        )}
                        <span className="font-mono font-semibold text-slate-800">
                          {rec.valor_estimado !== null
                            ? formatCurrencyBR(rec.valor_estimado)
                            : 'Valor não informado'}
                        </span>
                        {rec.unidade_nome && (
                          <span className="text-[11px] text-[#0F4C5C] font-medium">
                            Projeto: {rec.unidade_nome}
                          </span>
                        )}
                      </div>

                      {((rec.participantes_ids && rec.participantes_ids.length > 0) ||
                        (rec.participantes_nomes && rec.participantes_nomes.length > 0)) && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] font-medium text-slate-500">
                            Participantes:
                          </span>
                          {(rec.participantes_ids && rec.participantes_ids.length > 0
                            ? rec.participantes_ids.map((id, idx) => {
                                const entity = entityMap.get(id);
                                return {
                                  key: id,
                                  isPartner: entity?.entity_type === 'parceiro',
                                  name:
                                    entity?.nome_fantasia ||
                                    entity?.razao_social ||
                                    rec.participantes_nomes?.[idx] ||
                                    id,
                                };
                              })
                            : (rec.participantes_nomes || []).map((name, idx) => ({
                                key: `${name}_${idx}`,
                                isPartner: false,
                                name,
                              }))
                          ).map((item) => (
                            <span
                              key={item.key}
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                item.isPartner
                                  ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                                  : 'border-sky-200 bg-sky-50 text-[#00609e]'
                              }`}
                            >
                              {item.isPartner ? (
                                <Handshake className="h-3 w-3 shrink-0" />
                              ) : (
                                <Building2 className="h-3 w-3 shrink-0" />
                              )}
                              {item.name}
                            </span>
                          ))}
                        </div>
                      )}

                      {rec.documentos_links && rec.documentos_links.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] font-medium text-slate-500">
                            Documentos ({rec.documentos_links.length}):
                          </span>
                          {rec.documentos_links.map((docLink) => {
                            const safeDocUrl = toSafeHttpUrl(docLink.url);
                            if (!safeDocUrl) return null;
                            return (
                              <a
                                key={docLink.id}
                                href={safeDocUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-[#00609e] hover:border-[#00609e]/40 hover:bg-sky-50"
                                title={`${docLink.tipo}: ${docLink.titulo}`}
                              >
                                <ExternalLink className="h-3 w-3 shrink-0" />
                                <span className="text-slate-500">{docLink.tipo}:</span>
                                <span>{docLink.titulo}</span>
                              </a>
                            );
                          })}
                        </div>
                      )}

                      {(rec.origem_carregamento || rec.caminho_drive || rec.arquivo_origem) && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] text-slate-500">
                          {rec.arquivo_origem && (
                            <span className="inline-flex items-center gap-1">
                              <FileText className="h-3 w-3" />
                              {rec.arquivo_origem}
                              {rec.arquivo_tamanho_bytes
                                ? ` (${formatFileSizeBR(rec.arquivo_tamanho_bytes)})`
                                : ''}
                            </span>
                          )}
                          {rec.caminho_drive && (
                            <span className="inline-flex items-center gap-1">
                              <FolderOpen className="h-3 w-3" />
                              {rec.caminho_drive}
                            </span>
                          )}
                          {rec.data_importacao && (
                            <span>Importado em {formatDateTimeDisplay(rec.data_importacao)}</span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Ações do registro */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShareModalRecord(rec)}
                        className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                          rec.share_ativo
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50'
                        }`}
                        title="Gerar link de validação do edital para enviar ao cliente pelo WhatsApp"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        {rec.share_ativo ? 'Link WhatsApp Ativo' : 'Enviar p/ Cliente'}
                      </button>
                      {rec.resumo_pdf_nome && (
                        <>
                          <button
                            type="button"
                            disabled={pdfActionLoadingId === rec.id}
                            onClick={() => void handleOpenPdfPreview(rec)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#00609e]/30 bg-[#e6f2fb] px-2.5 text-xs font-semibold text-[#00609e] hover:bg-[#d5eaf8] disabled:opacity-50 cursor-pointer"
                            title={`Visualizar PDF de resumo (${rec.resumo_pdf_nome})`}
                          >
                            {pdfActionLoadingId === rec.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                            PDF Resumo
                          </button>
                          <button
                            type="button"
                            disabled={pdfActionLoadingId === rec.id}
                            onClick={() => void handleDownloadPdfResumo(rec)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                            title={`Baixar PDF de resumo (${rec.resumo_pdf_nome})`}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      {toSafeHttpUrl(rec.link_drive) && (
                        <a
                          href={toSafeHttpUrl(rec.link_drive)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#00609e] hover:bg-slate-50"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Drive
                        </a>
                      )}
                      {(rec.resumo ||
                        (rec.especialidades_valores && rec.especialidades_valores.length > 0)) && (
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : rec.id)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Detalhes
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleStartEdit(rec)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        title="Editar licitação"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Editar
                      </button>
                      {canDelete &&
                        (portalUser.role === 'master_admin' ||
                          rec.created_by_uid === portalUser.uid) &&
                        (confirmDeleteId === rec.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === rec.id}
                              onClick={() => void handleDelete(rec)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-red-600 px-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                            >
                              {deletingId === rec.id ? 'Excluindo...' : 'Confirmar'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === rec.id}
                              onClick={() => setConfirmDeleteId(null)}
                              className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={deletingId === rec.id}
                            onClick={() => setConfirmDeleteId(rec.id)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                            title="Excluir licitação"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ))}
                    </div>
                  </div>

                  {isExpanded &&
                    (rec.resumo ||
                      (rec.especialidades_valores && rec.especialidades_valores.length > 0)) && (
                      <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700">
                        {rec.especialidades_valores && rec.especialidades_valores.length > 0 && (
                          <div>
                            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              Especialidades e Valores Pagos
                            </p>
                            <div className="divide-y divide-slate-200/70 rounded-lg border border-slate-200 bg-white">
                              {rec.especialidades_valores.map((esp) => (
                                <div
                                  key={esp.id}
                                  className="flex items-center justify-between gap-3 px-3 py-2"
                                >
                                  <div>
                                    <span className="font-semibold text-slate-900">
                                      {esp.especialidade}
                                    </span>
                                    {esp.observacao && (
                                      <span className="ml-2 text-[11px] text-slate-500">
                                        · {esp.observacao}
                                      </span>
                                    )}
                                  </div>
                                  <span className="shrink-0 font-mono font-bold tabular-nums text-[#003b66]">
                                    {esp.valor_hora !== null
                                      ? formatCurrencyBR(esp.valor_hora)
                                      : 'A definir'}
                                    {esp.unidade_valor ? ` / ${esp.unidade_valor}` : ''}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {rec.resumo && (
                          <div className="whitespace-pre-line">
                            <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              Resumo Executivo
                            </p>
                            {rec.resumo}
                          </div>
                        )}
                        {rec.observacoes && (
                          <p className="border-t border-slate-200 pt-2 text-slate-600">
                            <strong>Observações:</strong> {rec.observacoes}
                          </p>
                        )}
                      </div>
                    )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal de Importação de Edital */}
      <ImportEditalAiModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        onApplyExtraction={handleApplyAiExtraction}
      />

      {/* Modal de Visualização em Tela do PDF de Resumo */}
      {pdfPreviewState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="licitacao-pdf-preview-title"
        >
          <div className="flex h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div className="min-w-0">
                <h3
                  id="licitacao-pdf-preview-title"
                  className="truncate font-display text-sm font-bold text-slate-900"
                >
                  {pdfPreviewState.record.resumo_pdf_nome || 'Resumo da Licitação (PDF)'}
                </h3>
                <p className="truncate text-[11px] text-slate-500">
                  {pdfPreviewState.record.numero_edital || 'Edital'} ·{' '}
                  {pdfPreviewState.record.orgao || 'Licitação'}
                  {pdfPreviewState.record.resumo_pdf_tamanho
                    ? ` · ${formatFileSizeBR(pdfPreviewState.record.resumo_pdf_tamanho)}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownloadPdfResumo(pdfPreviewState.record)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#00609e] px-3 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar PDF
                </button>
                <button
                  type="button"
                  onClick={closePdfPreview}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer"
                  aria-label="Fechar visualização do PDF"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100">
              <iframe
                src={pdfPreviewState.blobUrl}
                title={pdfPreviewState.record.resumo_pdf_nome || 'Visualização do PDF de Resumo'}
                className="h-full w-full border-0"
              />
            </div>
          </div>
        </div>
      )}
      {/* Modal de Compartilhamento para Validação do Cliente (WhatsApp) */}
      <ShareLicitacaoModal
        record={shareModalRecord}
        portalUser={portalUser}
        onClose={() => setShareModalRecord(null)}
        onUpdated={(updated) => {
          setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
          setShareModalRecord(updated);
        }}
        onNotify={onNotify}
      />
    </div>
  );
};
