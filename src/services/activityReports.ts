import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  deleteObject,
  getBlob,
  getDownloadURL,
  ref,
  uploadBytes,
} from 'firebase/storage';
import { db, storage } from '../firebase';
import {
  ActivityAttachmentCategory,
  ActivityDeliverable,
  ActivityItem,
  ActivityReport,
  ActivityReportAttachment,
  ActivityReportStatus,
  DashboardDatabase,
  FinancialExpense,
  FinancialExpenseStatus,
  InstitutionFileAttachment,
  PortalUser,
} from '../types/dashboard';
import { generateId } from '../utils/temporal';
import { firestoreTimestampToIso, recordAuditEvent } from './auditLogs';
import { sanitizeFileName } from './institutionFiles';

const MAX_STORAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_FIRESTORE_FALLBACK_BYTES = 5 * 1024 * 1024; // 5 MB
const CHUNK_SIZE_CHARS = 550_000;

const ALLOWED_REPORT_EXTENSIONS = [
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.xlsx',
  '.xls',
  '.doc',
  '.docx',
];

const ALLOWED_REPORT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

export const EXPENSE_CATEGORIES = [
  'Pessoal / Equipe Técnica',
  'Serviços Terceirizados',
  'Materiais e Insumos',
  'Medicamentos',
  'Manutenção e Infraestrutura',
  'TI / Sistemas / Telecom',
  'Despesas Administrativas',
  'Logística / Deslocamento',
  'Outros',
];

export const ACTIVITY_ATTACHMENT_CATEGORIES: ActivityAttachmentCategory[] = [
  'Comprovante de Despesa',
  'Nota Fiscal',
  'Evidência de Atividade',
  'Outros',
];

export const REPORT_STATUS_LABELS: Record<ActivityReportStatus, string> = {
  rascunho: 'Rascunho',
  finalizado: 'Finalizado / Pronto para Entrega',
  entregue: 'Entregue',
};

export const EXPENSE_STATUS_LABELS: Record<FinancialExpenseStatus, string> = {
  Prevista: 'Prevista',
  Paga: 'Paga',
  Pendente: 'Pendente',
  Cancelada: 'Cancelada',
};

export function slugifyInstitutionId(gestoraNome?: string | null): string {
  const raw = (gestoraNome || '').trim();
  if (!raw) return 'hemera-gestao';
  const slug = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  return slug || 'hemera-gestao';
}

export function resolveInstitutionIdForUnit(unitDb: DashboardDatabase): string {
  if (unitDb.unidade.institution_id && unitDb.unidade.institution_id.trim()) {
    return unitDb.unidade.institution_id.trim();
  }
  return slugifyInstitutionId(unitDb.unidade.gestora);
}

export function getCurrentCompetencia(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date());
    const year = parts.find((p) => p.type === 'year')?.value || String(new Date().getFullYear());
    const month =
      parts.find((p) => p.type === 'month')?.value ||
      String(new Date().getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  } catch {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
}

export function formatCompetenciaLabel(competencia: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec((competencia || '').trim());
  if (!match) return competencia || '—';
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const monthName = MONTH_NAMES_PT[monthIdx] || match[2];
  return `${monthName}/${year}`;
}

export function buildDefaultReportTitle(unitNome: string, competencia: string): string {
  return `Relatório Mensal de Atividades — ${unitNome} — ${formatCompetenciaLabel(competencia)}`;
}

export function validateReportAttachmentFile(file: File): string | null {
  if (file.size === 0) {
    return 'O arquivo selecionado está vazio.';
  }
  if (file.size > MAX_STORAGE_BYTES) {
    return 'O arquivo excede o limite máximo permitido de 10 MB.';
  }
  const lower = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_REPORT_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const hasAllowedMime = !file.type || ALLOWED_REPORT_MIME_TYPES.has(file.type);
  if (!hasAllowedExt && !hasAllowedMime) {
    return 'Formato não suportado. Envie arquivos PDF, JPG, PNG, XLSX, XLS, DOC ou DOCX.';
  }
  return null;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Falha ao ler arquivo para envio.'));
    reader.readAsDataURL(file);
  });
}

