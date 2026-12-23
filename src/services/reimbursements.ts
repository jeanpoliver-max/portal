import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  PortalUser,
  ReimbursementDriveReceipt,
  ReimbursementItem,
  ReimbursementRequest,
  ReimbursementStatus,
} from '../types/dashboard';
import { generateId } from '../utils/temporal';
import { firestoreTimestampToIso, recordAuditEvent } from './auditLogs';

export const REIMBURSEMENT_DOC_TYPES = ['CF', 'NF', 'PED', 'REC', 'PIX', 'OUT'] as const;

export const REIMBURSEMENT_ITEM_PRESETS = [
  'COMBUSTIVEL',
  'HOSPEDAGEM',
  'ALIMENTAÇÃO',
  'PEDAGIO',
  'ESTACIONAMENTO',
  'TRANSPORTE / UBER',
  'PASSAGEM AÉREA / RODOVIÁRIA',
  'MATERIAL DE APOIO',
] as const;

export const REIMBURSEMENT_STATUS_LABELS: Record<ReimbursementStatus, string> = {
  rascunho: 'Rascunho',
  enviado: 'Enviado p/ Reembolso',
  aprovado: 'Aprovado',
  pago: 'Pago / Reembolsado',
};

function round2(n: number): number {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

function clampStr(val: string | undefined | null, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

const ALLOWED_DRIVE_HOSTS = new Set(['drive.google.com', 'docs.google.com']);

export function toSafeDriveUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 500) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !ALLOWED_DRIVE_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function reimbursementColRef(institutionId: string, unitId: string) {
  return collection(
    db,
    'institutions',
    institutionId,
    'units',
    unitId,
    'reimbursement_requests'
  );
}

export function formatReimbursementNumber(seq: number): string {
  const safe = Math.max(1, Math.min(99999, Math.round(Number(seq) || 1)));
  return String(safe).padStart(3, '0');
}

export function createDraftReimbursementId(): string {
  return generateId('reimb');
}

export function sanitizeReimbursementItems(items: ReimbursementItem[]): ReimbursementItem[] {
  return (items || [])
    .slice(0, 100)
    .map((item) => {
      const qtde = Math.max(0, Math.round((Number(item.qtde) || 0) * 100) / 100);
      const valorUnit =
        item.valor_unit !== null &&
        item.valor_unit !== undefined &&
        Number.isFinite(Number(item.valor_unit)) &&
        Number(item.valor_unit) >= 0
          ? round2(Number(item.valor_unit))
          : null;
      const valorTotal = round2(
        Number(item.valor_total) || (valorUnit !== null ? qtde * valorUnit : 0)
      );
      return {
        id: clampStr(item.id, 80) || generateId('ritem'),
        qtde,
        doc: clampStr(item.doc, 20).toUpperCase() || 'CF',
        descricao: clampStr(item.descricao, 240),
        valor_unit: valorUnit,
        valor_total: valorTotal,
      };
    })
    .filter((item) => item.descricao.length > 0 || item.valor_total > 0);
}

export function sanitizeDriveReceipts(
  receipts: ReimbursementDriveReceipt[]
): ReimbursementDriveReceipt[] {
  return (receipts || [])
    .slice(0, 100)
    .filter((r) => r && r.drive_file_id && r.file_name)
    .map((r) => {
      const safeFileId = clampStr(r.drive_file_id, 200);
      const fallbackUrl = /^[a-zA-Z0-9_-]{5,180}$/.test(safeFileId)
        ? `https://drive.google.com/file/d/${encodeURIComponent(safeFileId)}/view`
        : '';
      const safeLink = toSafeDriveUrl(r.web_view_link) || fallbackUrl;
      return {
        id: clampStr(r.id, 80) || generateId('drv'),
        drive_file_id: safeFileId,
        file_name: clampStr(r.file_name, 240),
        mime_type: clampStr(r.mime_type, 120) || 'application/octet-stream',
        file_size: Math.max(0, Math.round(Number(r.file_size) || 0)),
        web_view_link: safeLink,
        doc_tipo: clampStr(r.doc_tipo, 20).toUpperCase(),
        descricao_item: clampStr(r.descricao_item, 200),
        valor:
          r.valor !== null && r.valor !== undefined && Number.isFinite(Number(r.valor))
            ? round2(Number(r.valor))
            : null,
        uploaded_at: clampStr(r.uploaded_at, 60) || new Date().toISOString(),
        uploaded_by_nome: clampStr(r.uploaded_by_nome, 160) || 'Usuário',
      };
    });
}

export async function listUnitReimbursementRequests(
  institutionId: string,
  unitId: string
): Promise<ReimbursementRequest[]> {
  const q = query(
    reimbursementColRef(institutionId, unitId),
    where('institution_id', '==', institutionId),
    where('unit_id', '==', unitId),
    limit(100)
  );
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => {
      const raw = d.data() as Record<string, unknown>;
      return {
        id: String(raw.id || d.id),
        institution_id: String(raw.institution_id || institutionId),
        unit_id: String(raw.unit_id || unitId),
        unit_nome: String(raw.unit_nome || ''),
        destinatario_instituicao: String(raw.destinatario_instituicao || ''),
        numero_sequencial: Number(raw.numero_sequencial) || 1,
        numero_formatado:
          String(raw.numero_formatado || '') ||
          formatReimbursementNumber(Number(raw.numero_sequencial) || 1),
        competencia: String(raw.competencia || ''),
        data_emissao: String(raw.data_emissao || ''),
        solicitante: String(raw.solicitante || ''),
        cargo: String(raw.cargo || ''),
        telefone: String(raw.telefone || ''),
        banco: String(raw.banco || ''),
        agencia: String(raw.agencia || ''),
        conta_corrente: String(raw.conta_corrente || ''),
        cpf_cnpj: String(raw.cpf_cnpj || ''),
        finalidade: String(raw.finalidade || ''),
        itens: Array.isArray(raw.itens) ? (raw.itens as ReimbursementItem[]) : [],
        subtotal: Number(raw.subtotal) || 0,
        desconto: Number(raw.desconto) || 0,
        valor_total_despesas: Number(raw.valor_total_despesas) || 0,
        drive_folder_id:
          typeof raw.drive_folder_id === 'string' ? raw.drive_folder_id : null,
        drive_folder_url:
          typeof raw.drive_folder_url === 'string' ? toSafeDriveUrl(raw.drive_folder_url) : null,
        drive_receipts: Array.isArray(raw.drive_receipts)
          ? sanitizeDriveReceipts(raw.drive_receipts as ReimbursementDriveReceipt[])
          : [],
        observacoes: typeof raw.observacoes === 'string' ? raw.observacoes : '',
        status: (['rascunho', 'enviado', 'aprovado', 'pago'].includes(String(raw.status))
          ? String(raw.status)
          : 'rascunho') as ReimbursementStatus,
        created_by_uid: String(raw.created_by_uid || ''),
        created_by_nome: String(raw.created_by_nome || ''),
        created_at: firestoreTimestampToIso(raw.created_at) || '',
        updated_at: firestoreTimestampToIso(raw.updated_at) || '',
      };
    })
    .sort((a, b) => b.numero_sequencial - a.numero_sequencial);
}

