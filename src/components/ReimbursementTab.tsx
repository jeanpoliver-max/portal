import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Plus,
  Receipt,
  RefreshCw,
  Save,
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
  deleteReceiptFromGoogleDrive,
  DriveAuthExpiredError,
  ensureReimbursementDriveFolder,
  uploadReceiptToGoogleDrive,
} from '../services/googleDrive';
import {
  createDraftReimbursementId,
  deleteReimbursementRequest,
  formatReimbursementNumber,
  REIMBURSEMENT_DOC_TYPES,
  REIMBURSEMENT_ITEM_PRESETS,
  REIMBURSEMENT_STATUS_LABELS,
  saveReimbursementRequest,
  toSafeDriveUrl,
} from '../services/reimbursements';
import {
  DashboardDatabase,
  PortalUser,
  ReimbursementDriveReceipt,
  ReimbursementItem,
  ReimbursementRequest,
  ReimbursementStatus,
} from '../types/dashboard';
import { formatShortDateReimbursement, generateReimbursementPdf } from '../utils/reimbursementPdf';
import { formatCurrencyBR, formatFileSizeBR, generateId } from '../utils/temporal';
import { formatCompetenciaLabel, getCurrentCompetencia } from '../services/activityReports';

interface ReimbursementTabProps {
  db: DashboardDatabase;
  institutionId: string;
  unitId: string;
  portalUser: PortalUser | null;
  canEdit: boolean;
  canUpload: boolean;
  canDownload: boolean;
  canDelete: boolean;
  requests: ReimbursementRequest[];
  onRequestsChange: React.Dispatch<React.SetStateAction<ReimbursementRequest[]>>;
  onNotify: (msg: string) => void;
}

interface EditorState {
  requestId: string;
  isNew: boolean;
  destinatario_instituicao: string;
  numero_sequencial: number;
  competencia: string;
  data_emissao: string;
  solicitante: string;
  cargo: string;
  telefone: string;
  banco: string;
  agencia: string;
  conta_corrente: string;
  cpf_cnpj: string;
  finalidade: string;
  itens: ReimbursementItem[];
  desconto_raw: string;
  drive_folder_id: string | null;
  drive_folder_url: string | null;
  drive_receipts: ReimbursementDriveReceipt[];
  observacoes: string;
  status: ReimbursementStatus;
}

function parseBRL(raw: string): number {
  const cleaned = String(raw || '').replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;
  if (cleaned.includes(',')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
  }
  return Number(cleaned) || 0;
}

function getReimbursementStatusBadge(status: ReimbursementStatus): string {
  switch (status) {
    case 'pago':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'aprovado':
      return 'border-sky-200 bg-sky-50 text-[#00609e]';
    case 'enviado':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700';
  }
}

