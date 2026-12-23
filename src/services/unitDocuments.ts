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
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  PortalUser,
  UnitDocumentCategory,
  UnitDocumentRecord,
  UnitDocumentStatus,
} from '../types/dashboard';
import { generateId } from '../utils/temporal';
import { firestoreTimestampToIso, recordAuditEvent } from './auditLogs';
import { toSafeDriveUrl } from './reimbursements';
import { buildDriveViewUrl, extractGoogleDriveFileId } from './googleDrive';

export const UNIT_DOCUMENT_CATEGORY_LABELS: Record<UnitDocumentCategory, string> = {
  oficio: 'Ofício',
  proposta: 'Proposta',
  orcamento: 'Orçamento',
  protocolo_avulso: 'Protocolo Avulso',
  parecer_nota: 'Parecer / Nota Técnica',
  outro: 'Outro Documento',
};

export const UNIT_DOCUMENT_CATEGORY_PREFIXES: Record<UnitDocumentCategory, string> = {
  oficio: 'OF',
  proposta: 'PROP',
  orcamento: 'ORC',
  protocolo_avulso: 'PROT',
  parecer_nota: 'PAR',
  outro: 'DOC',
};

export const UNIT_DOCUMENT_STATUS_LABELS: Record<UnitDocumentStatus, string> = {
  rascunho: 'Rascunho',
  emitido: 'Emitido / Aguard. Protocolo',
  protocolado: 'Protocolado',
  respondido: 'Respondido / Deferido',
  arquivado: 'Arquivado',
};

const VALID_CATEGORIES = new Set<UnitDocumentCategory>([
  'oficio',
  'proposta',
  'orcamento',
  'protocolo_avulso',
  'parecer_nota',
  'outro',
]);

const VALID_STATUSES = new Set<UnitDocumentStatus>([
  'rascunho',
  'emitido',
  'protocolado',
  'respondido',
  'arquivado',
]);

