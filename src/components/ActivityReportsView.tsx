import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Link2,
  Paperclip,
  Plus,
  Receipt,
  Save,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ACTIVITY_ATTACHMENT_CATEGORIES,
  buildDefaultReportTitle,
  createDraftReportId,
  deleteActivityReport,
  deleteFinancialExpense,
  downloadActivityReportAttachment,
  downloadExpenseAttachment,
  EXPENSE_CATEGORIES,
  EXPENSE_STATUS_LABELS,
  formatCompetenciaLabel,
  getCurrentCompetencia,
  listUnitActivityReports,
  listUnitFinancialExpenses,
  removeActivityReportAttachmentFiles,
  REPORT_STATUS_LABELS,
  resolveInstitutionIdForUnit,
  saveActivityReport,
  saveFinancialExpense,
  uploadActivityReportAttachment,
} from '../services/activityReports';
import { formatTimestampSaoPaulo, recordAuditEvent } from '../services/auditLogs';
import { getEffectiveInstitutionPermissions } from '../services/rbac';
import { listUnitReimbursementRequests } from '../services/reimbursements';
import {
  ActivityAttachmentCategory,
  ActivityDeliverable,
  ActivityItem,
  ActivityItemStatus,
  ActivityReport,
  ActivityReportAttachment,
  ActivityReportStatus,
  DashboardDatabase,
  FinancialExpense,
  FinancialExpenseStatus,
  PortalUser,
  ReimbursementRequest,
  UnitPermissionFlags,
} from '../types/dashboard';
import { generateActivityReportPdf } from '../utils/activityReportPdf';
import {
  formatCurrencyBR,
  formatDateBR,
  formatFileSizeBR,
  generateId,
} from '../utils/temporal';
import { ActivityReportPrintModal } from './ActivityReportPrintModal';
import { ReimbursementTab } from './ReimbursementTab';

interface ActivityReportsViewProps {
  db: DashboardDatabase;
  portalUser: PortalUser | null;
  unitPermissions: UnitPermissionFlags;
  onToast?: (msg: string) => void;
}

function getStatusColorClass(status: ActivityReportStatus): string {
  if (status === 'entregue') return 'text-emerald-800';
  if (status === 'finalizado') return 'text-[#00609e]';
  return 'text-amber-700';
}

function getStatusDotClass(status: ActivityReportStatus): string {
  if (status === 'entregue') return 'bg-emerald-600';
  if (status === 'finalizado') return 'bg-[#00609e]';
  return 'bg-amber-500';
}

function parseBRLInput(raw: string): number {
  const cleaned = raw.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;
  if (cleaned.includes(',')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
  }
  return Number(cleaned) || 0;
}