function base64ToBlob(base64: string, contentType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: contentType || 'application/octet-stream' });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao carregar imagem.'));
    reader.readAsDataURL(blob);
  });
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function cleanId(prefix: string): string {
  return generateId(prefix).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

function isImageAttachment(mime?: string, fileName?: string): boolean {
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

// --- Mappers ---

function mapExpenseDoc(id: string, data: Record<string, unknown>): FinancialExpense {
  return {
    id,
    institution_id: String(data.institution_id || ''),
    unit_id: String(data.unit_id || ''),
    competencia: String(data.competencia || ''),
    data_lancamento: String(data.data_lancamento || ''),
    categoria: String(data.categoria || ''),
    fornecedor: String(data.fornecedor || ''),
    descricao: String(data.descricao || ''),
    numero_documento: data.numero_documento ? String(data.numero_documento) : undefined,
    valor: Number(data.valor || 0),
    status: (String(data.status || 'Pendente') as FinancialExpenseStatus),
    observacoes: data.observacoes ? String(data.observacoes) : undefined,
    file_name: data.file_name ? String(data.file_name) : undefined,
    file_type: data.file_type ? String(data.file_type) : undefined,
    file_size: typeof data.file_size === 'number' ? data.file_size : undefined,
    storage_path: data.storage_path ? String(data.storage_path) : undefined,
    storage_mode:
      data.storage_mode === 'storage' || data.storage_mode === 'firestore'
        ? data.storage_mode
        : undefined,
    file_parts: typeof data.file_parts === 'number' ? data.file_parts : undefined,
    created_by_uid: String(data.created_by_uid || ''),
    created_by_nome: String(data.created_by_nome || ''),
    created_at: firestoreTimestampToIso(data.created_at) || new Date().toISOString(),
    updated_at: firestoreTimestampToIso(data.updated_at) || new Date().toISOString(),
  };
}

function mapReportDoc(id: string, data: Record<string, unknown>): ActivityReport {
  return {
    id,
    institution_id: String(data.institution_id || ''),
    unit_id: String(data.unit_id || ''),
    unit_nome: String(data.unit_nome || ''),
    gestora_nome: String(data.gestora_nome || ''),
    municipio: String(data.municipio || ''),
    competencia: String(data.competencia || ''),
    titulo: String(data.titulo || ''),
    contrato_referencia: data.contrato_referencia ? String(data.contrato_referencia) : undefined,
    repasse_previsto:
      typeof data.repasse_previsto === 'number' ? data.repasse_previsto : null,
    responsavel_tecnico: String(data.responsavel_tecnico || ''),
    resumo_executivo: String(data.resumo_executivo || ''),
    atividades: Array.isArray(data.atividades) ? (data.atividades as ActivityItem[]) : [],
    entregas: Array.isArray(data.entregas) ? (data.entregas as ActivityDeliverable[]) : [],
    recomendacoes: String(data.recomendacoes || ''),
    linked_expense_ids: Array.isArray(data.linked_expense_ids)
      ? (data.linked_expense_ids.map((x) => String(x)).filter(Boolean))
      : [],
    attachments: Array.isArray(data.attachments)
      ? (data.attachments as ActivityReportAttachment[])
      : [],
    status: (String(data.status || 'rascunho') as ActivityReportStatus),
    delivered_at: firestoreTimestampToIso(data.delivered_at),
    delivered_by_uid: data.delivered_by_uid ? String(data.delivered_by_uid) : null,
    delivered_by_nome: data.delivered_by_nome ? String(data.delivered_by_nome) : null,
    created_by_uid: String(data.created_by_uid || ''),
    created_by_nome: String(data.created_by_nome || ''),
    created_at: firestoreTimestampToIso(data.created_at) || new Date().toISOString(),
    updated_at: firestoreTimestampToIso(data.updated_at) || new Date().toISOString(),
  };
}

// --- Despesas Financeiras (institutions/{instId}/units/{unitId}/financial_expenses) ---

function expensesColRef(institutionId: string, unitId: string) {
  return collection(db, 'institutions', institutionId, 'units', unitId, 'financial_expenses');
}

function reportsColRef(institutionId: string, unitId: string) {
  return collection(db, 'institutions', institutionId, 'units', unitId, 'activity_reports');
}

export async function listUnitFinancialExpenses(
  institutionId: string,
  unitId: string
): Promise<FinancialExpense[]> {
  const snap = await getDocs(
    query(
      expensesColRef(institutionId, unitId),
      where('institution_id', '==', institutionId),
      where('unit_id', '==', unitId),
      limit(500)
    )
  );
  return snap.docs
    .map((d) => mapExpenseDoc(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => (b.data_lancamento || '').localeCompare(a.data_lancamento || ''));
}

async function uploadExpenseFile(params: {
  institutionId: string;
  unitId: string;
  expenseId: string;
  competencia: string;
  file: File;
  actorUid: string;
  skipCleanup?: boolean;
}): Promise<InstitutionFileAttachment> {
  const err = validateReportAttachmentFile(params.file);
  if (err) throw new Error(err);

  const safeName = sanitizeFileName(params.file.name);
  const storagePath = `institutions/${params.institutionId}/units/${params.unitId}/activity_reports/${params.competencia}/exp_${params.expenseId}_${safeName}`;

  try {
    await uploadBytes(ref(storage, storagePath), params.file, {
      contentType: params.file.type || 'application/octet-stream',
      customMetadata: {
        institution_id: params.institutionId,
        unit_id: params.unitId,
        uploaded_by: params.actorUid,
      },
    });
    return {
      file_name: safeName,
      file_type: params.file.type || 'application/octet-stream',
      file_size: params.file.size,
      storage_path: storagePath,
      storage_mode: 'storage',
      file_parts: 0,
    };
  } catch {
    if (params.file.size > MAX_FIRESTORE_FALLBACK_BYTES) {
      throw new Error(
        'O Storage não está disponível para arquivos acima de 5 MB. Publique storage.rules ou envie um arquivo menor.'
      );
    }
    const base64 = await readFileAsBase64(params.file);
    const totalParts = Math.max(1, Math.ceil(base64.length / CHUNK_SIZE_CHARS));
    const partsCol = collection(
      db,
      'institutions',
      params.institutionId,
      'units',
      params.unitId,
      'financial_expenses',
      params.expenseId,
      'arquivo_partes'
    );
    const batch = writeBatch(db);
    if (!params.skipCleanup) {
      try {
        const oldParts = await getDocs(query(partsCol, where('ordem', '>=', 1), limit(30)));
        oldParts.docs.forEach((d) => batch.delete(d.ref));
      } catch (cleanupErr) {
        console.warn('Não foi possível limpar partes anteriores do comprovante; prosseguindo com gravação.', cleanupErr);
      }
    }
    for (let i = 0; i < totalParts; i += 1) {
      const partId = `parte_${String(i + 1).padStart(3, '0')}`;
      batch.set(doc(partsCol, partId), {
        id: partId,
        ordem: i + 1,
        conteudo: base64.slice(i * CHUNK_SIZE_CHARS, (i + 1) * CHUNK_SIZE_CHARS),
        createdBy: params.actorUid,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return {
      file_name: safeName,
      file_type: params.file.type || 'application/octet-stream',
      file_size: params.file.size,
      storage_path: storagePath,
      storage_mode: 'firestore',
      file_parts: totalParts,
    };
  }
}

export async function saveFinancialExpense(params: {
  institutionId: string;
  unitId: string;
  unitNome: string;
  actor: PortalUser;
  existing?: FinancialExpense | null;
  competencia: string;
  data_lancamento: string;
  categoria: string;
  fornecedor: string;
  descricao: string;
  numero_documento?: string;
  valor: number;
  status: FinancialExpenseStatus;
  observacoes?: string;
  file?: File | null;
}): Promise<FinancialExpense> {
  const isNew = !params.existing;
  const expenseId = params.existing?.id || cleanId('exp');
  const docRef = doc(expensesColRef(params.institutionId, params.unitId), expenseId);

  let fileMeta: InstitutionFileAttachment = params.existing
    ? {
        file_name: params.existing.file_name,
        file_type: params.existing.file_type,
        file_size: params.existing.file_size,
        storage_path: params.existing.storage_path,
        storage_mode: params.existing.storage_mode,
        file_parts: params.existing.file_parts,
      }
    : {};

  if (params.file) {
    fileMeta = await uploadExpenseFile({
      institutionId: params.institutionId,
      unitId: params.unitId,
      expenseId,
      competencia: params.competencia,
      file: params.file,
      actorUid: params.actor.uid,
      skipCleanup: isNew,
    });
  }

  const payload: Record<string, unknown> = {
    id: expenseId,
    institution_id: params.institutionId,
    unit_id: params.unitId,
    competencia: params.competencia.trim(),
    data_lancamento: params.data_lancamento.trim(),
    categoria: params.categoria.trim().slice(0, 120),
    fornecedor: params.fornecedor.trim().slice(0, 200),
    descricao: params.descricao.trim().slice(0, 500),
    numero_documento: (params.numero_documento || '').trim().slice(0, 80),
    valor: Math.max(0, Number(params.valor) || 0),
    status: params.status,
    observacoes: (params.observacoes || '').trim().slice(0, 1500),
    updated_at: serverTimestamp(),
  };

  if (fileMeta.file_name) payload.file_name = fileMeta.file_name;
  if (fileMeta.file_type) payload.file_type = fileMeta.file_type;
  if (typeof fileMeta.file_size === 'number') payload.file_size = fileMeta.file_size;
  if (fileMeta.storage_path) payload.storage_path = fileMeta.storage_path;
  if (fileMeta.storage_mode) payload.storage_mode = fileMeta.storage_mode;
  if (typeof fileMeta.file_parts === 'number') payload.file_parts = fileMeta.file_parts;

  if (isNew) {
    payload.created_by_uid = params.actor.uid;
    payload.created_by_nome = params.actor.nome;
    payload.created_at = serverTimestamp();
    await setDoc(docRef, payload);
  } else {
    await setDoc(docRef, payload, { merge: true });
  }

  await recordAuditEvent({
    actor: params.actor,
    event_type: isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: params.unitNome,
    target_entity: 'financial_expense',
    target_id: expenseId,
    institution_id: params.institutionId,
    action_summary: `${isNew ? 'Lançamento' : 'Edição'} de despesa "${params.descricao.slice(0, 60)}" (${params.competencia}) — R$ ${Number(params.valor).toFixed(2)}.`,
  });

  if (params.file) {
    await recordAuditEvent({
      actor: params.actor,
      event_type: 'FILE_UPLOAD',
      target_project_or_unit: params.unitNome,
      target_entity: 'financial_expense_comprovante',
      target_id: expenseId,
      institution_id: params.institutionId,
      action_summary: `Upload de comprovante "${fileMeta.file_name}" para despesa ${expenseId}.`,
    });
  }

  const saved = await getDoc(docRef);
  return mapExpenseDoc(saved.id, (saved.data() || {}) as Record<string, unknown>);
}

export async function downloadExpenseAttachment(params: {
  expense: FinancialExpense;
  actor: PortalUser;
  unitNome: string;
}): Promise<void> {
  const { expense } = params;
  if (!expense.file_name) throw new Error('Esta despesa não possui comprovante anexado.');
  const fileName = expense.file_name;
  const mimeType = expense.file_type || 'application/octet-stream';

  if (expense.storage_mode === 'storage' && expense.storage_path) {
    const sRef = ref(storage, expense.storage_path);
    try {
      const blob = await getBlob(sRef);
      triggerBrowserDownload(blob, fileName);
    } catch {
      const url = await getDownloadURL(sRef);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  } else {
    const partsRef = collection(
      db,
      'institutions',
      expense.institution_id,
      'units',
      expense.unit_id,
      'financial_expenses',
      expense.id,
      'arquivo_partes'
    );
    const snap = await getDocs(query(partsRef, where('ordem', '>=', 1), orderBy('ordem', 'asc'), limit(30)));
    if (snap.empty) throw new Error('Comprovante não encontrado na base.');
    const base64 = snap.docs.map((d) => String(d.data().conteudo || '')).join('');
    triggerBrowserDownload(base64ToBlob(base64, mimeType), fileName);
  }

  await recordAuditEvent({
    actor: params.actor,
    event_type: 'FILE_DOWNLOAD',
    target_project_or_unit: params.unitNome,
    target_entity: 'financial_expense_comprovante',
    target_id: expense.id,
    institution_id: expense.institution_id,
    action_summary: `Download de comprovante "${fileName}" da despesa ${expense.id}.`,
  });
}

export async function deleteFinancialExpense(params: {
  expense: FinancialExpense;
  actor: PortalUser;
  unitNome: string;
}): Promise<void> {
  const { expense } = params;
  if (expense.storage_mode === 'storage' && expense.storage_path) {
    try {
      await deleteObject(ref(storage, expense.storage_path));
    } catch {
      // Ignore if missing
    }
  }
  try {
    const partsRef = collection(
      db,
      'institutions',
      expense.institution_id,
      'units',
      expense.unit_id,
      'financial_expenses',
      expense.id,
      'arquivo_partes'
    );
    const snap = await getDocs(query(partsRef, where('ordem', '>=', 1), limit(30)));
    for (const d of snap.docs) {
      await deleteDoc(d.ref);
    }
  } catch {
    // Ignore
  }
  await deleteDoc(doc(expensesColRef(expense.institution_id, expense.unit_id), expense.id));

  await recordAuditEvent({
    actor: params.actor,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: params.unitNome,
    target_entity: 'financial_expense',
    target_id: expense.id,
    institution_id: expense.institution_id,
    action_summary: `Exclusão de despesa "${expense.descricao}" (${expense.competencia}).`,
  });
}

// --- Relatórios Mensais de Atividades ---

export async function listUnitActivityReports(
  institutionId: string,
  unitId: string
): Promise<ActivityReport[]> {
  const snap = await getDocs(
    query(
      reportsColRef(institutionId, unitId),
      where('institution_id', '==', institutionId),
      where('unit_id', '==', unitId),
      limit(120)
    )
  );
  return snap.docs
    .map((d) => mapReportDoc(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => (b.competencia || '').localeCompare(a.competencia || ''));
}

export async function uploadActivityReportAttachment(params: {
  institutionId: string;
  unitId: string;
  unitNome: string;
  reportId: string;
  competencia: string;
  file: File;
  categoria: ActivityAttachmentCategory;
  descricao: string;
  data: string;
  valor?: number | null;
  actor: PortalUser;
}): Promise<ActivityReportAttachment> {
  const validationError = validateReportAttachmentFile(params.file);
  if (validationError) throw new Error(validationError);

  const attId = cleanId('att');
  const safeName = sanitizeFileName(params.file.name);
  const storagePath = `institutions/${params.institutionId}/units/${params.unitId}/activity_reports/${params.competencia}/${attId}_${safeName}`;

  let storageMode: 'storage' | 'firestore' = 'storage';
  let fileParts = 0;

  try {
    await uploadBytes(ref(storage, storagePath), params.file, {
      contentType: params.file.type || 'application/octet-stream',
      customMetadata: {
        institution_id: params.institutionId,
        unit_id: params.unitId,
        report_id: params.reportId,
        competencia: params.competencia,
        uploaded_by: params.actor.uid,
      },
    });
  } catch (storageErr) {
    console.warn(
      'Firebase Storage indisponível para relatório; usando fallback isolado no Firestore.',
      storageErr
    );
    if (params.file.size > MAX_FIRESTORE_FALLBACK_BYTES) {
      throw new Error(
        'O Storage ainda não está habilitado para arquivos acima de 5 MB. Publique storage.rules no Firebase Console ou envie um arquivo menor que 5 MB.'
      );
    }
    const base64 = await readFileAsBase64(params.file);
    fileParts = Math.max(1, Math.ceil(base64.length / CHUNK_SIZE_CHARS));
    storageMode = 'firestore';

    const partsCol = collection(
      db,
      'institutions',
      params.institutionId,
      'units',
      params.unitId,
      'activity_reports',
      params.reportId,
      'attachments',
      attId,
      'partes'
    );
    const batch = writeBatch(db);
    for (let i = 0; i < fileParts; i += 1) {
      const partId = `parte_${String(i + 1).padStart(3, '0')}`;
      batch.set(doc(partsCol, partId), {
        id: partId,
        ordem: i + 1,
        conteudo: base64.slice(i * CHUNK_SIZE_CHARS, (i + 1) * CHUNK_SIZE_CHARS),
        createdBy: params.actor.uid,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }

  const att: ActivityReportAttachment = {
    id: attId,
    categoria: params.categoria,
    descricao: params.descricao.trim().slice(0, 300) || safeName,
    data: params.data.trim(),
    valor: typeof params.valor === 'number' && !Number.isNaN(params.valor) ? Math.max(0, params.valor) : null,
    file_name: safeName,
    file_type: params.file.type || 'application/octet-stream',
    file_size: params.file.size,
    storage_path: storagePath,
    storage_mode: storageMode,
    file_parts: fileParts,
    uploaded_by_uid: params.actor.uid,
    uploaded_by_nome: params.actor.nome,
    uploaded_at: new Date().toISOString(),
  };

  await recordAuditEvent({
    actor: params.actor,
    event_type: 'FILE_UPLOAD',
    target_project_or_unit: params.unitNome,
    target_entity: 'activity_report_attachment',
    target_id: `${params.reportId}/${attId}`,
    institution_id: params.institutionId,
    action_summary: `Upload de anexo (${params.categoria}) "${safeName}" no relatório ${params.competencia}.`,
    metadata: {
      competencia: params.competencia,
      categoria: params.categoria,
      storage_mode: storageMode,
    },
  });

  return att;
}

async function fetchAttachmentBlob(
  report: Pick<ActivityReport, 'institution_id' | 'unit_id' | 'id'>,
  att: ActivityReportAttachment
): Promise<Blob> {
  const mimeType = att.file_type || 'application/octet-stream';
  if (att.storage_mode === 'storage' && att.storage_path) {
    return await getBlob(ref(storage, att.storage_path));
  }
  const partsRef = collection(
    db,
    'institutions',
    report.institution_id,
    'units',
    report.unit_id,
    'activity_reports',
    report.id,
    'attachments',
    att.id,
    'partes'
  );
  const snap = await getDocs(query(partsRef, where('ordem', '>=', 1), orderBy('ordem', 'asc'), limit(30)));
  if (snap.empty) {
    throw new Error('Conteúdo do anexo não encontrado.');
  }
  const base64 = snap.docs.map((d) => String(d.data().conteudo || '')).join('');
  return base64ToBlob(base64, mimeType);
}

export async function downloadActivityReportAttachment(params: {
  report: Pick<ActivityReport, 'institution_id' | 'unit_id' | 'id' | 'competencia' | 'unit_nome'>;
  attachment: ActivityReportAttachment;
  actor: PortalUser;
}): Promise<void> {
  const { report, attachment } = params;
  try {
    const blob = await fetchAttachmentBlob(report, attachment);
    triggerBrowserDownload(blob, attachment.file_name);
  } catch (err) {
    if (attachment.storage_mode === 'storage' && attachment.storage_path) {
      const url = await getDownloadURL(ref(storage, attachment.storage_path));
      const a = document.createElement('a');
      a.href = url;
      a.download = attachment.file_name;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } else {
      throw err;
    }
  }

  await recordAuditEvent({
    actor: params.actor,
    event_type: 'FILE_DOWNLOAD',
    target_project_or_unit: report.unit_nome,
    target_entity: 'activity_report_attachment',
    target_id: `${report.id}/${attachment.id}`,
    institution_id: report.institution_id,
    action_summary: `Download de anexo "${attachment.file_name}" do relatório ${report.competencia}.`,
  });
}

export async function loadAttachmentPreviewDataUrl(
  report: Pick<ActivityReport, 'institution_id' | 'unit_id' | 'id'>,
  att: ActivityReportAttachment
): Promise<string | null> {
  if (!isImageAttachment(att.file_type, att.file_name)) return null;
  try {
    const blob = await fetchAttachmentBlob(report, att);
    return await blobToDataUrl(blob);
  } catch {
    return null;
  }
}

export async function removeActivityReportAttachmentFiles(
  report: Pick<ActivityReport, 'institution_id' | 'unit_id' | 'id'>,
  att: ActivityReportAttachment
): Promise<void> {
  if (att.storage_mode === 'storage' && att.storage_path) {
    try {
      await deleteObject(ref(storage, att.storage_path));
    } catch {
      // Ignore missing object
    }
  }
  try {
    const partsRef = collection(
      db,
      'institutions',
      report.institution_id,
      'units',
      report.unit_id,
      'activity_reports',
      report.id,
      'attachments',
      att.id,
      'partes'
    );
    const snap = await getDocs(query(partsRef, where('ordem', '>=', 1), limit(30)));
    for (const d of snap.docs) {
      await deleteDoc(d.ref);
    }
  } catch {
    // Ignore
  }
}

export async function saveActivityReport(params: {
  reportId: string;
  isNew: boolean;
  institutionId: string;
  unitId: string;
  unitNome: string;
  gestoraNome: string;
  municipio: string;
  competencia: string;
  titulo: string;
  contrato_referencia?: string;
  repasse_previsto?: number | null;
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
  actor: PortalUser;
}): Promise<ActivityReport> {
  const docRef = doc(reportsColRef(params.institutionId, params.unitId), params.reportId);

  const sanitizedActivities: ActivityItem[] = params.atividades
    .filter((a) => a.titulo.trim() || a.descricao.trim())
    .slice(0, 60)
    .map((a) => ({
      id: a.id || cleanId('act'),
      titulo: a.titulo.trim().slice(0, 200),
      descricao: a.descricao.trim().slice(0, 1000),
      periodo: a.periodo.trim().slice(0, 80),
      responsavel: a.responsavel.trim().slice(0, 120),
      status: a.status,
    }));

  const sanitizedDeliverables: ActivityDeliverable[] = params.entregas
    .filter((e) => e.indicador.trim())
    .slice(0, 60)
    .map((e) => ({
      id: e.id || cleanId('del'),
      indicador: e.indicador.trim().slice(0, 200),
      meta: e.meta.trim().slice(0, 120),
      entregue: e.entregue.trim().slice(0, 120),
      observacao: (e.observacao || '').trim().slice(0, 300),
    }));

  const sanitizedAttachments: ActivityReportAttachment[] = params.attachments
    .slice(0, 40)
    .map((att) => ({
      id: att.id,
      categoria: att.categoria,
      descricao: (att.descricao || '').slice(0, 300),
      data: att.data || `${params.competencia}-01`,
      valor: typeof att.valor === 'number' && !Number.isNaN(att.valor) ? att.valor : null,
      file_name: att.file_name.slice(0, 255),
      file_type: att.file_type.slice(0, 120),
      file_size: Number(att.file_size || 0),
      storage_path: att.storage_path || '',
      storage_mode: att.storage_mode,
      file_parts: Number(att.file_parts || 0),
      uploaded_by_uid: att.uploaded_by_uid,
      uploaded_by_nome: att.uploaded_by_nome.slice(0, 160),
      uploaded_at: att.uploaded_at,
    }));

  const becameDelivered =
    params.status === 'entregue' && params.previousStatus !== 'entregue';

  const payload: Record<string, unknown> = {
    id: params.reportId,
    institution_id: params.institutionId,
    unit_id: params.unitId,
    unit_nome: params.unitNome.slice(0, 200),
    gestora_nome: params.gestoraNome.slice(0, 200),
    municipio: params.municipio.slice(0, 160),
    competencia: params.competencia.trim(),
    titulo: params.titulo.trim().slice(0, 260),
    contrato_referencia: (params.contrato_referencia || '').trim().slice(0, 160),
    repasse_previsto:
      typeof params.repasse_previsto === 'number' && !Number.isNaN(params.repasse_previsto)
        ? Math.max(0, params.repasse_previsto)
        : null,
    responsavel_tecnico: params.responsavel_tecnico.trim().slice(0, 160),
    resumo_executivo: params.resumo_executivo.trim().slice(0, 8000),
    atividades: sanitizedActivities,
    entregas: sanitizedDeliverables,
    recomendacoes: params.recomendacoes.trim().slice(0, 5000),
    linked_expense_ids: Array.from(new Set(params.linked_expense_ids)).slice(0, 200),
    attachments: sanitizedAttachments,
    status: params.status,
    updated_at: serverTimestamp(),
  };

  if (becameDelivered) {
    payload.delivered_at = serverTimestamp();
    payload.delivered_by_uid = params.actor.uid;
    payload.delivered_by_nome = params.actor.nome;
  } else if (params.status === 'entregue' && params.previousDeliveredAt) {
    payload.delivered_by_uid = params.previousDeliveredByUid || params.actor.uid;
    payload.delivered_by_nome = params.previousDeliveredByNome || params.actor.nome;
  } else if (params.status !== 'entregue') {
    payload.delivered_at = null;
    payload.delivered_by_uid = null;
    payload.delivered_by_nome = null;
  }

  if (params.isNew) {
    payload.created_by_uid = params.actor.uid;
    payload.created_by_nome = params.actor.nome;
    payload.created_at = serverTimestamp();
    await setDoc(docRef, payload);
  } else {
    await setDoc(docRef, payload, { merge: true });
  }

  const statusChanged = params.previousStatus && params.previousStatus !== params.status;
  await recordAuditEvent({
    actor: params.actor,
    event_type: params.isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: params.unitNome,
    target_entity: 'activity_report',
    target_id: params.reportId,
    institution_id: params.institutionId,
    action_summary: params.isNew
      ? `Criação do Relatório Mensal de Atividades (${params.competencia}) com status "${REPORT_STATUS_LABELS[params.status]}".`
      : statusChanged
      ? `Atualização do Relatório Mensal (${params.competencia}): status alterado para "${REPORT_STATUS_LABELS[params.status]}".`
      : `Edição do Relatório Mensal de Atividades (${params.competencia}).`,
    metadata: {
      competencia: params.competencia,
      status: params.status,
      linked_expenses: params.linked_expense_ids.length,
      attachments: params.attachments.length,
    },
  });

  const saved = await getDoc(docRef);
  return mapReportDoc(saved.id, (saved.data() || {}) as Record<string, unknown>);
}

export async function deleteActivityReport(params: {
  report: ActivityReport;
  actor: PortalUser;
}): Promise<void> {
  const { report } = params;
  for (const att of report.attachments) {
    await removeActivityReportAttachmentFiles(report, att);
  }
  await deleteDoc(doc(reportsColRef(report.institution_id, report.unit_id), report.id));

  await recordAuditEvent({
    actor: params.actor,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: report.unit_nome,
    target_entity: 'activity_report',
    target_id: report.id,
    institution_id: report.institution_id,
    action_summary: `Exclusão do Relatório Mensal de Atividades (${report.competencia}) da unidade ${report.unit_nome}.`,
  });
}

export function createDraftReportId(): string {
  return cleanId('rel');
}