function clampStr(val: string | undefined | null, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function clampNullableStr(val: string | undefined | null, max: number): string | null {
  const s = clampStr(val, max);
  return s ? s : null;
}

function clampSafeDate(val: string | undefined | null): string | null {
  const s = clampStr(val, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function clampFileSize(val: number | undefined | null): number | null {
  if (val === null || val === undefined) return null;
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(n, 104857600);
}

function clampMoney(val: number | undefined | null): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

function unitDocsColRef(unitId: string) {
  return collection(db, 'unidades', unitId, 'oficios_protocolos');
}

export function createUnitDocumentId(): string {
  return generateId('ofdoc');
}

function hydrateUnitDocument(
  id: string,
  unitId: string,
  raw: Record<string, unknown>
): UnitDocumentRecord {
  const rawCat = String(raw.categoria || 'oficio') as UnitDocumentCategory;
  const rawStatus = String(raw.status || 'emitido') as UnitDocumentStatus;
  const fileDriveId =
    typeof raw.arquivo_drive_id === 'string'
      ? extractGoogleDriveFileId(raw.arquivo_drive_id)
      : null;
  const protoDriveId =
    typeof raw.protocolo_drive_id === 'string'
      ? extractGoogleDriveFileId(raw.protocolo_drive_id)
      : null;

  return {
    id: String(raw.id || id),
    unit_id: String(raw.unit_id || unitId),
    categoria: VALID_CATEGORIES.has(rawCat) ? rawCat : 'oficio',
    numero_documento: String(raw.numero_documento || ''),
    data_documento: String(raw.data_documento || ''),
    assunto: String(raw.assunto || ''),
    destinatario: String(raw.destinatario || ''),
    responsavel: String(raw.responsavel || ''),
    valor_referencia:
      typeof raw.valor_referencia === 'number' && Number.isFinite(raw.valor_referencia)
        ? raw.valor_referencia
        : null,
    status: VALID_STATUSES.has(rawStatus) ? rawStatus : 'emitido',
    observacoes: typeof raw.observacoes === 'string' ? raw.observacoes : '',
    drive_folder_id:
      typeof raw.drive_folder_id === 'string' ? raw.drive_folder_id : null,
    drive_folder_url:
      typeof raw.drive_folder_url === 'string' ? toSafeDriveUrl(raw.drive_folder_url) : null,
    arquivo_drive_id: fileDriveId,
    arquivo_nome: typeof raw.arquivo_nome === 'string' ? raw.arquivo_nome : null,
    arquivo_mime: typeof raw.arquivo_mime === 'string' ? raw.arquivo_mime : null,
    arquivo_tamanho:
      typeof raw.arquivo_tamanho === 'number' ? raw.arquivo_tamanho : null,
    arquivo_web_view_link:
      (typeof raw.arquivo_web_view_link === 'string'
        ? toSafeDriveUrl(raw.arquivo_web_view_link)
        : null) || buildDriveViewUrl(fileDriveId),
    arquivo_compartilhado_link:
      typeof raw.arquivo_compartilhado_link === 'boolean'
        ? raw.arquivo_compartilhado_link
        : true,
    protocolo_numero:
      typeof raw.protocolo_numero === 'string' ? raw.protocolo_numero : null,
    protocolo_data:
      typeof raw.protocolo_data === 'string' ? raw.protocolo_data : null,
    protocolo_orgao_local:
      typeof raw.protocolo_orgao_local === 'string' ? raw.protocolo_orgao_local : null,
    protocolo_recebido_por:
      typeof raw.protocolo_recebido_por === 'string' ? raw.protocolo_recebido_por : null,
    protocolo_drive_id: protoDriveId,
    protocolo_arquivo_nome:
      typeof raw.protocolo_arquivo_nome === 'string' ? raw.protocolo_arquivo_nome : null,
    protocolo_arquivo_mime:
      typeof raw.protocolo_arquivo_mime === 'string' ? raw.protocolo_arquivo_mime : null,
    protocolo_arquivo_tamanho:
      typeof raw.protocolo_arquivo_tamanho === 'number' ? raw.protocolo_arquivo_tamanho : null,
    protocolo_web_view_link:
      (typeof raw.protocolo_web_view_link === 'string'
        ? toSafeDriveUrl(raw.protocolo_web_view_link)
        : null) || buildDriveViewUrl(protoDriveId),
    publico: raw.publico !== false,
    created_by_uid: String(raw.created_by_uid || ''),
    created_by_nome: String(raw.created_by_nome || ''),
    created_at: firestoreTimestampToIso(raw.created_at) || '',
    updated_at: firestoreTimestampToIso(raw.updated_at) || '',
  };
}

export async function listUnitDocuments(unitId: string): Promise<UnitDocumentRecord[]> {
  const path = `unidades/${unitId}/oficios_protocolos`;
  try {
    const q = query(
      unitDocsColRef(unitId),
      where('publico', '==', true),
      where('unit_id', '==', unitId),
      limit(300)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => hydrateUnitDocument(d.id, unitId, d.data() as Record<string, unknown>))
      .sort((a, b) => {
        const dateCmp = (b.data_documento || '').localeCompare(a.data_documento || '');
        if (dateCmp !== 0) return dateCmp;
        return (b.updated_at || '').localeCompare(a.updated_at || '');
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export interface SaveUnitDocumentParams {
  docId: string;
  isNew: boolean;
  unitId: string;
  unitNome: string;
  institutionId?: string;
  categoria: UnitDocumentCategory;
  numero_documento: string;
  data_documento: string;
  assunto: string;
  destinatario: string;
  responsavel: string;
  valor_referencia?: number | null;
  status: UnitDocumentStatus;
  observacoes?: string;
  drive_folder_id?: string | null;
  drive_folder_url?: string | null;
  arquivo_drive_id?: string | null;
  arquivo_nome?: string | null;
  arquivo_mime?: string | null;
  arquivo_tamanho?: number | null;
  arquivo_web_view_link?: string | null;
  arquivo_compartilhado_link?: boolean;
  protocolo_numero?: string | null;
  protocolo_data?: string | null;
  protocolo_orgao_local?: string | null;
  protocolo_recebido_por?: string | null;
  protocolo_drive_id?: string | null;
  protocolo_arquivo_nome?: string | null;
  protocolo_arquivo_mime?: string | null;
  protocolo_arquivo_tamanho?: number | null;
  protocolo_web_view_link?: string | null;
  actor: PortalUser;
}

export async function saveUnitDocument(
  params: SaveUnitDocumentParams
): Promise<UnitDocumentRecord> {
  const path = `unidades/${params.unitId}/oficios_protocolos/${params.docId}`;
  const docRef = doc(db, 'unidades', params.unitId, 'oficios_protocolos', params.docId);

  const safeDataDoc =
    clampSafeDate(params.data_documento) || new Date().toISOString().slice(0, 10);
  const safeFileDriveId = extractGoogleDriveFileId(
    params.arquivo_drive_id || params.arquivo_web_view_link
  );
  const safeProtoDriveId = extractGoogleDriveFileId(
    params.protocolo_drive_id || params.protocolo_web_view_link
  );
  const safeFileLink =
    toSafeDriveUrl(params.arquivo_web_view_link) || buildDriveViewUrl(safeFileDriveId);
  const safeProtoLink =
    toSafeDriveUrl(params.protocolo_web_view_link) || buildDriveViewUrl(safeProtoDriveId);
  const safeProtoData = clampSafeDate(params.protocolo_data);
  const safeProtoNum = clampNullableStr(params.protocolo_numero, 80);

  let effectiveStatus: UnitDocumentStatus = VALID_STATUSES.has(params.status)
    ? params.status
    : 'emitido';
  if ((safeProtoNum || safeProtoData || safeProtoDriveId) && (effectiveStatus === 'rascunho' || effectiveStatus === 'emitido')) {
    effectiveStatus = 'protocolado';
  }

  const sharedFields = {
    categoria: VALID_CATEGORIES.has(params.categoria) ? params.categoria : 'oficio',
    numero_documento: clampStr(params.numero_documento, 60) || 'S/N',
    data_documento: safeDataDoc,
    assunto: clampStr(params.assunto, 260) || 'Documento da unidade',
    destinatario: clampStr(params.destinatario, 200),
    responsavel: clampStr(params.responsavel, 160) || params.actor.nome,
    valor_referencia: clampMoney(params.valor_referencia),
    status: effectiveStatus,
    observacoes: clampStr(params.observacoes, 2000),
    drive_folder_id: clampNullableStr(params.drive_folder_id, 200),
    drive_folder_url: toSafeDriveUrl(params.drive_folder_url),
    arquivo_drive_id: safeFileDriveId,
    arquivo_nome: clampNullableStr(params.arquivo_nome, 260),
    arquivo_mime: clampNullableStr(params.arquivo_mime, 120),
    arquivo_tamanho: clampFileSize(params.arquivo_tamanho),
    arquivo_web_view_link: safeFileLink,
    arquivo_compartilhado_link: params.arquivo_compartilhado_link !== false,
    protocolo_numero: safeProtoNum,
    protocolo_data: safeProtoData,
    protocolo_orgao_local: clampNullableStr(params.protocolo_orgao_local, 200),
    protocolo_recebido_por: clampNullableStr(params.protocolo_recebido_por, 160),
    protocolo_drive_id: safeProtoDriveId,
    protocolo_arquivo_nome: clampNullableStr(params.protocolo_arquivo_nome, 260),
    protocolo_arquivo_mime: clampNullableStr(params.protocolo_arquivo_mime, 120),
    protocolo_arquivo_tamanho: clampFileSize(params.protocolo_arquivo_tamanho),
    protocolo_web_view_link: safeProtoLink,
    publico: true,
    updated_at: serverTimestamp(),
  };

  try {
    if (params.isNew) {
      await setDoc(docRef, {
        id: params.docId,
        unit_id: params.unitId,
        ...sharedFields,
        created_by_uid: params.actor.uid,
        created_by_nome: clampStr(params.actor.nome, 160) || params.actor.email,
        created_at: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, sharedFields);
    }
  } catch (err) {
    handleFirestoreError(err, params.isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }

  await recordAuditEvent({
    actor: params.actor,
    event_type: params.isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: params.unitNome,
    target_entity: 'unit_document',
    target_id: params.docId,
    institution_id: params.institutionId,
    action_summary: `${params.isNew ? 'Cadastro' : 'Atualização'} de ${UNIT_DOCUMENT_CATEGORY_LABELS[sharedFields.categoria]} ${sharedFields.numero_documento} (${sharedFields.assunto.slice(0, 80)}).`,
  });

  const nowIso = new Date().toISOString();
  return {
    id: params.docId,
    unit_id: params.unitId,
    ...sharedFields,
    created_by_uid: params.actor.uid,
    created_by_nome: clampStr(params.actor.nome, 160) || params.actor.email,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export async function linkProtocolToUnitDocument(params: {
  record: UnitDocumentRecord;
  unitNome: string;
  institutionId?: string;
  protocolo_numero: string;
  protocolo_data: string;
  protocolo_orgao_local?: string;
  protocolo_recebido_por?: string;
  drive_folder_id?: string | null;
  drive_folder_url?: string | null;
  protocolo_drive_id?: string | null;
  protocolo_arquivo_nome?: string | null;
  protocolo_arquivo_mime?: string | null;
  protocolo_arquivo_tamanho?: number | null;
  protocolo_web_view_link?: string | null;
  actor: PortalUser;
}): Promise<UnitDocumentRecord> {
  const { record, actor } = params;
  const path = `unidades/${record.unit_id}/oficios_protocolos/${record.id}`;
  const docRef = doc(db, 'unidades', record.unit_id, 'oficios_protocolos', record.id);

  const safeProtoDriveId = extractGoogleDriveFileId(
    params.protocolo_drive_id || params.protocolo_web_view_link
  );
  const safeProtoLink =
    toSafeDriveUrl(params.protocolo_web_view_link) || buildDriveViewUrl(safeProtoDriveId);
  const safeProtoData =
    clampSafeDate(params.protocolo_data) || new Date().toISOString().slice(0, 10);
  const nextStatus: UnitDocumentStatus =
    record.status === 'rascunho' || record.status === 'emitido'
      ? 'protocolado'
      : record.status;

  const updates = {
    status: nextStatus,
    drive_folder_id:
      clampNullableStr(params.drive_folder_id, 200) ?? record.drive_folder_id ?? null,
    drive_folder_url:
      toSafeDriveUrl(params.drive_folder_url) ?? record.drive_folder_url ?? null,
    protocolo_numero: clampNullableStr(params.protocolo_numero, 80),
    protocolo_data: safeProtoData,
    protocolo_orgao_local: clampNullableStr(params.protocolo_orgao_local, 200),
    protocolo_recebido_por: clampNullableStr(params.protocolo_recebido_por, 160),
    protocolo_drive_id: safeProtoDriveId,
    protocolo_arquivo_nome: clampNullableStr(params.protocolo_arquivo_nome, 260),
    protocolo_arquivo_mime: clampNullableStr(params.protocolo_arquivo_mime, 120),
    protocolo_arquivo_tamanho: clampFileSize(params.protocolo_arquivo_tamanho),
    protocolo_web_view_link: safeProtoLink,
    updated_at: serverTimestamp(),
  };

  try {
    await updateDoc(docRef, updates);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  await recordAuditEvent({
    actor,
    event_type: 'RECORD_UPDATED',
    target_project_or_unit: params.unitNome,
    target_entity: 'unit_document_protocol',
    target_id: record.id,
    institution_id: params.institutionId,
    action_summary: `Protocolo ${updates.protocolo_numero || 'vinculado'} (${safeProtoData}) associado ao documento ${record.numero_documento}.`,
  });

  return {
    ...record,
    ...updates,
    updated_at: new Date().toISOString(),
  };
}

export async function deleteUnitDocument(params: {
  record: UnitDocumentRecord;
  unitNome: string;
  institutionId?: string;
  actor: PortalUser;
}): Promise<void> {
  const { record, actor } = params;
  const path = `unidades/${record.unit_id}/oficios_protocolos/${record.id}`;
  try {
    await deleteDoc(doc(db, 'unidades', record.unit_id, 'oficios_protocolos', record.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }

  await recordAuditEvent({
    actor,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: params.unitNome,
    target_entity: 'unit_document',
    target_id: record.id,
    institution_id: params.institutionId,
    action_summary: `Exclusão de ${UNIT_DOCUMENT_CATEGORY_LABELS[record.categoria]} ${record.numero_documento} (${record.assunto.slice(0, 80)}).`,
  });
}
