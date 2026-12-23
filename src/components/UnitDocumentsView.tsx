import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  Link2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Stamp,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  connectGoogleDrive,
  getGoogleDriveAccessToken,
  getGoogleDriveConnectedEmail,
} from '../firebase';
import { recordAuditEvent } from '../services/auditLogs';
import {
  buildDriveDownloadUrl,
  buildDrivePreviewUrl,
  buildDriveViewUrl,
  deleteFileFromGoogleDrive,
  DriveAuthExpiredError,
  ensureUnitDocumentsDriveFolder,
  extractGoogleDriveFileId,
  uploadUnitDocumentToGoogleDrive,
} from '../services/googleDrive';
import { toSafeDriveUrl } from '../services/reimbursements';
import {
  createUnitDocumentId,
  deleteUnitDocument,
  linkProtocolToUnitDocument,
  listUnitDocuments,
  saveUnitDocument,
  UNIT_DOCUMENT_CATEGORY_LABELS,
  UNIT_DOCUMENT_CATEGORY_PREFIXES,
  UNIT_DOCUMENT_STATUS_LABELS,
} from '../services/unitDocuments';
import {
  DashboardDatabase,
  PortalUser,
  UnitDocumentCategory,
  UnitDocumentRecord,
  UnitDocumentStatus,
  UnitPermissionFlags,
} from '../types/dashboard';
import { formatCurrencyBR, formatDateBR, formatFileSizeBR } from '../utils/temporal';

interface UnitDocumentsViewProps {
  db: DashboardDatabase;
  portalUser: PortalUser | null;
  unitPermissions: UnitPermissionFlags;
  onToast?: (msg: string) => void;
}

interface EditorFormState {
  docId: string;
  isNew: boolean;
  categoria: UnitDocumentCategory;
  numero_documento: string;
  data_documento: string;
  assunto: string;
  destinatario: string;
  responsavel: string;
  valor_referencia_str: string;
  status: UnitDocumentStatus;
  observacoes: string;
  drive_folder_id: string | null;
  drive_folder_url: string | null;
  arquivo_drive_id: string | null;
  arquivo_nome: string | null;
  arquivo_mime: string | null;
  arquivo_tamanho: number | null;
  arquivo_web_view_link: string | null;
  arquivo_compartilhado_link: boolean;
  manual_doc_link: string;
  protocolo_numero: string;
  protocolo_data: string;
  protocolo_orgao_local: string;
  protocolo_recebido_por: string;
  protocolo_drive_id: string | null;
  protocolo_arquivo_nome: string | null;
  protocolo_arquivo_mime: string | null;
  protocolo_arquivo_tamanho: number | null;
  protocolo_web_view_link: string | null;
  manual_proto_link: string;
}

interface QuickProtocolState {
  record: UnitDocumentRecord;
  protocolo_numero: string;
  protocolo_data: string;
  protocolo_orgao_local: string;
  protocolo_recebido_por: string;
  protocolo_drive_id: string | null;
  protocolo_arquivo_nome: string | null;
  protocolo_arquivo_mime: string | null;
  protocolo_arquivo_tamanho: number | null;
  protocolo_web_view_link: string | null;
  manual_proto_link: string;
  share_by_link: boolean;
}

interface PreviewModalState {
  record: UnitDocumentRecord;
  tab: 'documento' | 'protocolo';
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseBRLInput(raw: string): number | null {
  const cleaned = raw.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return null;
  let num = 0;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    num =
      cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? Number(cleaned.replace(/\./g, '').replace(',', '.'))
        : Number(cleaned.replace(/,/g, ''));
  } else if (cleaned.includes(',')) {
    num = Number(cleaned.replace(',', '.'));
  } else {
    num = Number(cleaned);
  }
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : null;
}

function suggestNextDocumentNumber(
  records: UnitDocumentRecord[],
  categoria: UnitDocumentCategory
): string {
  const year = new Date().getFullYear();
  const prefix = UNIT_DOCUMENT_CATEGORY_PREFIXES[categoria];
  const sameCat = records.filter(
    (r) => r.categoria === categoria && (r.data_documento || '').startsWith(String(year))
  );
  const nextSeq = sameCat.length + 1;
  return `${prefix} ${String(nextSeq).padStart(3, '0')}/${year}`;
}

function getCategoryAccent(cat: UnitDocumentCategory): string {
  switch (cat) {
    case 'oficio':
      return 'border-sky-200 bg-sky-50 text-[#00609e]';
    case 'proposta':
      return 'border-indigo-200 bg-indigo-50 text-indigo-800';
    case 'orcamento':
      return 'border-teal-200 bg-teal-50 text-teal-800';
    case 'protocolo_avulso':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'parecer_nota':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700';
  }
}

function getStatusAccent(status: UnitDocumentStatus): { dot: string; text: string } {
  switch (status) {
    case 'protocolado':
      return { dot: 'bg-emerald-600', text: 'text-emerald-800' };
    case 'respondido':
      return { dot: 'bg-[#00609e]', text: 'text-[#00609e]' };
    case 'emitido':
      return { dot: 'bg-amber-500', text: 'text-amber-800' };
    case 'arquivado':
      return { dot: 'bg-slate-400', text: 'text-slate-600' };
    default:
      return { dot: 'bg-slate-500', text: 'text-slate-700' };
  }
}