export async function saveReimbursementRequest(params: {
  requestId: string;
  isNew: boolean;
  institutionId: string;
  unitId: string;
  unitNome: string;
  destinatarioInstituicao: string;
  numeroSequencial: number;
  competencia: string;
  dataEmissao: string;
  solicitante: string;
  cargo: string;
  telefone: string;
  banco: string;
  agencia: string;
  contaCorrente: string;
  cpfCnpj: string;
  finalidade: string;
  itens: ReimbursementItem[];
  desconto: number;
  driveFolderId?: string | null;
  driveFolderUrl?: string | null;
  driveReceipts: ReimbursementDriveReceipt[];
  observacoes?: string;
  status: ReimbursementStatus;
  actor: PortalUser;
}): Promise<ReimbursementRequest> {
  const cleanItens = sanitizeReimbursementItems(params.itens);
  const cleanReceipts = sanitizeDriveReceipts(params.driveReceipts);
  const subtotal = round2(cleanItens.reduce((acc, item) => acc + item.valor_total, 0));
  const desconto = round2(Math.min(subtotal, Math.max(0, Number(params.desconto) || 0)));
  const valorTotal = round2(Math.max(0, subtotal - desconto));
  const seq = Math.max(1, Math.min(99999, Math.round(Number(params.numeroSequencial) || 1)));
  const numFmt = formatReimbursementNumber(seq);
  const safeComp = /^\d{4}-\d{2}$/.test(params.competencia)
    ? params.competencia
    : new Date().toISOString().slice(0, 7);
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(params.dataEmissao)
    ? params.dataEmissao
    : new Date().toISOString().slice(0, 10);

  const docRef = doc(
    db,
    'institutions',
    params.institutionId,
    'units',
    params.unitId,
    'reimbursement_requests',
    params.requestId
  );

  const sharedFields = {
    unit_nome: clampStr(params.unitNome, 200) || 'Unidade',
    destinatario_instituicao: clampStr(params.destinatarioInstituicao, 200) || 'Instituição Gestora',
    numero_sequencial: seq,
    numero_formatado: numFmt,
    competencia: safeComp,
    data_emissao: safeDate,
    solicitante: clampStr(params.solicitante, 160) || params.actor.nome,
    cargo: clampStr(params.cargo, 120),
    telefone: clampStr(params.telefone, 40),
    banco: clampStr(params.banco, 80),
    agencia: clampStr(params.agencia, 30),
    conta_corrente: clampStr(params.contaCorrente, 40),
    cpf_cnpj: clampStr(params.cpfCnpj, 30),
    finalidade: clampStr(params.finalidade, 400),
    itens: cleanItens,
    subtotal,
    desconto,
    valor_total_despesas: valorTotal,
    drive_folder_id: params.driveFolderId ? clampStr(params.driveFolderId, 200) : null,
    drive_folder_url: toSafeDriveUrl(params.driveFolderUrl),
    drive_receipts: cleanReceipts,
    observacoes: clampStr(params.observacoes, 2000),
    status: params.status,
    updated_at: serverTimestamp(),
  };

  if (params.isNew) {
    await setDoc(docRef, {
      id: params.requestId,
      institution_id: params.institutionId,
      unit_id: params.unitId,
      ...sharedFields,
      created_by_uid: params.actor.uid,
      created_by_nome: clampStr(params.actor.nome, 160) || params.actor.email,
      created_at: serverTimestamp(),
    });
  } else {
    await updateDoc(docRef, sharedFields);
  }

  await recordAuditEvent({
    actor: params.actor,
    event_type: params.isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: sharedFields.unit_nome,
    target_entity: 'reimbursement_request',
    target_id: params.requestId,
    institution_id: params.institutionId,
    action_summary: `${params.isNew ? 'Criada' : 'Atualizada'} Solicitação de Reembolso Nº ${numFmt} para ${sharedFields.destinatario_instituicao} (R$ ${valorTotal.toFixed(2).replace('.', ',')}).`,
  });

  const nowIso = new Date().toISOString();
  return {
    id: params.requestId,
    institution_id: params.institutionId,
    unit_id: params.unitId,
    ...sharedFields,
    created_by_uid: params.actor.uid,
    created_by_nome: clampStr(params.actor.nome, 160) || params.actor.email,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export async function deleteReimbursementRequest(params: {
  request: ReimbursementRequest;
  actor: PortalUser;
}): Promise<void> {
  const { request, actor } = params;
  await deleteDoc(
    doc(
      db,
      'institutions',
      request.institution_id,
      'units',
      request.unit_id,
      'reimbursement_requests',
      request.id
    )
  );
  await recordAuditEvent({
    actor,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: request.unit_nome,
    target_entity: 'reimbursement_request',
    target_id: request.id,
    institution_id: request.institution_id,
    action_summary: `Excluída Solicitação de Reembolso Nº ${request.numero_formatado} (${request.destinatario_instituicao}).`,
  });
}