export const ReimbursementTab: React.FC<ReimbursementTabProps> = ({
  db,
  institutionId,
  unitId,
  portalUser,
  canEdit,
  canUpload,
  canDownload,
  canDelete,
  requests,
  onRequestsChange,
  onNotify,
}) => {
  const [statusFilter, setStatusFilter] = useState<'todos' | ReimbursementStatus>('todos');
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteRequestId, setConfirmDeleteRequestId] = useState<string | null>(null);

  // Google Drive session state (in-memory only)
  const [driveConnected, setDriveConnected] = useState<boolean>(() =>
    Boolean(getGoogleDriveAccessToken())
  );
  const [driveEmail, setDriveEmail] = useState<string | null>(() =>
    getGoogleDriveConnectedEmail()
  );
  const [connectingDrive, setConnectingDrive] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);

  // Drive upload draft
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploadDocTipo, setUploadDocTipo] = useState<string>('CF');
  const [uploadItemDesc, setUploadItemDesc] = useState<string>('');
  const [uploadingDrive, setUploadingDrive] = useState(false);

  // Mandatory explicit confirmation modal before deleting a file from Google Drive
  const [confirmDriveDelete, setConfirmDriveDelete] =
    useState<ReimbursementDriveReceipt | null>(null);
  const [deletingDriveFile, setDeletingDriveFile] = useState(false);

  const nextSeqNumber = useMemo(() => {
    if (requests.length === 0) return 1;
    return Math.max(...requests.map((r) => r.numero_sequencial || 0)) + 1;
  }, [requests]);

  const startNewRequest = () => {
    const latestMine = requests.find(
      (r) => r.created_by_uid === portalUser?.uid
    ) || requests[0];
    const todayIso = new Date().toISOString().slice(0, 10);
    setDriveError(null);
    setPendingFiles([]);
    setEditor({
      requestId: createDraftReimbursementId(),
      isNew: true,
      destinatario_instituicao: db.unidade.gestora || 'Instituição Gestora',
      numero_sequencial: nextSeqNumber,
      competencia: getCurrentCompetencia(),
      data_emissao: todayIso,
      solicitante: latestMine?.solicitante || portalUser?.nome || '',
      cargo: latestMine?.cargo || '',
      telefone: latestMine?.telefone || '',
      banco: latestMine?.banco || '',
      agencia: latestMine?.agencia || '',
      conta_corrente: latestMine?.conta_corrente || '',
      cpf_cnpj: latestMine?.cpf_cnpj || '',
      finalidade: db.unidade.municipio ? `Visitas / Reuniões em ${db.unidade.municipio}` : '',
      itens: [
        {
          id: generateId('ritem'),
          qtde: 1,
          doc: 'CF',
          descricao: 'COMBUSTIVEL',
          valor_unit: null,
          valor_total: 0,
        },
      ],
      desconto_raw: '',
      drive_folder_id: null,
      drive_folder_url: null,
      drive_receipts: [],
      observacoes: '',
      status: 'rascunho',
    });
  };

  const openEditRequest = (req: ReimbursementRequest) => {
    setDriveError(null);
    setPendingFiles([]);
    setEditor({
      requestId: req.id,
      isNew: false,
      destinatario_instituicao: req.destinatario_instituicao || db.unidade.gestora,
      numero_sequencial: req.numero_sequencial || 1,
      competencia: req.competencia || getCurrentCompetencia(),
      data_emissao: req.data_emissao || new Date().toISOString().slice(0, 10),
      solicitante: req.solicitante,
      cargo: req.cargo,
      telefone: req.telefone,
      banco: req.banco,
      agencia: req.agencia,
      conta_corrente: req.conta_corrente,
      cpf_cnpj: req.cpf_cnpj,
      finalidade: req.finalidade,
      itens:
        req.itens.length > 0
          ? req.itens.map((i) => ({ ...i }))
          : [
              {
                id: generateId('ritem'),
                qtde: 1,
                doc: 'CF',
                descricao: '',
                valor_unit: null,
                valor_total: 0,
              },
            ],
      desconto_raw: req.desconto > 0 ? req.desconto.toFixed(2).replace('.', ',') : '',
      drive_folder_id: req.drive_folder_id || null,
      drive_folder_url: req.drive_folder_url || null,
      drive_receipts: [...(req.drive_receipts || [])],
      observacoes: req.observacoes || '',
      status: req.status,
    });
  };

  const editorTotals = useMemo(() => {
    if (!editor) return { subtotal: 0, desconto: 0, total: 0 };
    const subtotal = editor.itens.reduce((acc, item) => acc + (Number(item.valor_total) || 0), 0);
    const desconto = Math.min(subtotal, Math.max(0, parseBRL(editor.desconto_raw)));
    return {
      subtotal: Math.round(subtotal * 100) / 100,
      desconto: Math.round(desconto * 100) / 100,
      total: Math.round(Math.max(0, subtotal - desconto) * 100) / 100,
    };
  }, [editor]);

  const buildSnapshot = (ed: EditorState): ReimbursementRequest => {
    const subtotal = ed.itens.reduce((acc, i) => acc + (Number(i.valor_total) || 0), 0);
    const desconto = Math.min(subtotal, Math.max(0, parseBRL(ed.desconto_raw)));
    const total = Math.max(0, subtotal - desconto);
    const nowIso = new Date().toISOString();
    return {
      id: ed.requestId,
      institution_id: institutionId,
      unit_id: unitId,
      unit_nome: db.unidade.nome,
      destinatario_instituicao: ed.destinatario_instituicao.trim() || db.unidade.gestora,
      numero_sequencial: ed.numero_sequencial,
      numero_formatado: formatReimbursementNumber(ed.numero_sequencial),
      competencia: ed.competencia,
      data_emissao: ed.data_emissao,
      solicitante: ed.solicitante.trim() || portalUser?.nome || 'Solicitante',
      cargo: ed.cargo.trim(),
      telefone: ed.telefone.trim(),
      banco: ed.banco.trim(),
      agencia: ed.agencia.trim(),
      conta_corrente: ed.conta_corrente.trim(),
      cpf_cnpj: ed.cpf_cnpj.trim(),
      finalidade: ed.finalidade.trim(),
      itens: ed.itens,
      subtotal: Math.round(subtotal * 100) / 100,
      desconto: Math.round(desconto * 100) / 100,
      valor_total_despesas: Math.round(total * 100) / 100,
      drive_folder_id: ed.drive_folder_id,
      drive_folder_url: ed.drive_folder_url,
      drive_receipts: ed.drive_receipts,
      observacoes: ed.observacoes.trim(),
      status: ed.status,
      created_by_uid: portalUser?.uid || '',
      created_by_nome: portalUser?.nome || '',
      created_at: nowIso,
      updated_at: nowIso,
    };
  };

  const handleConnectDrive = async () => {
    setConnectingDrive(true);
    setDriveError(null);
    try {
      const res = await connectGoogleDrive();
      setDriveConnected(true);
      setDriveEmail(res.email);
      onNotify(
        `Google Drive conectado${res.email ? ` (${res.email})` : ''}. Pronto para arquivar comprovantes.`
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Conexão com o Google Drive cancelada ou bloqueada pelo navegador.';
      setDriveError(msg);
      onNotify(msg);
    } finally {
      setConnectingDrive(false);
    }
  };

  const persistEditorToFirestore = async (
    ed: EditorState,
    targetStatus?: ReimbursementStatus
  ): Promise<ReimbursementRequest | null> => {
    if (!portalUser || !canEdit) return null;
    if (!ed.solicitante.trim()) {
      onNotify('Informe o nome do solicitante antes de salvar.');
      return null;
    }
    const finalStatus = targetStatus ?? ed.status;
    const saved = await saveReimbursementRequest({
      requestId: ed.requestId,
      isNew: ed.isNew,
      institutionId,
      unitId,
      unitNome: db.unidade.nome,
      destinatarioInstituicao: ed.destinatario_instituicao.trim() || db.unidade.gestora,
      numeroSequencial: ed.numero_sequencial,
      competencia: ed.competencia,
      dataEmissao: ed.data_emissao,
      solicitante: ed.solicitante.trim(),
      cargo: ed.cargo.trim(),
      telefone: ed.telefone.trim(),
      banco: ed.banco.trim(),
      agencia: ed.agencia.trim(),
      contaCorrente: ed.conta_corrente.trim(),
      cpfCnpj: ed.cpf_cnpj.trim(),
      finalidade: ed.finalidade.trim(),
      itens: ed.itens,
      desconto: parseBRL(ed.desconto_raw),
      driveFolderId: ed.drive_folder_id,
      driveFolderUrl: ed.drive_folder_url,
      driveReceipts: ed.drive_receipts,
      observacoes: ed.observacoes.trim(),
      status: finalStatus,
      actor: portalUser,
    });

    onRequestsChange((prev) => {
      const exists = prev.some((r) => r.id === saved.id);
      const next = exists ? prev.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...prev];
      return [...next].sort((a, b) => b.numero_sequencial - a.numero_sequencial);
    });
    return saved;
  };

  const handleSaveRequest = async (targetStatus: ReimbursementStatus) => {
    if (!editor || !portalUser || !canEdit) return;
    setSaving(true);
    try {
      const saved = await persistEditorToFirestore(editor, targetStatus);
      if (!saved) return;
      setEditor((prev) =>
        prev
          ? {
              ...prev,
              isNew: false,
              status: saved.status,
              drive_folder_id: saved.drive_folder_id || null,
              drive_folder_url: saved.drive_folder_url || null,
              drive_receipts: saved.drive_receipts,
            }
          : null
      );
      onNotify(
        `Solicitação de Reembolso Nº ${saved.numero_formatado} salva (${REIMBURSEMENT_STATUS_LABELS[saved.status]}).`
      );
    } catch (err) {
      console.error('Erro ao salvar solicitação de reembolso:', err);
      onNotify(
        err instanceof Error ? err.message : 'Não foi possível salvar a solicitação de reembolso.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleUploadReceiptsToDrive = async () => {
    if (!editor || !portalUser || !canUpload || pendingFiles.length === 0) return;
    if (!getGoogleDriveAccessToken()) {
      setDriveConnected(false);
      setDriveError('Conecte sua conta Google Drive antes de enviar comprovantes.');
      return;
    }

    setUploadingDrive(true);
    setDriveError(null);
    try {
      const folder = await ensureReimbursementDriveFolder({
        institutionName: editor.destinatario_instituicao.trim() || db.unidade.gestora,
        unitName: db.unidade.nome,
        numeroFormatado: formatReimbursementNumber(editor.numero_sequencial),
        competencia: editor.competencia,
        existingFolderId: editor.drive_folder_id,
      });

      const uploadedList: ReimbursementDriveReceipt[] = [];
      for (const file of pendingFiles) {
        const up = await uploadReceiptToGoogleDrive({
          file,
          folderId: folder.folderId,
          docTipo: uploadDocTipo,
          descricaoItem: uploadItemDesc,
        });
        uploadedList.push({
          id: generateId('drv'),
          drive_file_id: up.drive_file_id,
          file_name: up.file_name,
          mime_type: up.mime_type,
          file_size: up.file_size,
          web_view_link: up.web_view_link,
          doc_tipo: uploadDocTipo,
          descricao_item: uploadItemDesc.trim(),
          valor: null,
          uploaded_at: new Date().toISOString(),
          uploaded_by_nome: portalUser.nome || portalUser.email,
        });
      }

      const updatedEditor: EditorState = {
        ...editor,
        drive_folder_id: folder.folderId,
        drive_folder_url: folder.folderUrl,
        drive_receipts: [...editor.drive_receipts, ...uploadedList],
      };
      setEditor(updatedEditor);

      // Se já estiver salva no Firestore, atualiza o vínculo imediatamente
      if (!updatedEditor.isNew && canEdit) {
        await persistEditorToFirestore(updatedEditor);
      }

      setPendingFiles([]);
      setUploadItemDesc('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      onNotify(
        `${uploadedList.length} comprovante(s) arquivado(s) no Google Drive com sucesso.`
      );
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setDriveConnected(false);
        setDriveEmail(null);
      }
      const msg =
        err instanceof Error ? err.message : 'Falha ao enviar comprovante para o Google Drive.';
      setDriveError(msg);
      onNotify(msg);
    } finally {
      setUploadingDrive(false);
    }
  };

  const handleConfirmDeleteDriveReceipt = async (deleteFromDriveToo: boolean) => {
    if (!editor || !confirmDriveDelete || !portalUser) return;
    setDeletingDriveFile(true);
    setDriveError(null);
    try {
      if (deleteFromDriveToo) {
        await deleteReceiptFromGoogleDrive(confirmDriveDelete.drive_file_id);
      }
      const nextReceipts = editor.drive_receipts.filter((r) => r.id !== confirmDriveDelete.id);
      const updatedEditor: EditorState = {
        ...editor,
        drive_receipts: nextReceipts,
      };
      setEditor(updatedEditor);
      if (!updatedEditor.isNew && canEdit) {
        await persistEditorToFirestore(updatedEditor);
      }
      setConfirmDriveDelete(null);
      onNotify(
        deleteFromDriveToo
          ? `Comprovante "${confirmDriveDelete.file_name}" excluído do Google Drive e removido da solicitação.`
          : `Comprovante "${confirmDriveDelete.file_name}" desvinculado da solicitação (mantido no Google Drive).`
      );
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setDriveConnected(false);
        setDriveEmail(null);
      }
      const msg =
        err instanceof Error ? err.message : 'Falha ao remover comprovante no Google Drive.';
      setDriveError(msg);
      onNotify(msg);
    } finally {
      setDeletingDriveFile(false);
    }
  };

  const handleExportPdf = async (req: ReimbursementRequest) => {
    if (!canDownload) {
      onNotify('Seu perfil não possui permissão de download nesta unidade.');
      return;
    }
    try {
      generateReimbursementPdf(req);
      if (portalUser) {
        await recordAuditEvent({
          actor: portalUser,
          event_type: 'FILE_DOWNLOAD',
          target_project_or_unit: req.unit_nome,
          target_entity: 'reimbursement_pdf',
          target_id: req.id,
          institution_id: req.institution_id,
          action_summary: `Exportação PDF da Solicitação de Reembolso Nº ${req.numero_formatado} (${req.destinatario_instituicao}).`,
        });
      }
      onNotify(`PDF da Solicitação de Reembolso Nº ${req.numero_formatado} gerado.`);
    } catch {
      onNotify('Não foi possível gerar o PDF da solicitação.');
    }
  };

  const handleDeleteRequest = async (req: ReimbursementRequest) => {
    if (!portalUser || !canDelete) return;
    try {
      await deleteReimbursementRequest({ request: req, actor: portalUser });
      onRequestsChange((prev) => prev.filter((r) => r.id !== req.id));
      setConfirmDeleteRequestId(null);
      onNotify(`Solicitação Nº ${req.numero_formatado} excluída do portal (arquivos no Drive permanecem intactos).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível excluir a solicitação.');
    }
  };

  const filteredRequests = useMemo(
    () =>
      requests.filter((r) => (statusFilter === 'todos' ? true : r.status === statusFilter)),
    [requests, statusFilter]
  );

  const summaryStats = useMemo(() => {
    const totalValor = requests.reduce((acc, r) => acc + r.valor_total_despesas, 0);
    const totalPendente = requests
      .filter((r) => r.status === 'rascunho' || r.status === 'enviado' || r.status === 'aprovado')
      .reduce((acc, r) => acc + r.valor_total_despesas, 0);
    const totalComprovantes = requests.reduce((acc, r) => acc + (r.drive_receipts?.length || 0), 0);
    return {
      count: requests.length,
      totalValor,
      totalPendente,
      totalComprovantes,
    };
  }, [requests]);

  // --- MODO EDITOR (FORMULÁRIO NO MODELO DA PLANILHA + GOOGLE DRIVE) ---
  if (editor) {
    const numFmt = formatReimbursementNumber(editor.numero_sequencial);

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setEditor(null)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar
            </button>
            <div>
              <h3 className="font-display text-lg font-bold text-slate-900">
                {editor.isNew
                  ? `Nova Solicitação de Reembolso · Nº ${numFmt}`
                  : `Solicitação de Reembolso · Nº ${numFmt}`}
              </h3>
              <p className="text-xs text-slate-500">
                Destinatário: <strong className="text-slate-700">{editor.destinatario_instituicao}</strong> · Unidade: {db.unidade.nome}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canDownload && (
              <button
                type="button"
                onClick={() => void handleExportPdf(buildSnapshot(editor))}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#00609e]/30 bg-sky-50 px-3 text-xs font-semibold text-[#00609e] hover:bg-sky-100 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar PDF (Modelo Planilha)
              </button>
            )}
          </div>
        </div>

        {/* FOLHA NO FORMATO DA PLANILHA */}
        <div className="rounded-xl border border-slate-300 bg-white p-4 sm:p-6 shadow-xs space-y-4">
          {/* Cabeçalho em 3 blocos */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-4 rounded-xl border-2 border-slate-800 bg-slate-50/40 px-3.5 py-2.5 flex flex-col justify-center">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Instituição Destinatária (Gestora)
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={editor.destinatario_instituicao}
                onChange={(e) =>
                  setEditor((prev) =>
                    prev ? { ...prev, destinatario_instituicao: e.target.value } : null
                  )
                }
                placeholder="Ex.: Instituto Santa Clara"
                className="mt-0.5 w-full bg-transparent text-sm font-bold text-slate-900 focus:outline-none disabled:opacity-80"
              />
            </div>

            <div className="md:col-span-6 rounded-xl border-2 border-slate-800 px-4 py-2.5 flex flex-col items-center justify-center text-center">
              <span className="font-display text-base font-bold tracking-wide text-slate-900">
                SOLICITAÇÃO DE REEMBOLSO
              </span>
              <span className="text-[11px] text-slate-500">{db.unidade.nome}</span>
            </div>

            <div className="md:col-span-2 border-2 border-slate-800 px-3 py-2 flex flex-col items-center justify-center">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Número
              </span>
              <div className="mt-0.5 flex items-center gap-1 font-mono text-sm font-bold text-slate-900">
                <span>Nº</span>
                <input
                  type="number"
                  min={1}
                  max={99999}
                  disabled={!canEdit}
                  value={editor.numero_sequencial}
                  onChange={(e) =>
                    setEditor((prev) =>
                      prev
                        ? {
                            ...prev,
                            numero_sequencial: Math.max(1, Number(e.target.value) || 1),
                          }
                        : null
                    )
                  }
                  className="w-16 rounded border border-slate-300 px-1.5 py-0.5 text-center font-mono text-sm font-bold text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Bloco de Identificação e Dados Bancários */}
          <div className="overflow-hidden rounded-lg border-2 border-slate-800">
            <div className="grid grid-cols-1 divide-y divide-slate-300 md:grid-cols-12 md:divide-x md:divide-y-0 border-b border-slate-300">
              <div className="md:col-span-8 flex items-center gap-2 px-3 py-2">
                <label className="w-24 shrink-0 text-xs font-medium text-slate-600">
                  Solicitante
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={editor.solicitante}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, solicitante: e.target.value } : null))
                  }
                  placeholder="Nome completo do solicitante"
                  className="h-8 w-full rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
              <div className="md:col-span-4 flex items-center gap-2 px-3 py-2">
                <label className="w-24 shrink-0 text-xs font-medium text-slate-600">
                  Data emissão
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={editor.data_emissao}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, data_emissao: e.target.value } : null))
                  }
                  className="h-8 w-full rounded border border-slate-200 px-2 text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 divide-y divide-slate-300 md:grid-cols-12 md:divide-x md:divide-y-0 border-b border-slate-300">
              <div className="md:col-span-6 flex items-center gap-2 px-3 py-2">
                <label className="w-24 shrink-0 text-xs font-medium text-slate-600">Cargo</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={editor.cargo}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, cargo: e.target.value } : null))
                  }
                  placeholder="Ex.: Apoio Gestão"
                  className="h-8 w-full rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
              <div className="md:col-span-6 flex items-center gap-2 px-3 py-2">
                <label className="w-24 shrink-0 text-xs font-bold uppercase text-slate-700">
                  Telefone:
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={editor.telefone}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, telefone: e.target.value } : null))
                  }
                  placeholder="(17) 99717-6084"
                  className="h-8 w-full rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 divide-y divide-slate-300 md:grid-cols-12 md:divide-x md:divide-y-0 border-b border-slate-300">
              <div className="md:col-span-3 flex items-center gap-2 px-3 py-2">
                <label className="w-16 shrink-0 text-xs font-medium text-slate-600">Banco</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={editor.banco}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, banco: e.target.value } : null))
                  }
                  placeholder="Ex.: 077"
                  className="h-8 w-full rounded border border-slate-200 px-2 text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
              <div className="md:col-span-3 flex items-center gap-2 px-3 py-2">
                <label className="w-16 shrink-0 text-xs font-medium text-slate-600">Agência</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={editor.agencia}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, agencia: e.target.value } : null))
                  }
                  placeholder="Ex.: 0001"
                  className="h-8 w-full rounded border border-slate-200 px-2 text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
              <div className="md:col-span-6 flex items-center gap-2 px-3 py-2">
                <label className="w-32 shrink-0 text-xs font-medium text-slate-600">
                  Nº Conta Corrente
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={editor.conta_corrente}
                  onChange={(e) =>
                    setEditor((prev) =>
                      prev ? { ...prev, conta_corrente: e.target.value } : null
                    )
                  }
                  placeholder="Ex.: 54933197-2"
                  className="h-8 w-full rounded border border-slate-200 px-2.5 font-mono text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 divide-y divide-slate-300 md:grid-cols-12 md:divide-x md:divide-y-0 border-b border-slate-300">
              <div className="md:col-span-8 flex items-center gap-2 px-3 py-2">
                <label className="w-24 shrink-0 text-xs font-medium text-slate-600">CPF/CNPJ</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={editor.cpf_cnpj}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, cpf_cnpj: e.target.value } : null))
                  }
                  placeholder="000.000.000-00"
                  className="h-8 w-full rounded border border-slate-200 px-2.5 font-mono text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
              <div className="md:col-span-4 flex items-center gap-2 px-3 py-2">
                <label className="w-24 shrink-0 text-xs font-medium text-slate-600">
                  Competência
                </label>
                <input
                  type="month"
                  disabled={!canEdit}
                  value={editor.competencia}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, competencia: e.target.value } : null))
                  }
                  className="h-8 w-full rounded border border-slate-200 px-2 text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 px-3 py-2">
              <label className="w-24 shrink-0 text-xs font-medium text-slate-600">
                Finalidade:
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={editor.finalidade}
                onChange={(e) =>
                  setEditor((prev) => (prev ? { ...prev, finalidade: e.target.value } : null))
                }
                placeholder="Ex.: Reuniões em Balneário Barra do Sul"
                className="h-8 w-full rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-900 focus:border-[#00609e] focus:outline-none"
              />
            </div>
          </div>

          {/* Tabela DESCRIÇÃO ITENS / SERVIÇO */}
          <div className="overflow-hidden rounded-lg border-2 border-slate-800">
            <div className="flex items-center justify-between border-b border-slate-800 bg-slate-50 px-3 py-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-900">
                Descrição Itens / Serviço
              </span>
              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    setEditor((prev) =>
                      prev
                        ? {
                            ...prev,
                            itens: [
                              ...prev.itens,
                              {
                                id: generateId('ritem'),
                                qtde: 1,
                                doc: 'CF',
                                descricao: '',
                                valor_unit: null,
                                valor_total: 0,
                              },
                            ],
                          }
                        : null
                    )
                  }
                  className="inline-flex h-7 items-center gap-1 rounded-md bg-[#00609e] px-2.5 text-[11px] font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  Adicionar Item
                </button>
              )}
            </div>

            <datalist id="reimbursement-item-presets">
              {REIMBURSEMENT_ITEM_PRESETS.map((preset) => (
                <option key={preset} value={preset} />
              ))}
            </datalist>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-300 bg-slate-100/80 text-[11px] font-bold uppercase text-slate-700">
                    <th className="w-20 border-r border-slate-300 px-2 py-2 text-center">QTDE</th>
                    <th className="w-24 border-r border-slate-300 px-2 py-2 text-center">DOC</th>
                    <th className="border-r border-slate-300 px-2.5 py-2 text-left">DESCRIÇÃO</th>
                    <th className="w-32 border-r border-slate-300 px-2 py-2 text-right">
                      VALOR UNIT
                    </th>
                    <th className="w-36 border-r border-slate-300 px-2 py-2 text-right">
                      VALOR TOTAL
                    </th>
                    {canEdit && <th className="w-10 px-1 py-2 text-center" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 tabular-nums">
                  {editor.itens.map((item, idx) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="border-r border-slate-200 p-1.5">
                        <input
                          type="number"
                          min={0}
                          step="1"
                          disabled={!canEdit}
                          value={item.qtde}
                          onChange={(e) => {
                            const nextQtde = Math.max(0, Number(e.target.value) || 0);
                            setEditor((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    itens: prev.itens.map((row, i) => {
                                      if (i !== idx) return row;
                                      const nextTotal =
                                        row.valor_unit !== null && row.valor_unit !== undefined
                                          ? Math.round(nextQtde * row.valor_unit * 100) / 100
                                          : row.valor_total;
                                      return { ...row, qtde: nextQtde, valor_total: nextTotal };
                                    }),
                                  }
                                : null
                            );
                          }}
                          className="h-8 w-full rounded border border-slate-200 px-1.5 text-center font-mono text-xs text-slate-900"
                        />
                      </td>
                      <td className="border-r border-slate-200 p-1.5">
                        <select
                          disabled={!canEdit}
                          value={item.doc}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditor((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    itens: prev.itens.map((row, i) =>
                                      i === idx ? { ...row, doc: val } : row
                                    ),
                                  }
                                : null
                            );
                          }}
                          className="h-8 w-full rounded border border-slate-200 bg-white px-1.5 text-center font-mono text-xs font-semibold text-slate-900"
                        >
                          {REIMBURSEMENT_DOC_TYPES.map((dt) => (
                            <option key={dt} value={dt}>
                              {dt}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="border-r border-slate-200 p-1.5">
                        <input
                          type="text"
                          list="reimbursement-item-presets"
                          disabled={!canEdit}
                          value={item.descricao}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditor((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    itens: prev.itens.map((row, i) =>
                                      i === idx ? { ...row, descricao: val } : row
                                    ),
                                  }
                                : null
                            );
                          }}
                          placeholder="Ex.: COMBUSTIVEL, HOSPEDAGEM, ALIMENTAÇÃO, PEDAGIO"
                          className="h-8 w-full rounded border border-slate-200 px-2 text-xs font-medium text-slate-900 uppercase"
                        />
                      </td>
                      <td className="border-r border-slate-200 p-1.5">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          disabled={!canEdit}
                          value={
                            item.valor_unit !== null && item.valor_unit !== undefined
                              ? item.valor_unit
                              : ''
                          }
                          placeholder="Opcional"
                          onChange={(e) => {
                            const raw = e.target.value;
                            const parsed = raw === '' ? null : Math.max(0, Number(raw) || 0);
                            setEditor((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    itens: prev.itens.map((row, i) => {
                                      if (i !== idx) return row;
                                      const nextTotal =
                                        parsed !== null
                                          ? Math.round(row.qtde * parsed * 100) / 100
                                          : row.valor_total;
                                      return {
                                        ...row,
                                        valor_unit: parsed,
                                        valor_total: nextTotal,
                                      };
                                    }),
                                  }
                                : null
                            );
                          }}
                          className="h-8 w-full rounded border border-slate-200 px-2 text-right font-mono text-xs text-slate-700"
                        />
                      </td>
                      <td className="border-r border-slate-200 p-1.5">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          disabled={!canEdit}
                          value={item.valor_total}
                          onChange={(e) => {
                            const nextTotal = Math.max(0, Number(e.target.value) || 0);
                            setEditor((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    itens: prev.itens.map((row, i) =>
                                      i === idx ? { ...row, valor_total: nextTotal } : row
                                    ),
                                  }
                                : null
                            );
                          }}
                          className="h-8 w-full rounded border border-slate-200 px-2 text-right font-mono text-xs font-semibold text-slate-900"
                        />
                      </td>
                      {canEdit && (
                        <td className="p-1.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setEditor((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      itens: prev.itens.filter((_, i) => i !== idx),
                                    }
                                  : null
                              )
                            }
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                            title="Remover item"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="tabular-nums">
                  <tr className="border-t border-slate-300 bg-slate-50/70">
                    <td colSpan={4} className="border-r border-slate-300 px-3 py-2 text-right text-xs font-semibold text-slate-600">
                      SUBTOTAL
                    </td>
                    <td className="border-r border-slate-300 px-3 py-2 text-right font-mono text-xs font-bold text-slate-900">
                      {formatCurrencyBR(editorTotals.subtotal)}
                    </td>
                    {canEdit && <td />}
                  </tr>
                  <tr className="border-t border-slate-300 bg-white">
                    <td colSpan={4} className="border-r border-slate-300 px-3 py-1.5 text-right text-xs font-bold text-[#00609e]">
                      DESCONTO (R$)
                    </td>
                    <td className="border-r border-slate-300 p-1.5">
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={editor.desconto_raw}
                        onChange={(e) =>
                          setEditor((prev) =>
                            prev ? { ...prev, desconto_raw: e.target.value } : null
                          )
                        }
                        placeholder="0,00"
                        className="h-7 w-full rounded border border-slate-200 px-2 text-right font-mono text-xs font-semibold text-slate-900"
                      />
                    </td>
                    {canEdit && <td />}
                  </tr>
                  <tr className="border-t-2 border-slate-800 bg-slate-200/90">
                    <td
                      colSpan={4}
                      className="border-r border-slate-400 px-3 py-2.5 text-right text-xs font-bold uppercase tracking-wide text-slate-900"
                    >
                      VALOR TOTAL DESPESAS
                    </td>
                    <td className="border-r border-slate-400 px-3 py-2.5 text-right font-mono text-sm font-bold text-slate-900">
                      {formatCurrencyBR(editorTotals.total)}
                    </td>
                    {canEdit && <td />}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Observações */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Observações complementares (opcional)
            </label>
            <textarea
              rows={2}
              disabled={!canEdit}
              value={editor.observacoes}
              onChange={(e) =>
                setEditor((prev) => (prev ? { ...prev, observacoes: e.target.value } : null))
              }
              placeholder="Informações adicionais sobre deslocamento, chave PIX ou detalhamento para o financeiro..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none"
            />
          </div>
        </div>

        {/* BLOCO GOOGLE DRIVE: ARQUIVAMENTO DE COMPROVANTES */}
        <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#00609e] text-white">
                <HardDrive className="h-4 w-4" />
              </div>
              <div>
                <h4 className="font-display text-sm font-bold text-slate-900">
                  Comprovantes Arquivados no Google Drive ({editor.drive_receipts.length})
                </h4>
                <p className="text-xs text-slate-600">
                  Os arquivos pesados (notas, cupons e pedágios) ficam salvos no seu Google Drive na pasta{' '}
                  <span className="font-mono text-[11px] text-slate-800">
                    Hêmera Gestão - Comprovantes / {editor.destinatario_instituicao || db.unidade.gestora} / {db.unidade.nome} / Reembolso Nº {numFmt}
                  </span>
                  , mantendo aqui apenas os links diretos.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {toSafeDriveUrl(editor.drive_folder_url) && (
                <a
                  href={toSafeDriveUrl(editor.drive_folder_url)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-300 bg-white px-3 text-xs font-semibold text-[#00609e] hover:bg-sky-50"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Abrir Pasta no Drive
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}

              {!driveConnected ? (
                <button
                  type="button"
                  disabled={connectingDrive}
                  onClick={() => void handleConnectDrive()}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 shadow-xs hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                >
                  <svg className="h-4 w-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                  {connectingDrive ? 'Conectando...' : 'Conectar com o Google Drive'}
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Drive conectado{driveEmail ? ` · ${driveEmail}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleConnectDrive()}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                    title="Reconectar conta Google Drive"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Trocar conta
                  </button>
                </div>
              )}
            </div>
          </div>

          {driveError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {driveError}
            </div>
          )}

          {canUpload && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              {!driveConnected ? (
                <p className="text-xs text-slate-600">
                  Clique em <strong>Conectar com o Google Drive</strong> acima para selecionar e enviar seus comprovantes (cupons fiscais, notas fiscais e recibos de pedágio) diretamente para a pasta organizada desta solicitação.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Tipo Doc
                    </label>
                    <select
                      value={uploadDocTipo}
                      onChange={(e) => setUploadDocTipo(e.target.value)}
                      className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs font-mono font-semibold"
                    >
                      {REIMBURSEMENT_DOC_TYPES.map((dt) => (
                        <option key={dt} value={dt}>
                          {dt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-4">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Referência / Item (opcional)
                    </label>
                    <input
                      type="text"
                      list="reimbursement-item-presets"
                      value={uploadItemDesc}
                      onChange={(e) => setUploadItemDesc(e.target.value)}
                      placeholder="Ex.: COMBUSTIVEL / PEDAGIO"
                      className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs"
                    />
                  </div>
                  <div className="md:col-span-6 flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Arquivos de Comprovante (PDF, JPG, PNG — múltiplos)
                      </label>
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls"
                        onChange={(e) =>
                          setPendingFiles(e.target.files ? Array.from(e.target.files) : [])
                        }
                        className="w-full text-xs text-slate-600 file:mr-2 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-100"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={pendingFiles.length === 0 || uploadingDrive}
                      onClick={() => void handleUploadReceiptsToDrive()}
                      className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-50 cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingDrive
                        ? 'Enviando ao Drive...'
                        : `Enviar (${pendingFiles.length})`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {editor.drive_receipts.length === 0 ? (
            <p className="text-xs text-slate-500">
              Nenhum comprovante vinculado no Google Drive ainda para esta solicitação.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="px-3 py-2">Doc</th>
                    <th className="px-3 py-2">Arquivo no Google Drive</th>
                    <th className="px-3 py-2">Referência</th>
                    <th className="px-3 py-2">Tamanho</th>
                    <th className="px-3 py-2 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {editor.drive_receipts.map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono font-semibold text-slate-700">
                        {rec.doc_tipo || '—'}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">{rec.file_name}</td>
                      <td className="px-3 py-2 text-slate-600">{rec.descricao_item || '—'}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                        {formatFileSizeBR(rec.file_size)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {toSafeDriveUrl(rec.web_view_link) && (
                            <a
                              href={toSafeDriveUrl(rec.web_view_link)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-7 items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 text-[11px] font-semibold text-[#00609e] hover:bg-sky-100"
                            >
                              Abrir no Drive
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setConfirmDriveDelete(rec)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                              title="Remover comprovante"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Barra de Salvamento */}
        {canEdit && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4">
            <span className="text-xs text-slate-500">
              Os dados estruturados ficam salvos no portal e os comprovantes ficam organizados no Google Drive.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveRequest('rascunho')}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                Salvar Rascunho
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveRequest('enviado')}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Salvar como Enviado
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveRequest('pago')}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Marcar como Pago
              </button>
            </div>
          </div>
        )}

        {/* Modal obrigatório de confirmação antes de excluir arquivo do Google Drive */}
        {confirmDriveDelete && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          >
            <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    Remover comprovante do Google Drive?
                  </h4>
                  <p className="mt-1 text-xs text-slate-600">
                    Você selecionou o arquivo <strong>{confirmDriveDelete.file_name}</strong>. Escolha se deseja apenas desvincular da solicitação ou também excluir permanentemente o arquivo do seu Google Drive.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmDriveDelete(null)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Fechar"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={deletingDriveFile}
                  onClick={() => setConfirmDriveDelete(null)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={deletingDriveFile}
                  onClick={() => void handleConfirmDeleteDriveReceipt(false)}
                  className="h-9 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  Só desvincular do portal
                </button>
                <button
                  type="button"
                  disabled={deletingDriveFile || !driveConnected}
                  onClick={() => void handleConfirmDeleteDriveReceipt(true)}
                  className="h-9 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  {deletingDriveFile ? 'Excluindo...' : 'Excluir do Google Drive'}
                </button>
              </div>
              {!driveConnected && (
                <p className="text-[11px] text-amber-700">
                  Para excluir o arquivo no Google Drive, conecte sua conta Drive primeiro. Você ainda pode apenas desvincular do portal.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // --- MODO LISTAGEM ---
  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-medium text-slate-500">Solicitações na Unidade</p>
          <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
            {summaryStats.count}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-medium text-slate-500">Total Solicitado</p>
          <p className="mt-1 font-mono text-lg font-bold text-[#00609e] tabular-nums">
            {formatCurrencyBR(summaryStats.totalValor)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-medium text-slate-500">A Receber / Em Análise</p>
          <p className="mt-1 font-mono text-lg font-bold text-amber-700 tabular-nums">
            {formatCurrencyBR(summaryStats.totalPendente)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-medium text-slate-500">Comprovantes no Google Drive</p>
          <p className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
            {summaryStats.totalComprovantes}
          </p>
        </div>
      </div>

      {/* Filtros + Botão Nova Solicitação */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'todos', label: 'Todas' },
              { id: 'rascunho', label: 'Rascunho' },
              { id: 'enviado', label: 'Enviadas' },
              { id: 'aprovado', label: 'Aprovadas' },
              { id: 'pago', label: 'Pagas' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`h-8 rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer ${
                statusFilter === f.id
                  ? 'border-[#00609e] bg-[#00609e] text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={startNewRequest}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Nova Solicitação de Reembolso
          </button>
        )}
      </div>

      {filteredRequests.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <Receipt className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-3 text-sm font-semibold text-slate-800">
            Nenhuma solicitação de reembolso cadastrada ainda
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Crie a Solicitação de Reembolso direcionada para <strong>{db.unidade.gestora}</strong>, lance os itens (Combustível, Hospedagem, Alimentação, Pedágio) e arquive os comprovantes no Google Drive.
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={startNewRequest}
              className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Criar Solicitação Nº {formatReimbursementNumber(nextSeqNumber)}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filteredRequests.map((req) => (
            <div
              key={req.id}
              className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 transition-colors hover:border-slate-300"
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                      Nº {req.numero_formatado}
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                      <Building2 className="h-3.5 w-3.5 text-[#00609e]" />
                      {req.destinatario_instituicao}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-slate-600">
                      {formatShortDateReimbursement(req.data_emissao)} ({formatCompetenciaLabel(req.competencia)})
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getReimbursementStatusBadge(
                        req.status
                      )}`}
                    >
                      {REIMBURSEMENT_STATUS_LABELS[req.status]}
                    </span>
                  </div>

                  <p className="text-sm font-semibold text-slate-900">
                    {req.finalidade || 'Solicitação de Reembolso'}
                  </p>
                  <p className="text-xs text-slate-500">
                    Solicitante: <strong className="text-slate-700">{req.solicitante}</strong>
                    {req.cargo ? ` · ${req.cargo}` : ''} · {req.itens.length} item(ns) ·{' '}
                    {req.drive_receipts.length} comprovante(s) no Google Drive
                  </p>
                </div>

                <div className="flex flex-col items-start gap-2 lg:items-end shrink-0">
                  <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                    {formatCurrencyBR(req.valor_total_despesas)}
                  </span>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {toSafeDriveUrl(req.drive_folder_url) && (
                      <a
                        href={toSafeDriveUrl(req.drive_folder_url)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-semibold text-[#00609e] hover:bg-sky-100"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Pasta Drive
                      </a>
                    )}
                    {canDownload && (
                      <button
                        type="button"
                        onClick={() => void handleExportPdf(req)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        PDF
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditRequest(req)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#00609e] px-2.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Abrir / Editar
                      </button>
                    )}
                    {canDelete &&
                      (confirmDeleteRequestId === req.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDeleteRequest(req)}
                            className="h-8 rounded-lg bg-red-600 px-2.5 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRequestId(null)}
                            className="h-8 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteRequestId(req.id)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                          title="Excluir solicitação"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