export const UnitDocumentsView: React.FC<UnitDocumentsViewProps> = ({
  db,
  portalUser,
  unitPermissions,
  onToast,
}) => {
  const unitId = db.id || 'upa-24h-jetel-mendes';
  const unitNome = db.unidade.nome;
  const gestoraNome = db.unidade.gestora;
  const institutionId = db.unidade.institution_id;

  const isMaster = portalUser?.role === 'master_admin';
  const canEdit = Boolean(
    isMaster ||
      unitPermissions.can_create_edit_goals ||
      unitPermissions.can_upload ||
      unitPermissions.can_manage_contracts
  );
  const canDownload = Boolean(isMaster || unitPermissions.can_download);
  const canDelete = Boolean(isMaster || unitPermissions.can_delete);

  const [records, setRecords] = useState<UnitDocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'todos' | UnitDocumentCategory>('todos');
  const [statusFilter, setStatusFilter] = useState<'todos' | UnitDocumentStatus>('todos');

  // Google Drive session state
  const [driveConnected, setDriveConnected] = useState<boolean>(() =>
    Boolean(getGoogleDriveAccessToken())
  );
  const [driveEmail, setDriveEmail] = useState<string | null>(() =>
    getGoogleDriveConnectedEmail()
  );
  const [connectingDrive, setConnectingDrive] = useState(false);

  // Modals & forms
  const [editor, setEditor] = useState<EditorFormState | null>(null);
  const [savingEditor, setSavingEditor] = useState(false);
  const [uploadingMainDoc, setUploadingMainDoc] = useState(false);
  const [uploadingProtoDoc, setUploadingProtoDoc] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [quickProto, setQuickProto] = useState<QuickProtocolState | null>(null);
  const [savingQuickProto, setSavingQuickProto] = useState(false);
  const [uploadingQuickProto, setUploadingQuickProto] = useState(false);
  const [quickProtoError, setQuickProtoError] = useState<string | null>(null);

  const [previewModal, setPreviewModal] = useState<PreviewModalState | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<UnitDocumentRecord | null>(null);
  const [alsoDeleteDriveFiles, setAlsoDeleteDriveFiles] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const mainFileInputRef = useRef<HTMLInputElement | null>(null);
  const protoFileInputRef = useRef<HTMLInputElement | null>(null);
  const quickProtoFileInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback(
    (msg: string) => {
      if (onToast) onToast(msg);
    },
    [onToast]
  );

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await listUnitDocuments(unitId);
      setRecords(list);
    } catch (err) {
      console.error('Erro ao carregar ofícios e protocolos:', err);
      setLoadError(
        'Não foi possível carregar os ofícios e protocolos desta unidade. Verifique sua conexão e tente atualizar.'
      );
    } finally {
      setLoading(false);
    }
  }, [unitId]);

  useEffect(() => {
    void fetchDocuments();
  }, [fetchDocuments]);

  const sharedDriveFolderUrl = useMemo(() => {
    for (const r of records) {
      const safe = toSafeDriveUrl(r.drive_folder_url);
      if (safe) return safe;
    }
    return null;
  }, [records]);

  const sharedDriveFolderId = useMemo(() => {
    for (const r of records) {
      if (r.drive_folder_id) return r.drive_folder_id;
    }
    return null;
  }, [records]);

  const kpis = useMemo(() => {
    const total = records.length;
    const protocolados = records.filter(
      (r) =>
        Boolean(r.protocolo_numero || r.protocolo_data || r.protocolo_drive_id) ||
        r.status === 'protocolado' ||
        r.status === 'respondido'
    ).length;
    const aguardando = records.filter(
      (r) =>
        r.status === 'emitido' &&
        !r.protocolo_numero &&
        !r.protocolo_data &&
        !r.protocolo_drive_id
    ).length;
    const comDrive = records.filter(
      (r) => Boolean(r.arquivo_drive_id || r.protocolo_drive_id)
    ).length;
    const oficiosCount = records.filter((r) => r.categoria === 'oficio').length;
    const propostasOrcCount = records.filter(
      (r) => r.categoria === 'proposta' || r.categoria === 'orcamento'
    ).length;
    return {
      total,
      protocolados,
      aguardando,
      comDrive,
      oficiosCount,
      propostasOrcCount,
    };
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return records.filter((r) => {
      if (categoryFilter !== 'todos' && r.categoria !== categoryFilter) return false;
      if (statusFilter !== 'todos' && r.status !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        r.numero_documento,
        r.assunto,
        r.destinatario,
        r.responsavel,
        r.protocolo_numero || '',
        r.protocolo_orgao_local || '',
        r.observacoes || '',
        UNIT_DOCUMENT_CATEGORY_LABELS[r.categoria],
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [records, searchTerm, categoryFilter, statusFilter]);

  const handleConnectDrive = async (): Promise<boolean> => {
    setConnectingDrive(true);
    try {
      const res = await connectGoogleDrive();
      setDriveConnected(true);
      setDriveEmail(res.email);
      notify(`Google Drive conectado (${res.email || 'conta autorizada'}).`);
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar ao Google Drive. Permita pop-ups e tente novamente.';
      setFormError(msg);
      setQuickProtoError(msg);
      return false;
    } finally {
      setConnectingDrive(false);
    }
  };

  const openNewEditor = (initialCat: UnitDocumentCategory = 'oficio') => {
    setFormError(null);
    setEditor({
      docId: createUnitDocumentId(),
      isNew: true,
      categoria: initialCat,
      numero_documento: suggestNextDocumentNumber(records, initialCat),
      data_documento: todayIso(),
      assunto: '',
      destinatario: db.unidade.municipio ? `Prefeitura / Secretaria de Saúde — ${db.unidade.municipio}` : '',
      responsavel: portalUser?.nome || '',
      valor_referencia_str: '',
      status: 'emitido',
      observacoes: '',
      drive_folder_id: sharedDriveFolderId,
      drive_folder_url: sharedDriveFolderUrl,
      arquivo_drive_id: null,
      arquivo_nome: null,
      arquivo_mime: null,
      arquivo_tamanho: null,
      arquivo_web_view_link: null,
      arquivo_compartilhado_link: true,
      manual_doc_link: '',
      protocolo_numero: '',
      protocolo_data: '',
      protocolo_orgao_local: '',
      protocolo_recebido_por: '',
      protocolo_drive_id: null,
      protocolo_arquivo_nome: null,
      protocolo_arquivo_mime: null,
      protocolo_arquivo_tamanho: null,
      protocolo_web_view_link: null,
      manual_proto_link: '',
    });
  };

  const openEditEditor = (rec: UnitDocumentRecord) => {
    setFormError(null);
    setEditor({
      docId: rec.id,
      isNew: false,
      categoria: rec.categoria,
      numero_documento: rec.numero_documento,
      data_documento: rec.data_documento || todayIso(),
      assunto: rec.assunto,
      destinatario: rec.destinatario,
      responsavel: rec.responsavel,
      valor_referencia_str:
        rec.valor_referencia !== null && rec.valor_referencia !== undefined
          ? rec.valor_referencia.toLocaleString('pt-BR', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })
          : '',
      status: rec.status,
      observacoes: rec.observacoes || '',
      drive_folder_id: rec.drive_folder_id || sharedDriveFolderId,
      drive_folder_url: rec.drive_folder_url || sharedDriveFolderUrl,
      arquivo_drive_id: rec.arquivo_drive_id || null,
      arquivo_nome: rec.arquivo_nome || null,
      arquivo_mime: rec.arquivo_mime || null,
      arquivo_tamanho: rec.arquivo_tamanho ?? null,
      arquivo_web_view_link: rec.arquivo_web_view_link || null,
      arquivo_compartilhado_link: rec.arquivo_compartilhado_link !== false,
      manual_doc_link: '',
      protocolo_numero: rec.protocolo_numero || '',
      protocolo_data: rec.protocolo_data || '',
      protocolo_orgao_local: rec.protocolo_orgao_local || '',
      protocolo_recebido_por: rec.protocolo_recebido_por || '',
      protocolo_drive_id: rec.protocolo_drive_id || null,
      protocolo_arquivo_nome: rec.protocolo_arquivo_nome || null,
      protocolo_arquivo_mime: rec.protocolo_arquivo_mime || null,
      protocolo_arquivo_tamanho: rec.protocolo_arquivo_tamanho ?? null,
      protocolo_web_view_link: rec.protocolo_web_view_link || null,
      manual_proto_link: '',
    });
  };

  const handleUploadInEditor = async (file: File, target: 'main' | 'protocolo') => {
    if (!editor || !portalUser) return;
    setFormError(null);

    if (!getGoogleDriveAccessToken()) {
      const ok = await handleConnectDrive();
      if (!ok) return;
    }

    if (target === 'main') setUploadingMainDoc(true);
    else setUploadingProtoDoc(true);

    try {
      const folder = await ensureUnitDocumentsDriveFolder({
        gestoraName: gestoraNome,
        unitName: unitNome,
        existingFolderId: editor.drive_folder_id || sharedDriveFolderId,
      });

      const datePrefix =
        target === 'protocolo'
          ? editor.protocolo_data || todayIso()
          : editor.data_documento || todayIso();
      const docTag = editor.numero_documento.trim() || UNIT_DOCUMENT_CATEGORY_PREFIXES[editor.categoria];
      const prefix =
        target === 'protocolo'
          ? `${datePrefix} - PROTOCOLO ${docTag}`
          : `${datePrefix} - ${docTag}`;

      const uploaded = await uploadUnitDocumentToGoogleDrive({
        file,
        folderId: folder.folderId,
        prefix,
        shareByLink: editor.arquivo_compartilhado_link,
      });

      setEditor((prev) => {
        if (!prev) return prev;
        if (target === 'main') {
          return {
            ...prev,
            drive_folder_id: folder.folderId,
            drive_folder_url: folder.folderUrl,
            arquivo_drive_id: uploaded.drive_file_id,
            arquivo_nome: uploaded.file_name,
            arquivo_mime: uploaded.mime_type,
            arquivo_tamanho: uploaded.file_size,
            arquivo_web_view_link: uploaded.web_view_link,
            arquivo_compartilhado_link: uploaded.shared_by_link,
          };
        }
        return {
          ...prev,
          drive_folder_id: folder.folderId,
          drive_folder_url: folder.folderUrl,
          protocolo_drive_id: uploaded.drive_file_id,
          protocolo_arquivo_nome: uploaded.file_name,
          protocolo_arquivo_mime: uploaded.mime_type,
          protocolo_arquivo_tamanho: uploaded.file_size,
          protocolo_web_view_link: uploaded.web_view_link,
          protocolo_data: prev.protocolo_data || todayIso(),
          status:
            prev.status === 'rascunho' || prev.status === 'emitido'
              ? 'protocolado'
              : prev.status,
        };
      });

      await recordAuditEvent({
        actor: portalUser,
        event_type: 'FILE_UPLOAD',
        target_project_or_unit: unitNome,
        target_entity: target === 'protocolo' ? 'unit_document_protocol_drive' : 'unit_document_drive',
        target_id: editor.docId,
        institution_id: institutionId,
        action_summary: `Upload no Google Drive (${target === 'protocolo' ? 'Comprovante de Protocolo' : 'Documento Principal'}): "${uploaded.file_name}".`,
      });

      notify(
        uploaded.shared_by_link
          ? 'Arquivo enviado ao Google Drive com visualização rápida e download liberados!'
          : 'Arquivo enviado ao Google Drive (acesso restrito à conta Google emissora).'
      );
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setDriveConnected(false);
        setDriveEmail(null);
      }
      setFormError(err instanceof Error ? err.message : 'Falha ao enviar arquivo para o Google Drive.');
    } finally {
      if (target === 'main') setUploadingMainDoc(false);
      else setUploadingProtoDoc(false);
    }
  };

  const handleApplyManualDriveLink = (target: 'main' | 'protocolo') => {
    if (!editor) return;
    setFormError(null);
    const raw = target === 'main' ? editor.manual_doc_link.trim() : editor.manual_proto_link.trim();
    if (!raw) return;

    const safeUrl = toSafeDriveUrl(raw);
    const extractedId = extractGoogleDriveFileId(raw);
    if (!safeUrl || !extractedId) {
      setFormError(
        'Informe um link válido de arquivo do Google Drive (ex.: https://drive.google.com/file/d/.../view).'
      );
      return;
    }

    setEditor((prev) => {
      if (!prev) return prev;
      if (target === 'main') {
        return {
          ...prev,
          arquivo_drive_id: extractedId,
          arquivo_nome: prev.arquivo_nome || `${prev.numero_documento || 'Documento'} (Google Drive)`,
          arquivo_web_view_link: buildDriveViewUrl(extractedId) || safeUrl,
          manual_doc_link: '',
        };
      }
      return {
        ...prev,
        protocolo_drive_id: extractedId,
        protocolo_arquivo_nome:
          prev.protocolo_arquivo_nome ||
          `Protocolo ${prev.protocolo_numero || prev.numero_documento || ''} (Google Drive)`.trim(),
        protocolo_web_view_link: buildDriveViewUrl(extractedId) || safeUrl,
        protocolo_data: prev.protocolo_data || todayIso(),
        manual_proto_link: '',
      };
    });
    notify('Link do Google Drive vinculado com sucesso.');
  };

  const handleSaveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor || !portalUser) return;
    setFormError(null);

    if (!editor.numero_documento.trim()) {
      setFormError('Informe o número ou identificação do documento (ex.: OF 001/2026).');
      return;
    }
    if (!editor.data_documento) {
      setFormError('Informe a data do documento.');
      return;
    }
    if (!editor.assunto.trim()) {
      setFormError('Informe o assunto / resumo do documento.');
      return;
    }

    setSavingEditor(true);
    try {
      const saved = await saveUnitDocument({
        docId: editor.docId,
        isNew: editor.isNew,
        unitId,
        unitNome,
        institutionId,
        categoria: editor.categoria,
        numero_documento: editor.numero_documento,
        data_documento: editor.data_documento,
        assunto: editor.assunto,
        destinatario: editor.destinatario,
        responsavel: editor.responsavel || portalUser.nome,
        valor_referencia: parseBRLInput(editor.valor_referencia_str),
        status: editor.status,
        observacoes: editor.observacoes,
        drive_folder_id: editor.drive_folder_id,
        drive_folder_url: editor.drive_folder_url,
        arquivo_drive_id: editor.arquivo_drive_id,
        arquivo_nome: editor.arquivo_nome,
        arquivo_mime: editor.arquivo_mime,
        arquivo_tamanho: editor.arquivo_tamanho,
        arquivo_web_view_link: editor.arquivo_web_view_link,
        arquivo_compartilhado_link: editor.arquivo_compartilhado_link,
        protocolo_numero: editor.protocolo_numero || null,
        protocolo_data: editor.protocolo_data || null,
        protocolo_orgao_local: editor.protocolo_orgao_local || null,
        protocolo_recebido_por: editor.protocolo_recebido_por || null,
        protocolo_drive_id: editor.protocolo_drive_id,
        protocolo_arquivo_nome: editor.protocolo_arquivo_nome,
        protocolo_arquivo_mime: editor.protocolo_arquivo_mime,
        protocolo_arquivo_tamanho: editor.protocolo_arquivo_tamanho,
        protocolo_web_view_link: editor.protocolo_web_view_link,
        actor: portalUser,
      });

      setRecords((prev) => {
        const filtered = prev.filter((r) => r.id !== saved.id);
        return [saved, ...filtered].sort((a, b) =>
          (b.data_documento || '').localeCompare(a.data_documento || '')
        );
      });
      setEditor(null);
      notify(
        editor.isNew
          ? `${UNIT_DOCUMENT_CATEGORY_LABELS[saved.categoria]} ${saved.numero_documento} salvo na nuvem.`
          : `${UNIT_DOCUMENT_CATEGORY_LABELS[saved.categoria]} ${saved.numero_documento} atualizado.`
      );
    } catch (err) {
      console.error('Erro ao salvar documento:', err);
      setFormError(
        'Não foi possível salvar na nuvem. Verifique se a unidade já está sincronizada e se você possui permissão de edição.'
      );
    } finally {
      setSavingEditor(false);
    }
  };

  const openQuickProtocolModal = (rec: UnitDocumentRecord) => {
    setQuickProtoError(null);
    setQuickProto({
      record: rec,
      protocolo_numero: rec.protocolo_numero || '',
      protocolo_data: rec.protocolo_data || todayIso(),
      protocolo_orgao_local: rec.protocolo_orgao_local || rec.destinatario || '',
      protocolo_recebido_por: rec.protocolo_recebido_por || '',
      protocolo_drive_id: rec.protocolo_drive_id || null,
      protocolo_arquivo_nome: rec.protocolo_arquivo_nome || null,
      protocolo_arquivo_mime: rec.protocolo_arquivo_mime || null,
      protocolo_arquivo_tamanho: rec.protocolo_arquivo_tamanho ?? null,
      protocolo_web_view_link: rec.protocolo_web_view_link || null,
      manual_proto_link: '',
      share_by_link: true,
    });
  };

  const handleUploadQuickProtocol = async (file: File) => {
    if (!quickProto || !portalUser) return;
    setQuickProtoError(null);

    if (!getGoogleDriveAccessToken()) {
      const ok = await handleConnectDrive();
      if (!ok) return;
    }

    setUploadingQuickProto(true);
    try {
      const folder = await ensureUnitDocumentsDriveFolder({
        gestoraName: gestoraNome,
        unitName: unitNome,
        existingFolderId: quickProto.record.drive_folder_id || sharedDriveFolderId,
      });

      const uploaded = await uploadUnitDocumentToGoogleDrive({
        file,
        folderId: folder.folderId,
        prefix: `${quickProto.protocolo_data || todayIso()} - PROTOCOLO ${quickProto.record.numero_documento}`,
        shareByLink: quickProto.share_by_link,
      });

      setQuickProto((prev) =>
        prev
          ? {
              ...prev,
              record: {
                ...prev.record,
                drive_folder_id: folder.folderId,
                drive_folder_url: folder.folderUrl,
              },
              protocolo_drive_id: uploaded.drive_file_id,
              protocolo_arquivo_nome: uploaded.file_name,
              protocolo_arquivo_mime: uploaded.mime_type,
              protocolo_arquivo_tamanho: uploaded.file_size,
              protocolo_web_view_link: uploaded.web_view_link,
            }
          : prev
      );
      notify('Comprovante de protocolo enviado ao Google Drive!');
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setDriveConnected(false);
        setDriveEmail(null);
      }
      setQuickProtoError(
        err instanceof Error ? err.message : 'Falha ao enviar comprovante para o Google Drive.'
      );
    } finally {
      setUploadingQuickProto(false);
    }
  };

  const handleApplyQuickManualProtoLink = () => {
    if (!quickProto) return;
    setQuickProtoError(null);
    const raw = quickProto.manual_proto_link.trim();
    if (!raw) return;
    const safeUrl = toSafeDriveUrl(raw);
    const extractedId = extractGoogleDriveFileId(raw);
    if (!safeUrl || !extractedId) {
      setQuickProtoError(
        'Cole um link válido de arquivo do Google Drive (https://drive.google.com/file/d/.../view).'
      );
      return;
    }
    setQuickProto((prev) =>
      prev
        ? {
            ...prev,
            protocolo_drive_id: extractedId,
            protocolo_arquivo_nome:
              prev.protocolo_arquivo_nome ||
              `Comprovante Protocolo ${prev.protocolo_numero || prev.record.numero_documento}`,
            protocolo_web_view_link: buildDriveViewUrl(extractedId) || safeUrl,
            manual_proto_link: '',
          }
        : prev
    );
  };

  const handleSaveQuickProtocol = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickProto || !portalUser) return;
    setQuickProtoError(null);

    if (!quickProto.protocolo_numero.trim() && !quickProto.protocolo_drive_id) {
      setQuickProtoError('Informe o número do protocolo ou anexe o comprovante no Google Drive.');
      return;
    }
    if (!quickProto.protocolo_data) {
      setQuickProtoError('Informe a data do protocolo.');
      return;
    }

    setSavingQuickProto(true);
    try {
      const updated = await linkProtocolToUnitDocument({
        record: quickProto.record,
        unitNome,
        institutionId,
        protocolo_numero: quickProto.protocolo_numero.trim() || 'Protocolado (comprovante anexo)',
        protocolo_data: quickProto.protocolo_data,
        protocolo_orgao_local: quickProto.protocolo_orgao_local,
        protocolo_recebido_por: quickProto.protocolo_recebido_por,
        drive_folder_id: quickProto.record.drive_folder_id || sharedDriveFolderId,
        drive_folder_url: quickProto.record.drive_folder_url || sharedDriveFolderUrl,
        protocolo_drive_id: quickProto.protocolo_drive_id,
        protocolo_arquivo_nome: quickProto.protocolo_arquivo_nome,
        protocolo_arquivo_mime: quickProto.protocolo_arquivo_mime,
        protocolo_arquivo_tamanho: quickProto.protocolo_arquivo_tamanho,
        protocolo_web_view_link: quickProto.protocolo_web_view_link,
        actor: portalUser,
      });

      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setQuickProto(null);
      notify(`Protocolo vinculado ao documento ${updated.numero_documento}.`);
    } catch (err) {
      console.error('Erro ao vincular protocolo:', err);
      setQuickProtoError('Não foi possível salvar o protocolo na nuvem.');
    } finally {
      setSavingQuickProto(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !portalUser) return;
    setDeleting(true);
    try {
      if (alsoDeleteDriveFiles) {
        if (!getGoogleDriveAccessToken()) {
          const ok = await handleConnectDrive();
          if (!ok) {
            setDeleting(false);
            return;
          }
        }
        if (deleteTarget.arquivo_drive_id) {
          await deleteFileFromGoogleDrive(deleteTarget.arquivo_drive_id).catch(() => {});
        }
        if (deleteTarget.protocolo_drive_id) {
          await deleteFileFromGoogleDrive(deleteTarget.protocolo_drive_id).catch(() => {});
        }
      }

      await deleteUnitDocument({
        record: deleteTarget,
        unitNome,
        institutionId,
        actor: portalUser,
      });
      setRecords((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      notify(`Documento ${deleteTarget.numero_documento} excluído.`);
      setDeleteTarget(null);
      setAlsoDeleteDriveFiles(false);
    } catch (err) {
      console.error('Erro ao excluir documento:', err);
      notify('Não foi possível excluir este documento.');
    } finally {
      setDeleting(false);
    }
  };

  const handleDownloadAudit = (
    rec: UnitDocumentRecord,
    kind: 'documento' | 'protocolo'
  ) => {
    if (!portalUser) return;
    void recordAuditEvent({
      actor: portalUser,
      event_type: 'FILE_DOWNLOAD',
      target_project_or_unit: unitNome,
      target_entity: kind === 'protocolo' ? 'unit_document_protocol' : 'unit_document',
      target_id: rec.id,
      institution_id: institutionId,
      action_summary: `Download de ${kind === 'protocolo' ? 'comprovante de protocolo' : UNIT_DOCUMENT_CATEGORY_LABELS[rec.categoria]} (${rec.numero_documento}) via Google Drive.`,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 sm:text-2xl [text-wrap:balance]">
            Ofícios, Propostas, Orçamentos e Protocolos
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Repositório documental da unidade com arquivos arquivados no Google Drive, visualização rápida, download direto e protocolo vinculado com data.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {sharedDriveFolderUrl && (
            <a
              href={sharedDriveFolderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-[#00609e] hover:bg-sky-100"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Pasta da Unidade no Drive
              <ExternalLink className="h-3 w-3" />
            </a>
          )}

          <button
            type="button"
            onClick={() => void fetchDocuments()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            title="Atualizar lista"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>

          {canEdit && (
            <button
              type="button"
              onClick={() => openNewEditor('oficio')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white shadow-xs hover:bg-[#004f82] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Novo Ofício / Documento
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Documentos Registrados</span>
            <FileText className="h-4 w-4 text-[#00609e]" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.total}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {kpis.oficiosCount} ofício(s) · {kpis.propostasOrcCount} proposta(s)/orçamento(s)
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Com Protocolo Vinculado</span>
            <Stamp className="h-4 w-4 text-emerald-700" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-800 tabular-nums">
            {kpis.protocolados}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Com data de protocolo ou comprovante anexado
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Aguardando Protocolo</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-amber-700 tabular-nums">
            {kpis.aguardando}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Emitidos pendentes de registro de entrega
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Arquivados no Google Drive</span>
            <HardDrive className="h-4 w-4 text-[#00609e]" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.comDrive}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Base leve · visualização rápida e download direto
          </p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nº ofício, assunto, protocolo, destinatário..."
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#00609e] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'todos' | UnitDocumentStatus)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-[#00609e] focus:outline-none"
              aria-label="Filtrar por status"
            >
              <option value="todos">Todos os status</option>
              {(Object.keys(UNIT_DOCUMENT_STATUS_LABELS) as UnitDocumentStatus[]).map((st) => (
                <option key={st} value={st}>
                  {UNIT_DOCUMENT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>

            {canEdit && (
              <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2">
                <button
                  type="button"
                  onClick={() => openNewEditor('proposta')}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Proposta
                </button>
                <button
                  type="button"
                  onClick={() => openNewEditor('orcamento')}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Orçamento
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Category Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
          {(
            [
              { id: 'todos', label: 'Todos' },
              { id: 'oficio', label: 'Ofícios' },
              { id: 'proposta', label: 'Propostas' },
              { id: 'orcamento', label: 'Orçamentos' },
              { id: 'protocolo_avulso', label: 'Protocolos Avulsos' },
              { id: 'parecer_nota', label: 'Pareceres / Notas' },
              { id: 'outro', label: 'Outros' },
            ] as const
          ).map((tab) => {
            const active = categoryFilter === tab.id;
            const count =
              tab.id === 'todos'
                ? records.length
                : records.filter((r) => r.categoria === tab.id).length;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#00609e] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[11px] ${
                    active ? 'text-sky-100' : 'text-slate-500'
                  }`}
                >
                  ({count})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Error State */}
      {loadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {loadError}
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="flex min-h-[220px] items-center justify-center rounded-xl border border-slate-200 bg-white text-sm text-slate-500">
          <RefreshCw className="mr-2 h-4 w-4 animate-spin text-[#00609e]" />
          Carregando ofícios e protocolos da unidade...
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <FileText className="mx-auto h-10 w-10 text-slate-300" />
          <h3 className="mt-3 font-display text-base font-semibold text-slate-900">
            {records.length === 0
              ? 'Nenhum ofício, proposta ou protocolo cadastrado nesta unidade'
              : 'Nenhum documento encontrado para os filtros aplicados'}
          </h3>
          <p className="mx-auto mt-1 max-w-lg text-sm text-slate-500">
            Cadastre ofícios, propostas, orçamentos e protocolos arquivando os arquivos pesados no Google Drive para visualização rápida e download por todos os usuários autorizados da unidade.
          </p>
          {canEdit && records.length === 0 && (
            <button
              type="button"
              onClick={() => openNewEditor('oficio')}
              className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004f82] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Cadastrar Primeiro Ofício / Documento
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredRecords.map((rec) => {
            const st = getStatusAccent(rec.status);
            const hasMainFile = Boolean(rec.arquivo_drive_id);
            const hasProto = Boolean(
              rec.protocolo_numero || rec.protocolo_data || rec.protocolo_drive_id
            );
            const hasProtoFile = Boolean(rec.protocolo_drive_id);
            const mainDownloadUrl = buildDriveDownloadUrl(rec.arquivo_drive_id);
            const protoDownloadUrl = buildDriveDownloadUrl(rec.protocolo_drive_id);

            return (
              <div
                key={rec.id}
                className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 transition-colors hover:border-sky-200"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  {/* Left: Main Document Info */}
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getCategoryAccent(
                          rec.categoria
                        )}`}
                      >
                        {UNIT_DOCUMENT_CATEGORY_LABELS[rec.categoria]}
                      </span>
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {rec.numero_documento}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700 tabular-nums">
                        <Calendar className="h-3 w-3 text-[#00609e]" />
                        Data: {formatDateBR(rec.data_documento)}
                      </span>
                      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${st.text}`}>
                        <span className={`h-2 w-2 rounded-full ${st.dot}`} />
                        {UNIT_DOCUMENT_STATUS_LABELS[rec.status]}
                      </span>
                      {rec.valor_referencia !== null &&
                        rec.valor_referencia !== undefined &&
                        rec.valor_referencia > 0 && (
                          <span className="font-mono text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-md px-2 py-0.5 tabular-nums">
                            {formatCurrencyBR(rec.valor_referencia)}
                          </span>
                        )}
                    </div>

                    <h3 className="text-base font-semibold text-slate-900 leading-snug">
                      {rec.assunto}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      {rec.destinatario && (
                        <span>
                          <strong className="text-slate-700">Destinatário:</strong> {rec.destinatario}
                        </span>
                      )}
                      {rec.responsavel && (
                        <span>
                          <strong className="text-slate-700">Responsável:</strong> {rec.responsavel}
                        </span>
                      )}
                      {rec.arquivo_nome && (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <HardDrive className="h-3 w-3 text-[#00609e]" />
                          {rec.arquivo_nome}
                          {rec.arquivo_tamanho ? ` (${formatFileSizeBR(rec.arquivo_tamanho)})` : ''}
                        </span>
                      )}
                    </div>

                    {rec.observacoes && (
                      <p className="text-xs text-slate-500 line-clamp-2">{rec.observacoes}</p>
                    )}
                  </div>

                  {/* Right: Main Document Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {hasMainFile ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setPreviewModal({ record: rec, tab: 'documento' })}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#00609e] px-3 text-xs font-semibold text-white hover:bg-[#004f82] cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Visualizar
                        </button>
                        {canDownload && mainDownloadUrl && (
                          <a
                            href={mainDownloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => handleDownloadAudit(rec, 'documento')}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-[#00609e] hover:bg-sky-100"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Baixar
                          </a>
                        )}
                      </>
                    ) : (
                      <span className="text-xs italic text-slate-400">Sem anexo no Drive</span>
                    )}

                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditEditor(rec)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        title="Editar documento"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Editar
                      </button>
                    )}

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => {
                          setAlsoDeleteDriveFiles(false);
                          setDeleteTarget(rec);
                        }}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                        title="Excluir documento"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Linked Protocol Bar */}
                <div
                  className={`mt-3.5 flex flex-col gap-2.5 rounded-lg border px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between ${
                    hasProto
                      ? 'border-emerald-200 bg-emerald-50/60'
                      : 'border-slate-200 bg-slate-50/70'
                  }`}
                >
                  {hasProto ? (
                    <>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                          <FileCheck2 className="h-4 w-4 text-emerald-700 shrink-0" />
                          Protocolo Vinculado:
                          <span className="font-mono font-bold">
                            {rec.protocolo_numero || 'Registrado'}
                          </span>
                        </span>
                        {rec.protocolo_data && (
                          <span className="inline-flex items-center gap-1 rounded bg-white/90 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 border border-emerald-200 tabular-nums">
                            <Calendar className="h-3 w-3" />
                            Data Protocolo: {formatDateBR(rec.protocolo_data)}
                          </span>
                        )}
                        {rec.protocolo_orgao_local && (
                          <span className="text-emerald-800/90">
                            Local: <strong>{rec.protocolo_orgao_local}</strong>
                          </span>
                        )}
                        {rec.protocolo_recebido_por && (
                          <span className="text-emerald-800/80">
                            Recebido por: {rec.protocolo_recebido_por}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {hasProtoFile && (
                          <>
                            <button
                              type="button"
                              onClick={() => setPreviewModal({ record: rec, tab: 'protocolo' })}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                            >
                              <Eye className="h-3 w-3" />
                              Ver Protocolo
                            </button>
                            {canDownload && protoDownloadUrl && (
                              <a
                                href={protoDownloadUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => handleDownloadAudit(rec, 'protocolo')}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-300 bg-emerald-700 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                              >
                                <Download className="h-3 w-3" />
                                Baixar Protocolo
                              </a>
                            )}
                          </>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openQuickProtocolModal(rec)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-white/80 px-2 text-[11px] font-medium text-emerald-800 hover:bg-white cursor-pointer"
                          >
                            Atualizar Protocolo
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <Stamp className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>Nenhum protocolo vinculado ainda a este documento.</span>
                      </div>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openQuickProtocolModal(rec)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-[#00609e]/30 bg-white px-2.5 text-xs font-semibold text-[#00609e] hover:bg-sky-50 cursor-pointer shrink-0"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Registrar Protocolo
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* QUICK PREVIEW MODAL */}
      {previewModal && (() => {
        const rec = previewModal.record;
        const hasMain = Boolean(rec.arquivo_drive_id);
        const hasProto = Boolean(rec.protocolo_drive_id);
        const activeTab =
          previewModal.tab === 'protocolo' && hasProto
            ? 'protocolo'
            : hasMain
            ? 'documento'
            : 'protocolo';
        const activeDriveId =
          activeTab === 'protocolo' ? rec.protocolo_drive_id : rec.arquivo_drive_id;
        const previewUrl = buildDrivePreviewUrl(activeDriveId);
        const downloadUrl = buildDriveDownloadUrl(activeDriveId);
        const viewUrl =
          toSafeDriveUrl(
            activeTab === 'protocolo'
              ? rec.protocolo_web_view_link
              : rec.arquivo_web_view_link
          ) || buildDriveViewUrl(activeDriveId);

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-label="Visualização rápida do documento"
          >
            <div className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              {/* Top Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${getCategoryAccent(
                        rec.categoria
                      )}`}
                    >
                      {UNIT_DOCUMENT_CATEGORY_LABELS[rec.categoria]}
                    </span>
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {rec.numero_documento}
                    </span>
                    <span className="font-mono text-xs text-slate-600 tabular-nums">
                      Data: {formatDateBR(rec.data_documento)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-sm font-medium text-slate-800">
                    {rec.assunto}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {canDownload && downloadUrl && (
                    <a
                      href={downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => handleDownloadAudit(rec, activeTab)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#00609e] px-3 text-xs font-semibold text-white hover:bg-[#004f82]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Baixar Arquivo
                    </a>
                  )}
                  {viewUrl && (
                    <a
                      href={viewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Abrir no Drive
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewModal(null)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 cursor-pointer"
                    aria-label="Fechar visualização"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Switcher between Main Doc and Linked Protocol */}
              {(hasMain || hasProto) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 sm:px-5">
                  <div className="flex items-center gap-2">
                    {hasMain && (
                      <button
                        type="button"
                        onClick={() => setPreviewModal({ record: rec, tab: 'documento' })}
                        className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold cursor-pointer ${
                          activeTab === 'documento'
                            ? 'bg-[#00609e] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Documento Principal ({formatDateBR(rec.data_documento)})
                      </button>
                    )}
                    {hasProto && (
                      <button
                        type="button"
                        onClick={() => setPreviewModal({ record: rec, tab: 'protocolo' })}
                        className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold cursor-pointer ${
                          activeTab === 'protocolo'
                            ? 'bg-emerald-700 text-white'
                            : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        <Stamp className="h-3.5 w-3.5" />
                        Protocolo {rec.protocolo_numero || ''}
                        {rec.protocolo_data ? ` (${formatDateBR(rec.protocolo_data)})` : ''}
                      </button>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 truncate max-w-xs">
                    {activeTab === 'protocolo' ? rec.protocolo_arquivo_nome : rec.arquivo_nome}
                  </span>
                </div>
              )}

              {/* Embedded Drive Preview */}
              <div className="relative flex-1 bg-slate-100">
                {previewUrl ? (
                  <iframe
                    key={previewUrl}
                    src={previewUrl}
                    title={`Pré-visualização — ${rec.numero_documento}`}
                    className="h-full w-full border-0"
                    allow="autoplay"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-6 text-sm text-slate-500">
                    Nenhum arquivo do Google Drive vinculado para visualização.
                  </div>
                )}
              </div>

              {/* Footer tip */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-500 sm:px-5">
                <span>
                  Pré-visualização hospedada diretamente no Google Drive sem ocupar espaço na base do portal.
                </span>
                <span>
                  Se o Drive solicitar acesso, clique em &ldquo;Abrir no Drive&rdquo; ou peça liberação de leitura por link.
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* FULL CREATE / EDIT MODAL */}
      {editor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={editor.isNew ? 'Novo Documento / Ofício' : 'Editar Documento / Ofício'}
        >
          <div className="my-auto flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {editor.isNew
                    ? 'Novo Ofício, Proposta, Orçamento ou Protocolo'
                    : `Editar ${editor.numero_documento}`}
                </h3>
                <p className="text-xs text-slate-500">
                  {unitNome} · {gestoraNome}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditor(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveEditor(e)}
              className="flex-1 overflow-y-auto p-5 space-y-5"
            >
              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
                  {formError}
                </div>
              )}

              {/* Section 1: Metadata */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  1. Identificação do Documento
                </h4>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tipo / Categoria *
                    </label>
                    <select
                      value={editor.categoria}
                      onChange={(e) => {
                        const nextCat = e.target.value as UnitDocumentCategory;
                        setEditor((prev) =>
                          prev
                            ? {
                                ...prev,
                                categoria: nextCat,
                                numero_documento: prev.isNew
                                  ? suggestNextDocumentNumber(records, nextCat)
                                  : prev.numero_documento,
                              }
                            : prev
                        );
                      }}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-800 focus:border-[#00609e] focus:outline-none"
                    >
                      {(Object.keys(UNIT_DOCUMENT_CATEGORY_LABELS) as UnitDocumentCategory[]).map(
                        (cat) => (
                          <option key={cat} value={cat}>
                            {UNIT_DOCUMENT_CATEGORY_LABELS[cat]}
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nº do Documento *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={60}
                      value={editor.numero_documento}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, numero_documento: e.target.value } : prev
                        )
                      }
                      placeholder="Ex.: OF 014/2026"
                      className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm font-mono text-slate-900 focus:border-[#00609e] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Data do Documento *
                    </label>
                    <input
                      type="date"
                      required
                      value={editor.data_documento}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, data_documento: e.target.value } : prev
                        )
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#00609e] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Assunto / Objeto *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={260}
                    value={editor.assunto}
                    onChange={(e) =>
                      setEditor((prev) => (prev ? { ...prev, assunto: e.target.value } : prev))
                    }
                    placeholder="Ex.: Solicitação de aditivo de custeio ou envio de proposta técnica..."
                    className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#00609e] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Órgão / Destinatário
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={editor.destinatario}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, destinatario: e.target.value } : prev
                        )
                      }
                      placeholder="Ex.: Secretaria Municipal de Saúde"
                      className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#00609e] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Status
                    </label>
                    <select
                      value={editor.status}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, status: e.target.value as UnitDocumentStatus } : prev
                        )
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-800 focus:border-[#00609e] focus:outline-none"
                    >
                      {(Object.keys(UNIT_DOCUMENT_STATUS_LABELS) as UnitDocumentStatus[]).map(
                        (st) => (
                          <option key={st} value={st}>
                            {UNIT_DOCUMENT_STATUS_LABELS[st]}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Responsável pela Emissão
                    </label>
                    <input
                      type="text"
                      maxLength={160}
                      value={editor.responsavel}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, responsavel: e.target.value } : prev
                        )
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-[#00609e] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Valor de Referência R$ (opcional — útil p/ Proposta/Orçamento)
                    </label>
                    <input
                      type="text"
                      value={editor.valor_referencia_str}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, valor_referencia_str: e.target.value } : prev
                        )
                      }
                      placeholder="Ex.: 45.000,00"
                      className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm font-mono text-slate-900 focus:border-[#00609e] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Observações (opcional)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={editor.observacoes}
                    onChange={(e) =>
                      setEditor((prev) => (prev ? { ...prev, observacoes: e.target.value } : prev))
                    }
                    placeholder="Detalhes relevantes, prazos de resposta, histórico..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00609e] focus:outline-none"
                  />
                </div>
              </div>

              {/* Section 2: Google Drive Main File */}
              <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#00609e]">
                      <HardDrive className="h-3.5 w-3.5" />
                      2. Arquivo do Documento no Google Drive (até 50 MB)
                    </h4>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Pasta: <span className="font-mono">Hêmera Gestão - Ofícios e Protocolos / {gestoraNome} / {unitNome}</span>
                    </p>
                  </div>

                  {!driveConnected ? (
                    <button
                      type="button"
                      disabled={connectingDrive}
                      onClick={() => void handleConnectDrive()}
                      className="inline-flex h-8 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                    >
                      <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                      </svg>
                      {connectingDrive ? 'Conectando...' : 'Conectar Google Drive'}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Drive conectado{driveEmail ? ` (${driveEmail})` : ''}
                    </span>
                  )}
                </div>

                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editor.arquivo_compartilhado_link}
                    onChange={(e) =>
                      setEditor((prev) =>
                        prev ? { ...prev, arquivo_compartilhado_link: e.target.checked } : prev
                      )
                    }
                    className="mt-0.5 rounded border-slate-300 text-[#00609e] focus:ring-[#00609e]"
                  />
                  <span>
                    <strong>Liberar visualização rápida e download por link</strong> (somente leitura no Google Drive) para que qualquer usuário autorizado desta unidade possa visualizar e baixar o arquivo.
                  </span>
                </label>

                {editor.arquivo_drive_id ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-white px-3 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileSpreadsheet className="h-4 w-4 text-[#00609e] shrink-0" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          {editor.arquivo_nome || 'Arquivo vinculado no Google Drive'}
                        </p>
                        {editor.arquivo_tamanho ? (
                          <p className="text-[11px] text-slate-500">
                            {formatFileSizeBR(editor.arquivo_tamanho)}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {toSafeDriveUrl(editor.arquivo_web_view_link) && (
                        <a
                          href={toSafeDriveUrl(editor.arquivo_web_view_link)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-semibold text-[#00609e] hover:underline"
                        >
                          Abrir
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setEditor((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  arquivo_drive_id: null,
                                  arquivo_nome: null,
                                  arquivo_mime: null,
                                  arquivo_tamanho: null,
                                  arquivo_web_view_link: null,
                                }
                              : prev
                          )
                        }
                        className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
                      >
                        Desvincular
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <input
                        ref={mainFileInputRef}
                        type="file"
                        accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.zip"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void handleUploadInEditor(f, 'main');
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadingMainDoc}
                        onClick={() => mainFileInputRef.current?.click()}
                        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#00609e] px-3 text-xs font-semibold text-white hover:bg-[#004f82] cursor-pointer disabled:opacity-60"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {uploadingMainDoc
                          ? 'Enviando ao Google Drive...'
                          : 'Enviar Arquivo para o Drive'}
                      </button>
                    </div>

                    <div className="flex gap-1.5">
                      <input
                        type="url"
                        value={editor.manual_doc_link}
                        onChange={(e) =>
                          setEditor((prev) =>
                            prev ? { ...prev, manual_doc_link: e.target.value } : prev
                          )
                        }
                        placeholder="Ou colar link do Google Drive..."
                        className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-[#00609e] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleApplyManualDriveLink('main')}
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        title="Vincular link existente"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        Vincular
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Section 3: Linked Protocol */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                <div>
                  <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-800">
                    <Stamp className="h-3.5 w-3.5" />
                    3. Protocolo Vinculado (opcional — pode ser registrado agora ou depois)
                  </h4>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Vincule o número, a data do protocolo e o comprovante escaneado diretamente a este documento.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nº do Protocolo
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={editor.protocolo_numero}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, protocolo_numero: e.target.value } : prev
                        )
                      }
                      placeholder="Ex.: PROT-2026/004819 ou SEI 12345"
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Data do Protocolo
                    </label>
                    <input
                      type="date"
                      value={editor.protocolo_data}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, protocolo_data: e.target.value } : prev
                        )
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Local / Canal do Protocolo
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={editor.protocolo_orgao_local}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, protocolo_orgao_local: e.target.value } : prev
                        )
                      }
                      placeholder="Ex.: Protocolo Geral Prefeitura / E-mail Oficial"
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Recebido por (opcional)
                    </label>
                    <input
                      type="text"
                      maxLength={160}
                      value={editor.protocolo_recebido_por}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, protocolo_recebido_por: e.target.value } : prev
                        )
                      }
                      placeholder="Nome ou matrícula de quem protocolou"
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>

                {editor.protocolo_drive_id ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCheck2 className="h-4 w-4 text-emerald-700 shrink-0" />
                      <span className="truncate font-semibold text-slate-900">
                        {editor.protocolo_arquivo_nome || 'Comprovante de protocolo no Drive'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setEditor((prev) =>
                          prev
                            ? {
                                ...prev,
                                protocolo_drive_id: null,
                                protocolo_arquivo_nome: null,
                                protocolo_arquivo_mime: null,
                                protocolo_arquivo_tamanho: null,
                                protocolo_web_view_link: null,
                              }
                            : prev
                        )
                      }
                      className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
                    >
                      Desvincular
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <input
                        ref={protoFileInputRef}
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void handleUploadInEditor(f, 'protocolo');
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadingProtoDoc}
                        onClick={() => protoFileInputRef.current?.click()}
                        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {uploadingProtoDoc
                          ? 'Enviando comprovante...'
                          : 'Anexar Comprovante no Drive'}
                      </button>
                    </div>

                    <div className="flex gap-1.5">
                      <input
                        type="url"
                        value={editor.manual_proto_link}
                        onChange={(e) =>
                          setEditor((prev) =>
                            prev ? { ...prev, manual_proto_link: e.target.value } : prev
                          )
                        }
                        placeholder="Ou colar link do protocolo no Drive..."
                        className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleApplyManualDriveLink('protocolo')}
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        Vincular
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Footer Buttons */}
              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setEditor(null)}
                  className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingEditor || uploadingMainDoc || uploadingProtoDoc}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004f82] cursor-pointer disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingEditor ? 'Salvando...' : 'Salvar Documento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QUICK PROTOCOL LINK MODAL */}
      {quickProto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Registrar protocolo vinculado"
        >
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-emerald-50/70 px-5 py-3.5">
              <div>
                <h3 className="font-display text-base font-bold text-emerald-950">
                  Vincular Protocolo — {quickProto.record.numero_documento}
                </h3>
                <p className="text-xs text-emerald-800 truncate max-w-md">
                  {quickProto.record.assunto}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickProto(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveQuickProtocol(e)} className="p-5 space-y-4">
              {quickProtoError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                  {quickProtoError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nº do Protocolo *
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={quickProto.protocolo_numero}
                    onChange={(e) =>
                      setQuickProto((prev) =>
                        prev ? { ...prev, protocolo_numero: e.target.value } : prev
                      )
                    }
                    placeholder="Ex.: PROT-2026/004819"
                    className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm font-mono text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Data do Protocolo *
                  </label>
                  <input
                    type="date"
                    required
                    value={quickProto.protocolo_data}
                    onChange={(e) =>
                      setQuickProto((prev) =>
                        prev ? { ...prev, protocolo_data: e.target.value } : prev
                      )
                    }
                    className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Órgão / Local
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={quickProto.protocolo_orgao_local}
                    onChange={(e) =>
                      setQuickProto((prev) =>
                        prev ? { ...prev, protocolo_orgao_local: e.target.value } : prev
                      )
                    }
                    placeholder="Ex.: Protocolo Geral / SEI / E-mail"
                    className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Recebido por
                  </label>
                  <input
                    type="text"
                    maxLength={160}
                    value={quickProto.protocolo_recebido_por}
                    onChange={(e) =>
                      setQuickProto((prev) =>
                        prev ? { ...prev, protocolo_recebido_por: e.target.value } : prev
                      )
                    }
                    placeholder="Opcional"
                    className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Comprovante no Google Drive */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Comprovante do Protocolo no Google Drive
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={quickProto.share_by_link}
                      onChange={(e) =>
                        setQuickProto((prev) =>
                          prev ? { ...prev, share_by_link: e.target.checked } : prev
                        )
                      }
                      className="rounded border-slate-300 text-emerald-700"
                    />
                    Liberar leitura/download por link
                  </label>
                </div>

                {quickProto.protocolo_drive_id ? (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-200 bg-white px-3 py-2 text-xs">
                    <span className="truncate font-semibold text-emerald-900">
                      {quickProto.protocolo_arquivo_nome || 'Comprovante anexado no Drive'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setQuickProto((prev) =>
                          prev
                            ? {
                                ...prev,
                                protocolo_drive_id: null,
                                protocolo_arquivo_nome: null,
                                protocolo_arquivo_mime: null,
                                protocolo_arquivo_tamanho: null,
                                protocolo_web_view_link: null,
                              }
                            : prev
                        )
                      }
                      className="text-xs text-red-600 hover:underline cursor-pointer shrink-0"
                    >
                      Remover
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input
                      ref={quickProtoFileInputRef}
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void handleUploadQuickProtocol(f);
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingQuickProto}
                      onClick={() => quickProtoFileInputRef.current?.click()}
                      className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingQuickProto
                        ? 'Enviando ao Google Drive...'
                        : 'Enviar Comprovante para o Google Drive'}
                    </button>
                    <div className="flex gap-1.5">
                      <input
                        type="url"
                        value={quickProto.manual_proto_link}
                        onChange={(e) =>
                          setQuickProto((prev) =>
                            prev ? { ...prev, manual_proto_link: e.target.value } : prev
                          )
                        }
                        placeholder="Ou colar link do Google Drive..."
                        className="h-8 flex-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs focus:border-emerald-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleApplyQuickManualProtoLink}
                        className="inline-flex h-8 items-center rounded-md border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Vincular
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickProto(null)}
                  className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingQuickProto || uploadingQuickProto}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-4 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {savingQuickProto ? 'Salvando...' : 'Confirmar Protocolo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EXPLICIT DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar exclusão de documento"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Confirmar exclusão do documento
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                Deseja excluir permanentemente o registro{' '}
                <strong className="text-slate-900">
                  {UNIT_DOCUMENT_CATEGORY_LABELS[deleteTarget.categoria]} {deleteTarget.numero_documento}
                </strong>{' '}
                ({deleteTarget.assunto}) desta unidade?
              </p>
            </div>

            {(deleteTarget.arquivo_drive_id || deleteTarget.protocolo_drive_id) && (
              <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoDeleteDriveFiles}
                  onChange={(e) => setAlsoDeleteDriveFiles(e.target.checked)}
                  className="mt-0.5 rounded border-amber-300 text-red-600"
                />
                <span>
                  Excluir também os arquivos anexados permanentemente da minha conta do{' '}
                  <strong>Google Drive</strong> (esta ação não pode ser desfeita).
                </span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleting ? 'Excluindo...' : 'Excluir Definitivamente'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