export const ActivityReportsView: React.FC<ActivityReportsViewProps> = ({
  db,
  portalUser,
  unitPermissions,
  onToast,
}) => {
  const unitId = db.id || 'upa-24h-jetel-mendes';
  const institutionId = useMemo(() => resolveInstitutionIdForUnit(db), [db]);

  const instPerms = useMemo(
    () => getEffectiveInstitutionPermissions(portalUser, institutionId),
    [portalUser, institutionId]
  );

  const isMaster = portalUser?.role === 'master_admin';
  const canEditReports = Boolean(
    isMaster ||
      unitPermissions.can_create_edit_goals ||
      unitPermissions.can_manage_contracts ||
      unitPermissions.can_upload ||
      instPerms.can_manage_documents ||
      instPerms.can_upload
  );
  const canEditExpenses = Boolean(
    isMaster ||
      unitPermissions.can_manage_contracts ||
      unitPermissions.can_create_edit_goals ||
      instPerms.can_manage_contracts
  );
  const canUpload = Boolean(
    isMaster || unitPermissions.can_upload || unitPermissions.can_create_edit_goals || instPerms.can_upload
  );
  const canDownload = Boolean(
    isMaster || unitPermissions.can_download || instPerms.can_download
  );
  const canDelete = Boolean(
    isMaster || unitPermissions.can_delete || instPerms.can_delete
  );

  const [subTab, setSubTab] = useState<'relatorios' | 'reembolso' | 'despesas'>('relatorios');
  const [reports, setReports] = useState<ActivityReport[]>([]);
  const [reimbursements, setReimbursements] = useState<ReimbursementRequest[]>([]);
  const [expenses, setExpenses] = useState<FinancialExpense[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'todos' | ActivityReportStatus>('todos');
  const [expenseCompFilter, setExpenseCompFilter] = useState<string>('todas');

  // Editor state
  const [editingReport, setEditingReport] = useState<{
    reportId: string;
    isNew: boolean;
    competencia: string;
    titulo: string;
    titleCustomized: boolean;
    contrato_referencia: string;
    repasse_previsto_raw: string;
    responsavel_tecnico: string;
    resumo_executivo: string;
    atividades: ActivityItem[];
    entregas: ActivityDeliverable[];
    recomendacoes: string;
    linked_expense_ids: string[];
    attachments: ActivityReportAttachment[];
    status: ActivityReportStatus;
    previousStatus?: ActivityReportStatus;
    previousDeliveredAt?: string | null;
    previousDeliveredByUid?: string | null;
    previousDeliveredByNome?: string | null;
    created_by_uid?: string;
    created_by_nome?: string;
    created_at?: string;
  } | null>(null);

  const [savingReport, setSavingReport] = useState(false);
  const [uploadingAtt, setUploadingAtt] = useState(false);
  const [confirmDeleteReportId, setConfirmDeleteReportId] = useState<string | null>(null);
  const [confirmDeleteExpenseId, setConfirmDeleteExpenseId] = useState<string | null>(null);

  // Attachment draft inputs
  const attFileRef = useRef<HTMLInputElement | null>(null);
  const [attFile, setAttFile] = useState<File | null>(null);
  const [attCategory, setAttCategory] = useState<ActivityAttachmentCategory>('Evidência de Atividade');
  const [attDesc, setAttDesc] = useState('');
  const [attDate, setAttDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [attValorRaw, setAttValorRaw] = useState('');

  // Expense form state
  const expFileRef = useRef<HTMLInputElement | null>(null);
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [editingExpense, setEditingExpense] = useState<FinancialExpense | null>(null);
  const [expComp, setExpComp] = useState(getCurrentCompetencia());
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expCategory, setExpCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [expVendor, setExpVendor] = useState('');
  const [expDesc, setExpDesc] = useState('');
  const [expDocNum, setExpDocNum] = useState('');
  const [expValorRaw, setExpValorRaw] = useState('');
  const [expStatus, setExpStatus] = useState<FinancialExpenseStatus>('Paga');
  const [expObs, setExpObs] = useState('');
  const [expFile, setExpFile] = useState<File | null>(null);
  const [savingExpense, setSavingExpense] = useState(false);

  // Preview & PDF
  const [previewReport, setPreviewReport] = useState<ActivityReport | null>(null);
  const [exportingPdfId, setExportingPdfId] = useState<string | null>(null);

  const notify = useCallback(
    (msg: string) => {
      if (onToast) onToast(msg);
    },
    [onToast]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [repList, reimbList, expList] = await Promise.all([
        listUnitActivityReports(institutionId, unitId),
        listUnitReimbursementRequests(institutionId, unitId).catch(() => [] as ReimbursementRequest[]),
        listUnitFinancialExpenses(institutionId, unitId),
      ]);
      setReports(repList);
      setReimbursements(reimbList);
      setExpenses(expList);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar relatórios, reembolsos e despesas desta unidade.'
      );
    } finally {
      setLoading(false);
    }
  }, [institutionId, unitId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const startNewReport = () => {
    const comp = getCurrentCompetencia();
    setEditingReport({
      reportId: createDraftReportId(),
      isNew: true,
      competencia: comp,
      titulo: buildDefaultReportTitle(db.unidade.nome, comp),
      titleCustomized: false,
      contrato_referencia: '',
      repasse_previsto_raw: '',
      responsavel_tecnico: portalUser?.nome || '',
      resumo_executivo: '',
      atividades: [
        {
          id: generateId('act'),
          titulo: '',
          descricao: '',
          periodo: formatCompetenciaLabel(comp),
          responsavel: portalUser?.nome || '',
          status: 'Concluída',
        },
      ],
      entregas: [],
      recomendacoes: '',
      linked_expense_ids: [],
      attachments: [],
      status: 'rascunho',
    });
    setAttDate(`${comp}-01`);
  };

  const startEditReport = (report: ActivityReport) => {
    setEditingReport({
      reportId: report.id,
      isNew: false,
      competencia: report.competencia,
      titulo: report.titulo,
      titleCustomized: report.titulo !== buildDefaultReportTitle(db.unidade.nome, report.competencia),
      contrato_referencia: report.contrato_referencia || '',
      repasse_previsto_raw:
        typeof report.repasse_previsto === 'number'
          ? report.repasse_previsto.toFixed(2).replace('.', ',')
          : '',
      responsavel_tecnico: report.responsavel_tecnico || portalUser?.nome || '',
      resumo_executivo: report.resumo_executivo || '',
      atividades: report.atividades.map((a) => ({ ...a })),
      entregas: report.entregas.map((e) => ({ ...e })),
      recomendacoes: report.recomendacoes || '',
      linked_expense_ids: [...report.linked_expense_ids],
      attachments: report.attachments.map((a) => ({ ...a })),
      status: report.status,
      previousStatus: report.status,
      previousDeliveredAt: report.delivered_at || null,
      previousDeliveredByUid: report.delivered_by_uid || null,
      previousDeliveredByNome: report.delivered_by_nome || null,
      created_by_uid: report.created_by_uid,
      created_by_nome: report.created_by_nome,
      created_at: report.created_at,
    });
    setAttDate(`${report.competencia}-01`);
  };

  const buildReportSnapshotFromEditor = (): ActivityReport | null => {
    if (!editingReport || !portalUser) return null;
    const repasseVal = editingReport.repasse_previsto_raw.trim()
      ? parseBRLInput(editingReport.repasse_previsto_raw)
      : null;
    return {
      id: editingReport.reportId,
      institution_id: institutionId,
      unit_id: unitId,
      unit_nome: db.unidade.nome,
      gestora_nome: db.unidade.gestora,
      municipio: db.unidade.municipio,
      competencia: editingReport.competencia,
      titulo:
        editingReport.titulo.trim() ||
        buildDefaultReportTitle(db.unidade.nome, editingReport.competencia),
      contrato_referencia: editingReport.contrato_referencia.trim(),
      repasse_previsto: repasseVal,
      responsavel_tecnico: editingReport.responsavel_tecnico.trim() || portalUser.nome,
      resumo_executivo: editingReport.resumo_executivo,
      atividades: editingReport.atividades,
      entregas: editingReport.entregas,
      recomendacoes: editingReport.recomendacoes,
      linked_expense_ids: editingReport.linked_expense_ids,
      attachments: editingReport.attachments,
      status: editingReport.status,
      delivered_at: editingReport.previousDeliveredAt || null,
      delivered_by_uid: editingReport.previousDeliveredByUid || null,
      delivered_by_nome: editingReport.previousDeliveredByNome || null,
      created_by_uid: editingReport.created_by_uid || portalUser.uid,
      created_by_nome: editingReport.created_by_nome || portalUser.nome,
      created_at: editingReport.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  };

  const handleSaveReport = async (nextStatus?: ActivityReportStatus) => {
    if (!editingReport || !portalUser || !canEditReports) return;
    if (!/^\d{4}-\d{2}$/.test(editingReport.competencia)) {
      notify('Informe uma competência válida no formato MM/AAAA.');
      return;
    }

    const targetStatus = nextStatus || editingReport.status;
    setSavingReport(true);
    try {
      const repasseVal = editingReport.repasse_previsto_raw.trim()
        ? parseBRLInput(editingReport.repasse_previsto_raw)
        : null;

      const saved = await saveActivityReport({
        reportId: editingReport.reportId,
        isNew: editingReport.isNew,
        institutionId,
        unitId,
        unitNome: db.unidade.nome,
        gestoraNome: db.unidade.gestora,
        municipio: db.unidade.municipio,
        competencia: editingReport.competencia,
        titulo:
          editingReport.titulo.trim() ||
          buildDefaultReportTitle(db.unidade.nome, editingReport.competencia),
        contrato_referencia: editingReport.contrato_referencia,
        repasse_previsto: repasseVal,
        responsavel_tecnico: editingReport.responsavel_tecnico.trim() || portalUser.nome,
        resumo_executivo: editingReport.resumo_executivo,
        atividades: editingReport.atividades,
        entregas: editingReport.entregas,
        recomendacoes: editingReport.recomendacoes,
        linked_expense_ids: editingReport.linked_expense_ids,
        attachments: editingReport.attachments,
        status: targetStatus,
        previousStatus: editingReport.previousStatus,
        previousDeliveredAt: editingReport.previousDeliveredAt,
        previousDeliveredByUid: editingReport.previousDeliveredByUid,
        previousDeliveredByNome: editingReport.previousDeliveredByNome,
        actor: portalUser,
      });

      setReports((prev) => {
        const exists = prev.some((r) => r.id === saved.id);
        const list = exists ? prev.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...prev];
        return [...list].sort((a, b) => b.competencia.localeCompare(a.competencia));
      });

      setEditingReport((prev) =>
        prev
          ? {
              ...prev,
              isNew: false,
              status: saved.status,
              previousStatus: saved.status,
              previousDeliveredAt: saved.delivered_at || null,
              previousDeliveredByUid: saved.delivered_by_uid || null,
              previousDeliveredByNome: saved.delivered_by_nome || null,
              created_by_uid: saved.created_by_uid,
              created_by_nome: saved.created_by_nome,
              created_at: saved.created_at,
            }
          : null
      );

      notify(`Relatório salvo como "${REPORT_STATUS_LABELS[saved.status]}".`);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Não foi possível salvar o relatório mensal.'
      );
    } finally {
      setSavingReport(false);
    }
  };

  const handleImportMonthExpenses = () => {
    if (!editingReport) return;
    const monthExpenses = expenses.filter(
      (e) => e.competencia === editingReport.competencia && e.status !== 'Cancelada'
    );
    if (monthExpenses.length === 0) {
      notify(
        `Nenhuma despesa lançada para ${formatCompetenciaLabel(editingReport.competencia)}. Cadastre na aba "Despesas do Mês".`
      );
      return;
    }
    const merged = Array.from(
      new Set([...editingReport.linked_expense_ids, ...monthExpenses.map((e) => e.id)])
    );
    setEditingReport({ ...editingReport, linked_expense_ids: merged });
    notify(`${monthExpenses.length} despesa(s) vinculada(s) ao relatório.`);
  };

  const handleUploadAttachment = async () => {
    if (!editingReport || !portalUser || !canUpload || !attFile) return;
    setUploadingAtt(true);
    try {
      const valorParsed = attValorRaw.trim() ? parseBRLInput(attValorRaw) : null;
      const uploaded = await uploadActivityReportAttachment({
        institutionId,
        unitId,
        unitNome: db.unidade.nome,
        reportId: editingReport.reportId,
        competencia: editingReport.competencia,
        file: attFile,
        categoria: attCategory,
        descricao: attDesc.trim() || attFile.name,
        data: attDate || `${editingReport.competencia}-01`,
        valor: valorParsed,
        actor: portalUser,
      });

      const nextAttachments = [...editingReport.attachments, uploaded];
      setEditingReport((prev) =>
        prev ? { ...prev, attachments: nextAttachments } : null
      );

      // Se o relatório já existe no Firestore, persiste imediatamente o vínculo do anexo
      if (!editingReport.isNew && canEditReports) {
        const saved = await saveActivityReport({
          reportId: editingReport.reportId,
          isNew: false,
          institutionId,
          unitId,
          unitNome: db.unidade.nome,
          gestoraNome: db.unidade.gestora,
          municipio: db.unidade.municipio,
          competencia: editingReport.competencia,
          titulo:
            editingReport.titulo.trim() ||
            buildDefaultReportTitle(db.unidade.nome, editingReport.competencia),
          contrato_referencia: editingReport.contrato_referencia,
          repasse_previsto: editingReport.repasse_previsto_raw.trim()
            ? parseBRLInput(editingReport.repasse_previsto_raw)
            : null,
          responsavel_tecnico: editingReport.responsavel_tecnico.trim() || portalUser.nome,
          resumo_executivo: editingReport.resumo_executivo,
          atividades: editingReport.atividades,
          entregas: editingReport.entregas,
          recomendacoes: editingReport.recomendacoes,
          linked_expense_ids: editingReport.linked_expense_ids,
          attachments: nextAttachments,
          status: editingReport.status,
          previousStatus: editingReport.previousStatus,
          previousDeliveredAt: editingReport.previousDeliveredAt,
          previousDeliveredByUid: editingReport.previousDeliveredByUid,
          previousDeliveredByNome: editingReport.previousDeliveredByNome,
          actor: portalUser,
        });
        setReports((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
      }

      setAttFile(null);
      setAttDesc('');
      setAttValorRaw('');
      if (attFileRef.current) attFileRef.current.value = '';
      notify(`Anexo "${uploaded.file_name}" adicionado ao relatório.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Falha ao enviar anexo.');
    } finally {
      setUploadingAtt(false);
    }
  };

  const handleRemoveAttachment = async (att: ActivityReportAttachment) => {
    if (!editingReport || !portalUser || !canDelete) return;
    await removeActivityReportAttachmentFiles(
      { institution_id: institutionId, unit_id: unitId, id: editingReport.reportId },
      att
    );
    setEditingReport((prev) =>
      prev
        ? { ...prev, attachments: prev.attachments.filter((item) => item.id !== att.id) }
        : null
    );
    notify(`Anexo "${att.file_name}" removido. Clique em Salvar para confirmar no relatório.`);
  };

  const handleDownloadAttachment = async (
    report: Pick<ActivityReport, 'institution_id' | 'unit_id' | 'id' | 'competencia' | 'unit_nome'>,
    att: ActivityReportAttachment
  ) => {
    if (!portalUser || !canDownload) {
      notify('Seu perfil não possui permissão de download.');
      return;
    }
    try {
      await downloadActivityReportAttachment({ report, attachment: att, actor: portalUser });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Não foi possível baixar o anexo.');
    }
  };

  const handleDeleteReport = async (report: ActivityReport) => {
    if (!portalUser || !canDelete) return;
    try {
      await deleteActivityReport({ report, actor: portalUser });
      setReports((prev) => prev.filter((r) => r.id !== report.id));
      setConfirmDeleteReportId(null);
      notify('Relatório excluído.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Não foi possível excluir o relatório.');
    }
  };

  const handleExportPdf = async (
    report: ActivityReport,
    preloadedThumbnails?: Record<string, string>
  ) => {
    if (!portalUser || !canDownload) {
      notify('Seu perfil não possui permissão para exportar PDF.');
      return;
    }
    setExportingPdfId(report.id);
    try {
      const linked = expenses.filter((e) => report.linked_expense_ids.includes(e.id));
      await generateActivityReportPdf({
        report,
        linkedExpenses: linked,
        preloadedThumbnails,
      });
      await recordAuditEvent({
        actor: portalUser,
        event_type: 'FILE_DOWNLOAD',
        target_project_or_unit: report.unit_nome,
        target_entity: 'activity_report_pdf',
        target_id: report.id,
        institution_id: report.institution_id,
        action_summary: `Exportação PDF do Relatório Mensal de Atividades (${report.competencia}).`,
      });
      notify('Relatório PDF exportado com sucesso.');
    } catch {
      notify('Não foi possível gerar o PDF deste relatório.');
    } finally {
      setExportingPdfId(null);
    }
  };

  // --- Despesas Financeiras CRUD ---
  const resetExpenseForm = () => {
    setEditingExpense(null);
    setExpComp(getCurrentCompetencia());
    setExpDate(new Date().toISOString().slice(0, 10));
    setExpCategory(EXPENSE_CATEGORIES[0]);
    setExpVendor('');
    setExpDesc('');
    setExpDocNum('');
    setExpValorRaw('');
    setExpStatus('Paga');
    setExpObs('');
    setExpFile(null);
    if (expFileRef.current) expFileRef.current.value = '';
  };

  const openEditExpense = (exp: FinancialExpense) => {
    setEditingExpense(exp);
    setExpComp(exp.competencia);
    setExpDate(exp.data_lancamento);
    setExpCategory(exp.categoria);
    setExpVendor(exp.fornecedor);
    setExpDesc(exp.descricao);
    setExpDocNum(exp.numero_documento || '');
    setExpValorRaw(exp.valor.toFixed(2).replace('.', ','));
    setExpStatus(exp.status);
    setExpObs(exp.observacoes || '');
    setExpFile(null);
    setShowExpenseForm(true);
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portalUser || !canEditExpenses) return;
    const valorNum = parseBRLInput(expValorRaw);
    if (!expVendor.trim() || !expDesc.trim() || valorNum < 0) {
      notify('Preencha fornecedor, descrição e valor válido.');
      return;
    }
    setSavingExpense(true);
    try {
      const saved = await saveFinancialExpense({
        institutionId,
        unitId,
        unitNome: db.unidade.nome,
        actor: portalUser,
        existing: editingExpense,
        competencia: expComp,
        data_lancamento: expDate,
        categoria: expCategory,
        fornecedor: expVendor,
        descricao: expDesc,
        numero_documento: expDocNum,
        valor: valorNum,
        status: expStatus,
        observacoes: expObs,
        file: expFile,
      });
      setExpenses((prev) => {
        const exists = prev.some((item) => item.id === saved.id);
        const list = exists
          ? prev.map((item) => (item.id === saved.id ? saved : item))
          : [saved, ...prev];
        return [...list].sort((a, b) => b.data_lancamento.localeCompare(a.data_lancamento));
      });
      setShowExpenseForm(false);
      resetExpenseForm();
      notify(editingExpense ? 'Despesa atualizada.' : 'Despesa lançada no módulo financeiro.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Falha ao salvar despesa.');
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (exp: FinancialExpense) => {
    if (!portalUser || !canDelete) return;
    try {
      await deleteFinancialExpense({ expense: exp, actor: portalUser, unitNome: db.unidade.nome });
      setExpenses((prev) => prev.filter((item) => item.id !== exp.id));
      setConfirmDeleteExpenseId(null);
      notify('Despesa excluída.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Falha ao excluir despesa.');
    }
  };

  const filteredReports = useMemo(() => {
    return reports.filter((r) => (statusFilter === 'todos' ? true : r.status === statusFilter));
  }, [reports, statusFilter]);

  const availableExpenseComps = useMemo(() => {
    return Array.from(new Set(expenses.map((e) => e.competencia))).sort((a, b) =>
      b.localeCompare(a)
    );
  }, [expenses]);

  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) =>
      expenseCompFilter === 'todas' ? true : e.competencia === expenseCompFilter
    );
  }, [expenses, expenseCompFilter]);

  const expenseTotals = useMemo(() => {
    const valid = filteredExpenses.filter((e) => e.status !== 'Cancelada');
    return {
      total: valid.reduce((acc, e) => acc + e.valor, 0),
      pagas: valid.filter((e) => e.status === 'Paga').reduce((acc, e) => acc + e.valor, 0),
      pendentes: valid
        .filter((e) => e.status === 'Pendente' || e.status === 'Prevista')
        .reduce((acc, e) => acc + e.valor, 0),
      count: valid.length,
    };
  }, [filteredExpenses]);

  // Despesas disponíveis para vincular no editor
  const editorMonthExpenses = useMemo(() => {
    if (!editingReport) return [];
    const sameMonth = expenses.filter((e) => e.competencia === editingReport.competencia);
    const extraLinked = expenses.filter(
      (e) =>
        e.competencia !== editingReport.competencia &&
        editingReport.linked_expense_ids.includes(e.id)
    );
    return [...sameMonth, ...extraLinked];
  }, [editingReport, expenses]);

  const editorFinancials = useMemo(() => {
    if (!editingReport) return { linkedTotal: 0, adHocTotal: 0, total: 0, saldo: null as number | null };
    const linked = expenses.filter((e) => editingReport.linked_expense_ids.includes(e.id));
    const linkedTotal = linked.reduce((acc, e) => acc + e.valor, 0);
    const adHocTotal = editingReport.attachments.reduce((acc, a) => acc + Number(a.valor || 0), 0);
    const total = linkedTotal + adHocTotal;
    const repasse = editingReport.repasse_previsto_raw.trim()
      ? parseBRLInput(editingReport.repasse_previsto_raw)
      : null;
    return {
      linkedTotal,
      adHocTotal,
      total,
      saldo: repasse !== null ? repasse - total : null,
    };
  }, [editingReport, expenses]);

  // --- MODO EDITOR ---
  if (editingReport) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setEditingReport(null)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar
            </button>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                {editingReport.isNew ? 'Novo Relatório Mensal de Atividades' : 'Editar Relatório Mensal'}
              </h2>
              <p className="text-xs text-slate-500">
                {db.unidade.nome} · Competência {formatCompetenciaLabel(editingReport.competencia)} · Status:{' '}
                <span className={`font-semibold ${getStatusColorClass(editingReport.status)}`}>
                  {REPORT_STATUS_LABELS[editingReport.status]}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const snap = buildReportSnapshotFromEditor();
                if (snap) setPreviewReport(snap);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Eye className="h-3.5 w-3.5" />
              Prévia / Imprimir
            </button>
            {canDownload && (
              <button
                type="button"
                disabled={exportingPdfId === editingReport.reportId}
                onClick={() => {
                  const snap = buildReportSnapshotFromEditor();
                  if (snap) void handleExportPdf(snap);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#00609e]/30 bg-sky-50 px-3 text-xs font-semibold text-[#00609e] hover:bg-sky-100 disabled:opacity-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                {exportingPdfId === editingReport.reportId ? 'Gerando PDF...' : 'Exportar PDF'}
              </button>
            )}
          </div>
        </div>

        {/* Cabeçalho e Identificação */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <h3 className="font-display text-sm font-bold text-slate-900">
            Cabeçalho e Identificação
          </h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <div className="md:col-span-3">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Competência (Mês/Ano)
              </label>
              <input
                type="month"
                disabled={!canEditReports}
                value={editingReport.competencia}
                onChange={(e) => {
                  const nextComp = e.target.value;
                  setEditingReport((prev) =>
                    prev
                      ? {
                          ...prev,
                          competencia: nextComp,
                          titulo: prev.titleCustomized
                            ? prev.titulo
                            : buildDefaultReportTitle(db.unidade.nome, nextComp),
                        }
                      : null
                  );
                  if (/^\d{4}-\d{2}$/.test(nextComp)) setAttDate(`${nextComp}-01`);
                }}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div className="md:col-span-9">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Título do Relatório
              </label>
              <input
                type="text"
                disabled={!canEditReports}
                value={editingReport.titulo}
                onChange={(e) =>
                  setEditingReport((prev) =>
                    prev ? { ...prev, titulo: e.target.value, titleCustomized: true } : null
                  )
                }
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Responsável Técnico / Emissor
              </label>
              <input
                type="text"
                disabled={!canEditReports}
                value={editingReport.responsavel_tecnico}
                onChange={(e) =>
                  setEditingReport((prev) =>
                    prev ? { ...prev, responsavel_tecnico: e.target.value } : null
                  )
                }
                placeholder="Nome completo"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Contrato de Referência (opcional)
              </label>
              <input
                type="text"
                disabled={!canEditReports}
                value={editingReport.contrato_referencia}
                onChange={(e) =>
                  setEditingReport((prev) =>
                    prev ? { ...prev, contrato_referencia: e.target.value } : null
                  )
                }
                placeholder="Ex.: CT 014/2026 — Gestão UPA"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#00609e] focus:outline-none disabled:bg-slate-50"
              />
            </div>

            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Repasse / Orçamento Previsto (R$, opcional)
              </label>
              <input
                type="text"
                disabled={!canEditReports}
                value={editingReport.repasse_previsto_raw}
                onChange={(e) =>
                  setEditingReport((prev) =>
                    prev ? { ...prev, repasse_previsto_raw: e.target.value } : null
                  )
                }
                placeholder="Ex.: 125.000,00"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-[#00609e] focus:outline-none disabled:bg-slate-50"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Relato Textual do Mês (Visitas aos Clientes, Pautas e Síntese)
            </label>
            <textarea
              rows={5}
              disabled={!canEditReports}
              value={editingReport.resumo_executivo}
              onChange={(e) =>
                setEditingReport((prev) =>
                  prev ? { ...prev, resumo_executivo: e.target.value } : null
                )
              }
              placeholder="Relate as visitas realizadas aos clientes/gestores, pautas discutidas em reunião e principais ações conduzidas ao longo do mês..."
              className="w-full rounded-lg border border-slate-300 p-3 text-xs leading-relaxed text-slate-900 focus:border-[#00609e] focus:outline-none disabled:bg-slate-50"
            />
          </div>
        </div>

        {/* Visitas, Pautas e Ações Realizadas */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Visitas, Pautas e Ações Realizadas no Mês ({editingReport.atividades.length})
            </h3>
            {canEditReports && (
              <button
                type="button"
                onClick={() =>
                  setEditingReport((prev) =>
                    prev
                      ? {
                          ...prev,
                          atividades: [
                            ...prev.atividades,
                            {
                              id: generateId('act'),
                              titulo: '',
                              descricao: '',
                              periodo: formatCompetenciaLabel(prev.competencia),
                              responsavel: portalUser?.nome || '',
                              status: 'Concluída',
                            },
                          ],
                        }
                      : null
                  )
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-[#00609e] hover:bg-slate-100 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Adicionar atividade
              </button>
            )}
          </div>

          {editingReport.atividades.length === 0 ? (
            <p className="text-xs text-slate-500">Nenhuma atividade adicionada.</p>
          ) : (
            <div className="space-y-3">
              {editingReport.atividades.map((act, idx) => (
                <div
                  key={act.id}
                  className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 md:grid-cols-12"
                >
                  <div className="md:col-span-5">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Título da Atividade
                    </label>
                    <input
                      type="text"
                      disabled={!canEditReports}
                      value={act.titulo}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditingReport((prev) =>
                          prev
                            ? {
                                ...prev,
                                atividades: prev.atividades.map((item, i) =>
                                  i === idx ? { ...item, titulo: val } : item
                                ),
                              }
                            : null
                        );
                      }}
                      placeholder="Ex.: Visita técnica de acompanhamento"
                      className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs focus:border-[#00609e] focus:outline-none disabled:bg-slate-100"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Data / Período
                    </label>
                    <input
                      type="text"
                      disabled={!canEditReports}
                      value={act.periodo}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditingReport((prev) =>
                          prev
                            ? {
                                ...prev,
                                atividades: prev.atividades.map((item, i) =>
                                  i === idx ? { ...item, periodo: val } : item
                                ),
                              }
                            : null
                        );
                      }}
                      className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs focus:border-[#00609e] focus:outline-none disabled:bg-slate-100"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      Responsável
                    </label>
                    <input
                      type="text"
                      disabled={!canEditReports}
                      value={act.responsavel}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditingReport((prev) =>
                          prev
                            ? {
                                ...prev,
                                atividades: prev.atividades.map((item, i) =>
                                  i === idx ? { ...item, responsavel: val } : item
                                ),
                              }
                            : null
                        );
                      }}
                      className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs focus:border-[#00609e] focus:outline-none disabled:bg-slate-100"
                    />
                  </div>
                  <div className="flex items-end gap-1.5 md:col-span-2">
                    <div className="flex-1">
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                        Status
                      </label>
                      <select
                        disabled={!canEditReports}
                        value={act.status}
                        onChange={(e) => {
                          const val = e.target.value as ActivityItemStatus;
                          setEditingReport((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  atividades: prev.atividades.map((item, i) =>
                                    i === idx ? { ...item, status: val } : item
                                  ),
                                }
                              : null
                          );
                        }}
                        className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus:border-[#00609e] focus:outline-none disabled:bg-slate-100"
                      >
                        <option value="Concluída">Concluída</option>
                        <option value="Em andamento">Em andamento</option>
                        <option value="Pendente">Pendente</option>
                      </select>
                    </div>
                    {canEditReports && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingReport((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  atividades: prev.atividades.filter((_, i) => i !== idx),
                                }
                              : null
                          )
                        }
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                        title="Remover atividade"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="md:col-span-12">
                    <textarea
                      rows={2}
                      disabled={!canEditReports}
                      value={act.descricao}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditingReport((prev) =>
                          prev
                            ? {
                                ...prev,
                                atividades: prev.atividades.map((item, i) =>
                                  i === idx ? { ...item, descricao: val } : item
                                ),
                              }
                            : null
                        );
                      }}
                      placeholder="Detalhamento da atividade realizada..."
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-[#00609e] focus:outline-none disabled:bg-slate-100"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Indicadores e Entregas */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Indicadores e Entregas do Mês ({editingReport.entregas.length})
            </h3>
            {canEditReports && (
              <button
                type="button"
                onClick={() =>
                  setEditingReport((prev) =>
                    prev
                      ? {
                          ...prev,
                          entregas: [
                            ...prev.entregas,
                            {
                              id: generateId('del'),
                              indicador: '',
                              meta: '',
                              entregue: '',
                              observacao: '',
                            },
                          ],
                        }
                      : null
                  )
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-[#00609e] hover:bg-slate-100 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Adicionar entrega
              </button>
            )}
          </div>

          {editingReport.entregas.length === 0 ? (
            <p className="text-xs text-slate-500">
              Nenhuma entrega ou indicador adicional cadastrado.
            </p>
          ) : (
            <div className="space-y-2.5">
              {editingReport.entregas.map((del, idx) => (
                <div
                  key={del.id}
                  className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/50 p-3 md:grid-cols-12"
                >
                  <input
                    type="text"
                    disabled={!canEditReports}
                    value={del.indicador}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditingReport((prev) =>
                        prev
                          ? {
                              ...prev,
                              entregas: prev.entregas.map((item, i) =>
                                i === idx ? { ...item, indicador: val } : item
                              ),
                            }
                          : null
                      );
                    }}
                    placeholder="Indicador / Meta cumprida"
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs md:col-span-4"
                  />
                  <input
                    type="text"
                    disabled={!canEditReports}
                    value={del.meta}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditingReport((prev) =>
                        prev
                          ? {
                              ...prev,
                              entregas: prev.entregas.map((item, i) =>
                                i === idx ? { ...item, meta: val } : item
                              ),
                            }
                          : null
                      );
                    }}
                    placeholder="Previsto"
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs md:col-span-2"
                  />
                  <input
                    type="text"
                    disabled={!canEditReports}
                    value={del.entregue}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditingReport((prev) =>
                        prev
                          ? {
                              ...prev,
                              entregas: prev.entregas.map((item, i) =>
                                i === idx ? { ...item, entregue: val } : item
                              ),
                            }
                          : null
                      );
                    }}
                    placeholder="Entregue"
                    className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs md:col-span-2"
                  />
                  <div className="flex items-center gap-1.5 md:col-span-4">
                    <input
                      type="text"
                      disabled={!canEditReports}
                      value={del.observacao || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditingReport((prev) =>
                          prev
                            ? {
                                ...prev,
                                entregas: prev.entregas.map((item, i) =>
                                  i === idx ? { ...item, observacao: val } : item
                                ),
                              }
                            : null
                        );
                      }}
                      placeholder="Observação"
                      className="h-8 flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs"
                    />
                    {canEditReports && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingReport((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  entregas: prev.entregas.filter((_, i) => i !== idx),
                                }
                              : null
                          )
                        }
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Vínculo Automático com Despesas (financial_expenses) */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                Despesas Vinculadas do Módulo Financeiro
              </h3>
              <p className="text-xs text-slate-500">
                Importe automaticamente as despesas de {formatCompetenciaLabel(editingReport.competencia)} sem redigitar.
              </p>
            </div>
            {canEditReports && (
              <button
                type="button"
                onClick={handleImportMonthExpenses}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#00609e] px-3 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5" />
                Importar Despesas de {formatCompetenciaLabel(editingReport.competencia)}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">Despesas Vinculadas</p>
              <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                {formatCurrencyBR(editorFinancials.linkedTotal)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">Comprovantes Avulsos</p>
              <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                {formatCurrencyBR(editorFinancials.adHocTotal)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">
                {editorFinancials.saldo !== null ? 'Saldo (Repasse − Total)' : 'Total Consolidado'}
              </p>
              <p
                className={`mt-1 font-mono text-base font-bold tabular-nums ${
                  editorFinancials.saldo !== null && editorFinancials.saldo < 0
                    ? 'text-red-700'
                    : 'text-teal-800'
                }`}
              >
                {editorFinancials.saldo !== null
                  ? formatCurrencyBR(editorFinancials.saldo)
                  : formatCurrencyBR(editorFinancials.total)}
              </p>
            </div>
          </div>

          {editorMonthExpenses.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/50 px-4 py-5 text-center text-xs text-slate-500">
              Nenhuma despesa cadastrada para {formatCompetenciaLabel(editingReport.competencia)}.{' '}
              <button
                type="button"
                onClick={() => {
                  setEditingReport(null);
                  setSubTab('despesas');
                }}
                className="font-semibold text-[#00609e] hover:underline cursor-pointer"
              >
                Ir para Despesas do Mês
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="w-10 px-3 py-2 text-center">Vinc.</th>
                    <th className="px-3 py-2">Data</th>
                    <th className="px-3 py-2">Categoria</th>
                    <th className="px-3 py-2">Fornecedor</th>
                    <th className="px-3 py-2">Descrição</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {editorMonthExpenses.map((exp) => {
                    const checked = editingReport.linked_expense_ids.includes(exp.id);
                    return (
                      <tr key={exp.id} className={checked ? 'bg-sky-50/50' : ''}>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            disabled={!canEditReports}
                            checked={checked}
                            onChange={(e) => {
                              const nextIds = e.target.checked
                                ? [...editingReport.linked_expense_ids, exp.id]
                                : editingReport.linked_expense_ids.filter((id) => id !== exp.id);
                              setEditingReport({ ...editingReport, linked_expense_ids: nextIds });
                            }}
                            className="h-4 w-4 accent-[#00609e] cursor-pointer"
                          />
                        </td>
                        <td className="px-3 py-2 font-mono whitespace-nowrap">
                          {formatDateBR(exp.data_lancamento)}
                        </td>
                        <td className="px-3 py-2">{exp.categoria}</td>
                        <td className="px-3 py-2 font-medium text-slate-800">{exp.fornecedor}</td>
                        <td className="px-3 py-2 text-slate-600">{exp.descricao}</td>
                        <td className="px-3 py-2">{exp.status}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {formatCurrencyBR(exp.valor)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Anexos, Comprovantes e Evidências */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">
              Anexos, Comprovantes e Evidências ({editingReport.attachments.length})
            </h3>
            <p className="text-xs text-slate-500">
              Suporta PDF, JPG, PNG, XLSX, XLS, DOC e DOCX (até 10 MB no Storage isolado da unidade).
            </p>
          </div>

          {canUpload && (
            <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 md:grid-cols-12">
              <div className="md:col-span-3">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Categoria
                </label>
                <select
                  value={attCategory}
                  onChange={(e) => setAttCategory(e.target.value as ActivityAttachmentCategory)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs"
                >
                  {ACTIVITY_ATTACHMENT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-4">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Descrição
                </label>
                <input
                  type="text"
                  value={attDesc}
                  onChange={(e) => setAttDesc(e.target.value)}
                  placeholder="Ex.: NF 482 / Foto visita técnica"
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Data</label>
                <input
                  type="date"
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs"
                />
              </div>
              <div className="md:col-span-3">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Valor avulso (R$, opcional)
                </label>
                <input
                  type="text"
                  value={attValorRaw}
                  onChange={(e) => setAttValorRaw(e.target.value)}
                  placeholder="0,00"
                  className="h-8 w-full rounded-md border border-slate-300 bg-white px-2.5 font-mono text-xs"
                />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center md:col-span-12">
                <input
                  ref={attFileRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.doc,.docx"
                  onChange={(e) => setAttFile(e.target.files?.[0] || null)}
                  className="flex-1 text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-50"
                />
                <button
                  type="button"
                  disabled={!attFile || uploadingAtt}
                  onClick={() => void handleUploadAttachment()}
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingAtt ? 'Enviando...' : 'Anexar Arquivo'}
                </button>
              </div>
            </div>
          )}

          {editingReport.attachments.length === 0 ? (
            <p className="text-xs text-slate-500">Nenhum anexo vinculado ainda.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="px-3 py-2">Categoria</th>
                    <th className="px-3 py-2">Descrição / Arquivo</th>
                    <th className="px-3 py-2 whitespace-nowrap">Data</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Valor</th>
                    <th className="px-3 py-2 text-right whitespace-nowrap">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {editingReport.attachments.map((att) => {
                    const isImg =
                      att.file_type.startsWith('image/') ||
                      /\.(png|jpg|jpeg)$/i.test(att.file_name);
                    const isSheet = /\.(xlsx|xls)$/i.test(att.file_name);
                    return (
                      <tr key={att.id}>
                        <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap">
                          {att.categoria}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            {isImg ? (
                              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#00609e]" />
                            ) : isSheet ? (
                              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                            ) : (
                              <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                            )}
                            <div>
                              <p className="font-medium text-slate-900">{att.descricao}</p>
                              <p className="text-[11px] text-slate-500">
                                {att.file_name} · {formatFileSizeBR(att.file_size)}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono whitespace-nowrap">
                          {att.data ? formatDateBR(att.data) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                          {att.valor && att.valor > 0 ? formatCurrencyBR(att.valor) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canDownload && (
                              <button
                                type="button"
                                onClick={() => {
                                  const snap = buildReportSnapshotFromEditor();
                                  if (snap) void handleDownloadAttachment(snap, att);
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                <Download className="h-3 w-3" />
                                Baixar
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => void handleRemoveAttachment(att)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                                title="Remover anexo"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Pendências, Recomendações e Ações de Status */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <h3 className="font-display text-sm font-bold text-slate-900">
            Pendências, Recomendações e Próximos Passos
          </h3>
          <textarea
            rows={4}
            disabled={!canEditReports}
            value={editingReport.recomendacoes}
            onChange={(e) =>
              setEditingReport((prev) =>
                prev ? { ...prev, recomendacoes: e.target.value } : null
              )
            }
            placeholder="Liste pendências operacionais, recomendações técnicas e plano de ação para o próximo mês..."
            className="w-full rounded-lg border border-slate-300 p-3 text-xs leading-relaxed text-slate-900 focus:border-[#00609e] focus:outline-none disabled:bg-slate-50"
          />

          {canEditReports && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <div className="text-xs text-slate-500">
                {editingReport.previousDeliveredAt
                  ? `Entregue em ${formatTimestampSaoPaulo(editingReport.previousDeliveredAt)} por ${editingReport.previousDeliveredByNome || 'Usuário'}.`
                  : 'Escolha a ação desejada para gravar na nuvem e registrar na auditoria.'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingReport}
                  onClick={() => void handleSaveReport('rascunho')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  Salvar Rascunho
                </button>
                <button
                  type="button"
                  disabled={savingReport}
                  onClick={() => void handleSaveReport('finalizado')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Finalizar / Pronto
                </button>
                <button
                  type="button"
                  disabled={savingReport}
                  onClick={() => void handleSaveReport('entregue')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  Marcar como Entregue
                </button>
              </div>
            </div>
          )}
        </div>

        {previewReport && (
          <ActivityReportPrintModal
            report={previewReport}
            linkedExpenses={expenses.filter((e) =>
              previewReport.linked_expense_ids.includes(e.id)
            )}
            canDownload={canDownload}
            isExportingPdf={exportingPdfId === previewReport.id}
            onClose={() => setPreviewReport(null)}
            onExportPdf={(thumbs) => handleExportPdf(previewReport, thumbs)}
          />
        )}
      </div>
    );
  }

  // --- MODO LISTAGEM (RELATÓRIOS / DESPESAS) ---
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Relatório de Atividades e Reembolsos
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Registro mensal das visitas aos clientes, pautas e ações realizadas, junto às solicitações de reembolso com comprovantes arquivados no Google Drive.
          </p>
        </div>
        <div className="text-xs text-slate-500 whitespace-nowrap">
          <span>{db.unidade.nome}</span>
          <span className="mx-1.5" aria-hidden="true">
            ·
          </span>
          <span>{db.unidade.gestora}</span>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setSubTab('relatorios')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer ${
              subTab === 'relatorios'
                ? 'bg-[#00609e] text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Relatório de Atividades ({reports.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('reembolso')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer ${
              subTab === 'reembolso'
                ? 'bg-[#00609e] text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            Solicitação de Reembolso ({reimbursements.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('despesas')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors cursor-pointer ${
              subTab === 'despesas'
                ? 'bg-[#00609e] text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Despesas da Unidade ({expenses.length})
          </button>
        </div>

        {subTab === 'relatorios' && canEditReports && (
          <button
            type="button"
            onClick={startNewReport}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Relatório Mensal
          </button>
        )}

        {subTab === 'despesas' && canEditExpenses && (
          <button
            type="button"
            onClick={() => {
              if (showExpenseForm && !editingExpense) {
                setShowExpenseForm(false);
              } else {
                resetExpenseForm();
                setShowExpenseForm(true);
              }
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Lançar Despesa
          </button>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-xs text-slate-500">
          Carregando relatórios, reembolsos e despesas desta unidade...
        </div>
      ) : subTab === 'reembolso' ? (
        <ReimbursementTab
          db={db}
          institutionId={institutionId}
          unitId={unitId}
          portalUser={portalUser}
          canEdit={canEditReports}
          canUpload={canUpload}
          canDownload={canDownload}
          canDelete={canDelete}
          requests={reimbursements}
          onRequestsChange={setReimbursements}
          onNotify={notify}
        />
      ) : subTab === 'relatorios' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'todos', label: 'Todos' },
                { id: 'rascunho', label: 'Rascunho' },
                { id: 'finalizado', label: 'Finalizado / Pronto' },
                { id: 'entregue', label: 'Entregue' },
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

          {filteredReports.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
              <ClipboardList className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-3 text-sm font-semibold text-slate-800">
                Nenhum relatório mensal cadastrado ainda
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Crie o relatório da competência para consolidar atividades, despesas e comprovantes em PDF.
              </p>
              {canEditReports && (
                <button
                  type="button"
                  onClick={startNewReport}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Criar primeiro relatório
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {filteredReports.map((rep) => {
                const linkedExps = expenses.filter((e) => rep.linked_expense_ids.includes(e.id));
                const linkedSum = linkedExps.reduce((acc, e) => acc + e.valor, 0);
                const attSum = rep.attachments.reduce((acc, a) => acc + Number(a.valor || 0), 0);
                return (
                  <div
                    key={rep.id}
                    className="rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300"
                  >
                    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-800">
                            <Calendar className="h-3.5 w-3.5 text-[#00609e]" />
                            {formatCompetenciaLabel(rep.competencia)}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span
                            className={`inline-flex items-center gap-1.5 font-semibold ${getStatusColorClass(
                              rep.status
                            )}`}
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${getStatusDotClass(rep.status)}`}
                            />
                            {REPORT_STATUS_LABELS[rep.status]}
                          </span>
                          {rep.delivered_at && (
                            <>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-slate-500">
                                Entregue em {formatTimestampSaoPaulo(rep.delivered_at)}
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="font-display text-base font-bold text-slate-900">
                          {rep.titulo}
                        </h3>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                          <span>{rep.atividades.length} atividade(s)</span>
                          <span>{linkedExps.length} despesa(s) vinculada(s)</span>
                          <span className="inline-flex items-center gap-1">
                            <Paperclip className="h-3 w-3" />
                            {rep.attachments.length} anexo(s)
                          </span>
                          <span className="font-mono font-semibold text-slate-800">
                            Total financeiro: {formatCurrencyBR(linkedSum + attSum)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewReport(rep)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Prévia
                        </button>
                        {canDownload && (
                          <button
                            type="button"
                            disabled={exportingPdfId === rep.id}
                            onClick={() => void handleExportPdf(rep)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#00609e]/30 bg-sky-50 px-2.5 text-xs font-semibold text-[#00609e] hover:bg-sky-100 disabled:opacity-50 cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" />
                            {exportingPdfId === rep.id ? 'Gerando...' : 'PDF'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => startEditReport(rep)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#00609e] px-3 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          {canEditReports ? 'Editar' : 'Abrir'}
                        </button>
                        {canDelete &&
                          (confirmDeleteReportId === rep.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteReport(rep)}
                                className="h-8 rounded-lg bg-red-600 px-2.5 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteReportId(null)}
                                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-600 cursor-pointer"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteReportId(rep.id)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                              title="Excluir relatório"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Aba Despesas do Mês (financial_expenses) */
        <div className="space-y-4">
          {showExpenseForm && canEditExpenses && (
            <form
              onSubmit={(e) => void handleSaveExpense(e)}
              className="rounded-xl border border-[#00609e]/30 bg-white p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  {editingExpense ? 'Editar Despesa Financeira' : 'Nova Despesa da Unidade'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setShowExpenseForm(false);
                    resetExpenseForm();
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Competência
                  </label>
                  <input
                    type="month"
                    required
                    value={expComp}
                    onChange={(e) => setExpComp(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">Data</label>
                  <input
                    type="date"
                    required
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div className="md:col-span-4">
                  <label className="mb-1 block text-xs font-medium text-slate-700">Categoria</label>
                  <select
                    value={expCategory}
                    onChange={(e) => setExpCategory(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Valor (R$)
                  </label>
                  <input
                    type="text"
                    required
                    value={expValorRaw}
                    onChange={(e) => setExpValorRaw(e.target.value)}
                    placeholder="0,00"
                    className="h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">Status</label>
                  <select
                    value={expStatus}
                    onChange={(e) => setExpStatus(e.target.value as FinancialExpenseStatus)}
                    className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  >
                    {(Object.keys(EXPENSE_STATUS_LABELS) as FinancialExpenseStatus[]).map((s) => (
                      <option key={s} value={s}>
                        {EXPENSE_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-4">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Fornecedor / Favorecido
                  </label>
                  <input
                    type="text"
                    required
                    value={expVendor}
                    onChange={(e) => setExpVendor(e.target.value)}
                    placeholder="Nome do fornecedor"
                    className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div className="md:col-span-5">
                  <label className="mb-1 block text-xs font-medium text-slate-700">Descrição</label>
                  <input
                    type="text"
                    required
                    value={expDesc}
                    onChange={(e) => setExpDesc(e.target.value)}
                    placeholder="Ex.: Fornecimento de materiais hospitalares"
                    className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Nº Documento / NF
                  </label>
                  <input
                    type="text"
                    value={expDocNum}
                    onChange={(e) => setExpDocNum(e.target.value)}
                    placeholder="Opcional"
                    className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div className="md:col-span-6">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Observações
                  </label>
                  <input
                    type="text"
                    value={expObs}
                    onChange={(e) => setExpObs(e.target.value)}
                    placeholder="Opcional"
                    className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div className="md:col-span-6">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Comprovante / NF (PDF, JPG, PNG, XLSX)
                  </label>
                  <input
                    ref={expFileRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.doc,.docx"
                    onChange={(e) => setExpFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-slate-600 file:mr-2 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-medium"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={savingExpense}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004b7d] disabled:opacity-50 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingExpense ? 'Salvando...' : editingExpense ? 'Atualizar Despesa' : 'Salvar Despesa'}
                </button>
              </div>
            </form>
          )}

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Total de Despesas (Ativas)</p>
              <p className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                {formatCurrencyBR(expenseTotals.total)}
              </p>
              <p className="mt-1 text-xs text-slate-500">{expenseTotals.count} lançamento(s)</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Pagas</p>
              <p className="mt-1.5 font-mono text-xl font-bold text-emerald-700 tabular-nums">
                {formatCurrencyBR(expenseTotals.pagas)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Pendentes / Previstas</p>
              <p className="mt-1.5 font-mono text-xl font-bold text-amber-700 tabular-nums">
                {formatCurrencyBR(expenseTotals.pendentes)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Competência:</span>
            <select
              value={expenseCompFilter}
              onChange={(e) => setExpenseCompFilter(e.target.value)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
            >
              <option value="todas">Todas as competências</option>
              {availableExpenseComps.map((c) => (
                <option key={c} value={c}>
                  {formatCompetenciaLabel(c)}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white">
            {filteredExpenses.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                Nenhuma despesa financeira lançada para esta unidade/competência.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                      <th className="px-4 py-3 whitespace-nowrap">Competência</th>
                      <th className="px-4 py-3 whitespace-nowrap">Data</th>
                      <th className="px-4 py-3">Categoria</th>
                      <th className="px-4 py-3">Fornecedor / Descrição</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">Valor</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {filteredExpenses.map((exp) => (
                      <tr key={exp.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-mono whitespace-nowrap">
                          {formatCompetenciaLabel(exp.competencia)}
                        </td>
                        <td className="px-4 py-3 font-mono whitespace-nowrap text-slate-600">
                          {formatDateBR(exp.data_lancamento)}
                        </td>
                        <td className="px-4 py-3 text-slate-700">{exp.categoria}</td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{exp.fornecedor}</p>
                          <p className="text-[11px] text-slate-500">
                            {exp.descricao}
                            {exp.numero_documento ? ` · Doc: ${exp.numero_documento}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-700">{exp.status}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {formatCurrencyBR(exp.valor)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {exp.file_name && canDownload && portalUser && (
                              <button
                                type="button"
                                onClick={() =>
                                  void downloadExpenseAttachment({
                                    expense: exp,
                                    actor: portalUser,
                                    unitNome: db.unidade.nome,
                                  }).catch((err) =>
                                    notify(
                                      err instanceof Error
                                        ? err.message
                                        : 'Erro ao baixar comprovante.'
                                    )
                                  )
                                }
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-[#00609e] hover:bg-sky-50 cursor-pointer"
                                title={exp.file_name}
                              >
                                <Download className="h-3 w-3" />
                              </button>
                            )}
                            {canEditExpenses && (
                              <button
                                type="button"
                                onClick={() => openEditExpense(exp)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                                title="Editar despesa"
                              >
                                <Edit3 className="h-3 w-3" />
                              </button>
                            )}
                            {canDelete &&
                              (confirmDeleteExpenseId === exp.id ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteExpense(exp)}
                                  className="h-7 rounded-md bg-red-600 px-2 text-[11px] font-semibold text-white cursor-pointer"
                                >
                                  Confirmar
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteExpenseId(exp.id)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                                  title="Excluir despesa"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {previewReport && (
        <ActivityReportPrintModal
          report={previewReport}
          linkedExpenses={expenses.filter((e) => previewReport.linked_expense_ids.includes(e.id))}
          canDownload={canDownload}
          isExportingPdf={exportingPdfId === previewReport.id}
          onClose={() => setPreviewReport(null)}
          onExportPdf={(thumbs) => handleExportPdf(previewReport, thumbs)}
        />
      )}
    </div>
  );
};
