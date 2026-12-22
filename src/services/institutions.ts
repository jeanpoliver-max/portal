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
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import {
  DashboardUnitDatabase,
  Institution,
  InstitutionCnd,
  InstitutionCndSemaphore,
  InstitutionContract,
  InstitutionContractStatus,
  InstitutionDocument,
  InstitutionDocumentCategory,
  InstitutionEntityType,
  InstitutionFileAttachment,
  InstitutionStatus,
  Municipality,
  MunicipalityStatus,
  OfficialLetter,
  OfficialLetterDocType,
  OfficialLetterStatus,
  PortalUser,
} from '../types/dashboard';
import { generateId } from '../utils/temporal';
import { firestoreTimestampToIso, recordAuditEvent } from './auditLogs';
import {
  deleteInstitutionAttachment,
  uploadInstitutionAttachment,
} from './institutionFiles';

export const INSTITUTION_DOCUMENT_CATEGORIES: InstitutionDocumentCategory[] = [
  'Estatuto Social',
  'Atas',
  'Diretoria',
  'Procurações',
  'CEBAS / Qualificações',
  'Outros',
];

export const PARTNER_DOCUMENT_CATEGORIES: InstitutionDocumentCategory[] = [
  'Contrato Social',
  'Cartão CNPJ',
  'Atas',
  'Diretoria',
  'Procurações',
  'Certificações / Licenças',
  'Documentos Fiscais',
  'Outros',
];

export const ALL_DOCUMENT_CATEGORIES: InstitutionDocumentCategory[] = Array.from(
  new Set([...INSTITUTION_DOCUMENT_CATEGORIES, ...PARTNER_DOCUMENT_CATEGORIES])
);

export const PARTNER_SEGMENT_OPTIONS: string[] = [
  'Cliente Privado',
  'Parceiro Comercial',
  'Fornecedor Estratégico',
  'Prestador de Serviços',
  'Empresa Coligada',
  'Outro',
];

export function normalizeInstitutionMatchText(value?: string | null): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getUnitInstitutionMatch(
  unit: DashboardUnitDatabase,
  inst: Institution
): 'linked' | 'suggested' | null {
  if (unit.unidade.institution_id) {
    return unit.unidade.institution_id === inst.id ? 'linked' : null;
  }
  const unitGestoraNorm = normalizeInstitutionMatchText(unit.unidade.gestora);
  if (!unitGestoraNorm) return null;
  const fantNorm = normalizeInstitutionMatchText(inst.nome_fantasia);
  const razaoNorm = normalizeInstitutionMatchText(inst.razao_social);
  if (
    (fantNorm && unitGestoraNorm === fantNorm) ||
    (razaoNorm && unitGestoraNorm === razaoNorm)
  ) {
    return 'suggested';
  }
  return null;
}

export const MUNICIPALITY_STATUS_OPTIONS: MunicipalityStatus[] = [
  'Qualificado',
  'Aguardando Retorno',
  'Ativo (Com Contrato)',
  'Inativo / Descadastrado',
];

export const OFFICIAL_LETTER_DOC_TYPES: OfficialLetterDocType[] = [
  'Ofício',
  'Orçamento',
  'Proposta',
  'Contrato',
  'Outro',
];

export const OFFICIAL_LETTER_STATUS_OPTIONS: OfficialLetterStatus[] = [
  'Enviado',
  'Protocolado',
  'Respondido',
  'Pendente de Retorno',
];

export const BR_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA',
  'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN',
  'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

function cleanId(prefix: string): string {
  return generateId(prefix).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

function clamp(val: string | undefined | null, max: number): string {
  return (val || '').trim().slice(0, max);
}

function clampDate(val: string | undefined | null): string {
  const s = (val || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : getTodaySaoPauloIso();
}

// --- Lógica Dinâmica de Semáforo (America/Sao_Paulo) ---

export function getTodaySaoPauloIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function diffDaysFromTodaySaoPaulo(targetDateIso: string): number {
  const todayIso = getTodaySaoPauloIso();
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const [ey, em, ed] = (targetDateIso || todayIso).split('-').map(Number);
  if (!ey || !em || !ed) return 0;
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(ey, em - 1, ed);
  return Math.round((targetUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

export interface SemaphoreEvaluation {
  level: InstitutionCndSemaphore;
  label: string;
  daysRemaining: number;
  hint: string;
}

export function evaluateCndSemaphore(
  dataVencimento: string,
  diasParaAlerta: number
): SemaphoreEvaluation {
  const days = diffDaysFromTodaySaoPaulo(dataVencimento);
  const alertWindow = Math.max(0, Math.min(365, Number(diasParaAlerta) || 30));

  if (days < 0) {
    return {
      level: 'vermelho',
      label: 'Vencida',
      daysRemaining: days,
      hint: `Vencida há ${Math.abs(days)} dia(s)`,
    };
  }
  if (days <= alertWindow) {
    return {
      level: 'amarelo',
      label: 'A Vencer',
      daysRemaining: days,
      hint: days === 0 ? 'Vence hoje' : `Vence em ${days} dia(s)`,
    };
  }
  return {
    level: 'verde',
    label: 'Válida',
    daysRemaining: days,
    hint: `${days} dia(s) restantes`,
  };
}

export interface ContractStatusEvaluation {
  status: InstitutionContractStatus;
  level: InstitutionCndSemaphore;
  daysRemaining: number;
  hint: string;
}

export function evaluateContractStatus(
  contract: Pick<InstitutionContract, 'data_fim' | 'dias_para_alerta' | 'status_manual'>
): ContractStatusEvaluation {
  const days = diffDaysFromTodaySaoPaulo(contract.data_fim);
  if (contract.status_manual === 'Rescindido') {
    return {
      status: 'Rescindido',
      level: 'vermelho',
      daysRemaining: days,
      hint: 'Contrato rescindido',
    };
  }
  if (days < 0) {
    return {
      status: 'Encerrado',
      level: 'vermelho',
      daysRemaining: days,
      hint: `Encerrado há ${Math.abs(days)} dia(s)`,
    };
  }
  const alertWindow = Math.max(0, Math.min(365, Number(contract.dias_para_alerta) || 30));
  if (days <= alertWindow) {
    return {
      status: 'A Vencer',
      level: 'amarelo',
      daysRemaining: days,
      hint: days === 0 ? 'Encerra hoje' : `Vence em ${days} dia(s)`,
    };
  }
  return {
    status: 'Vigente',
    level: 'verde',
    daysRemaining: days,
    hint: `${days} dia(s) restantes`,
  };
}

// --- Hydrators ---

function extractAttachment(raw: Record<string, unknown>, prefix = ''): Partial<InstitutionFileAttachment> {
  const k = (name: string) => (prefix ? `${prefix}_${name}` : name);
  const out: Record<string, unknown> = {};
  if (raw[k('file_name')]) out.file_name = String(raw[k('file_name')]);
  if (raw[k('file_type')]) out.file_type = String(raw[k('file_type')]);
  if (typeof raw[k('file_size')] === 'number') out.file_size = raw[k('file_size')] as number;
  if (raw[k('storage_path')]) out.storage_path = String(raw[k('storage_path')]);
  if (raw[k('storage_mode')] === 'storage' || raw[k('storage_mode')] === 'firestore') {
    out.storage_mode = raw[k('storage_mode')];
  }
  if (typeof raw[k('file_parts')] === 'number') out.file_parts = raw[k('file_parts')] as number;
  return out as Partial<InstitutionFileAttachment>;
}

function hydrateInstitution(id: string, raw: Record<string, unknown>): Institution {
  return {
    id: String(raw.id || id),
    entity_type: raw.entity_type === 'parceiro' ? 'parceiro' : 'instituicao',
    segmento: raw.segmento ? String(raw.segmento) : undefined,
    nome_fantasia: String(raw.nome_fantasia || ''),
    razao_social: String(raw.razao_social || raw.nome_fantasia || ''),
    cnpj: String(raw.cnpj || ''),
    municipio_sede: String(raw.municipio_sede || ''),
    uf: String(raw.uf || 'SC'),
    status: raw.status === 'inativo' ? 'inativo' : 'ativo',
    cnd_alerta_dias_padrao: Number(raw.cnd_alerta_dias_padrao) || 30,
    responsavel_legal: raw.responsavel_legal ? String(raw.responsavel_legal) : undefined,
    email_contato: raw.email_contato ? String(raw.email_contato) : undefined,
    telefone_contato: raw.telefone_contato ? String(raw.telefone_contato) : undefined,
    observacoes: raw.observacoes ? String(raw.observacoes) : undefined,
    linked_unit_ids: Array.isArray(raw.linked_unit_ids)
      ? raw.linked_unit_ids.map((x) => String(x)).filter(Boolean).slice(0, 50)
      : [],
    created_at: firestoreTimestampToIso(raw.created_at) || new Date().toISOString(),
    created_by_uid: String(raw.created_by_uid || ''),
    created_by_nome: String(raw.created_by_nome || ''),
    updated_at: firestoreTimestampToIso(raw.updated_at) || new Date().toISOString(),
    updated_by_uid: raw.updated_by_uid ? String(raw.updated_by_uid) : undefined,
  };
}

function hydrateDocument(id: string, institutionId: string, raw: Record<string, unknown>): InstitutionDocument {
  return {
    id: String(raw.id || id),
    institution_id: String(raw.institution_id || institutionId),
    titulo: String(raw.titulo || ''),
    categoria: (ALL_DOCUMENT_CATEGORIES.includes(raw.categoria as InstitutionDocumentCategory)
      ? raw.categoria
      : 'Outros') as InstitutionDocumentCategory,
    data_documento: String(raw.data_documento || getTodaySaoPauloIso()),
    versao: String(raw.versao || '1.0'),
    descricao: raw.descricao ? String(raw.descricao) : undefined,
    ...extractAttachment(raw),
    uploaded_by_uid: String(raw.uploaded_by_uid || ''),
    uploaded_by_nome: String(raw.uploaded_by_nome || ''),
    created_at: firestoreTimestampToIso(raw.created_at) || new Date().toISOString(),
    updated_at: firestoreTimestampToIso(raw.updated_at) || new Date().toISOString(),
  };
}

function hydrateCnd(id: string, institutionId: string, raw: Record<string, unknown>): InstitutionCnd {
  return {
    id: String(raw.id || id),
    institution_id: String(raw.institution_id || institutionId),
    tipo_nome: String(raw.tipo_nome || ''),
    orgao_emissor: String(raw.orgao_emissor || ''),
    numero_controle: String(raw.numero_controle || ''),
    data_emissao: String(raw.data_emissao || getTodaySaoPauloIso()),
    data_vencimento: String(raw.data_vencimento || getTodaySaoPauloIso()),
    dias_para_alerta: Number(raw.dias_para_alerta ?? 30),
    observacoes: raw.observacoes ? String(raw.observacoes) : undefined,
    is_current: raw.is_current !== false,
    versao: Number(raw.versao) || 1,
    parent_cnd_id: raw.parent_cnd_id ? String(raw.parent_cnd_id) : null,
    renewed_at: firestoreTimestampToIso(raw.renewed_at),
    ...extractAttachment(raw),
    uploaded_by_uid: String(raw.uploaded_by_uid || ''),
    uploaded_by_nome: String(raw.uploaded_by_nome || ''),
    created_at: firestoreTimestampToIso(raw.created_at) || new Date().toISOString(),
    updated_at: firestoreTimestampToIso(raw.updated_at) || new Date().toISOString(),
  };
}

function hydrateMunicipality(id: string, institutionId: string, raw: Record<string, unknown>): Municipality {
  return {
    id: String(raw.id || id),
    institution_id: String(raw.institution_id || institutionId),
    nome: String(raw.nome || ''),
    uf: String(raw.uf || 'SC'),
    esfera_orgao: String(raw.esfera_orgao || ''),
    status: (MUNICIPALITY_STATUS_OPTIONS.includes(raw.status as MunicipalityStatus)
      ? raw.status
      : 'Aguardando Retorno') as MunicipalityStatus,
    data_protocolo: raw.data_protocolo ? String(raw.data_protocolo) : undefined,
    data_qualificacao: raw.data_qualificacao ? String(raw.data_qualificacao) : undefined,
    numero_processo: raw.numero_processo ? String(raw.numero_processo) : undefined,
    observacoes: raw.observacoes ? String(raw.observacoes) : undefined,
    ...extractAttachment(raw),
    created_by_uid: String(raw.created_by_uid || ''),
    created_by_nome: String(raw.created_by_nome || ''),
    created_at: firestoreTimestampToIso(raw.created_at) || new Date().toISOString(),
    updated_at: firestoreTimestampToIso(raw.updated_at) || new Date().toISOString(),
  };
}

function hydrateContract(id: string, institutionId: string, raw: Record<string, unknown>): InstitutionContract {
  return {
    id: String(raw.id || id),
    institution_id: String(raw.institution_id || institutionId),
    municipality_id: String(raw.municipality_id || ''),
    municipality_nome: String(raw.municipality_nome || ''),
    unit_id: raw.unit_id ? String(raw.unit_id) : null,
    unit_nome: raw.unit_nome ? String(raw.unit_nome) : null,
    numero_contrato: String(raw.numero_contrato || ''),
    objeto: String(raw.objeto || ''),
    data_inicio: String(raw.data_inicio || getTodaySaoPauloIso()),
    data_fim: String(raw.data_fim || getTodaySaoPauloIso()),
    dias_para_alerta: Number(raw.dias_para_alerta ?? 30),
    valor_global: typeof raw.valor_global === 'number' ? raw.valor_global : null,
    valor_mensal: typeof raw.valor_mensal === 'number' ? raw.valor_mensal : null,
    status_manual: raw.status_manual === 'Rescindido' ? 'Rescindido' : 'Ativo',
    observacoes: raw.observacoes ? String(raw.observacoes) : undefined,
    ...extractAttachment(raw),
    uploaded_by_uid: String(raw.uploaded_by_uid || ''),
    uploaded_by_nome: String(raw.uploaded_by_nome || ''),
    created_at: firestoreTimestampToIso(raw.created_at) || new Date().toISOString(),
    updated_at: firestoreTimestampToIso(raw.updated_at) || new Date().toISOString(),
  };
}

function hydrateOfficialLetter(id: string, institutionId: string, raw: Record<string, unknown>): OfficialLetter {
  const proof = extractAttachment(raw, 'proof');
  return {
    id: String(raw.id || id),
    institution_id: String(raw.institution_id || institutionId),
    municipality_id: String(raw.municipality_id || ''),
    municipality_nome: String(raw.municipality_nome || ''),
    unit_id: raw.unit_id ? String(raw.unit_id) : null,
    unit_nome: raw.unit_nome ? String(raw.unit_nome) : null,
    contract_id: raw.contract_id ? String(raw.contract_id) : null,
    contract_numero: raw.contract_numero ? String(raw.contract_numero) : null,
    tipo_documento: (OFFICIAL_LETTER_DOC_TYPES.includes(raw.tipo_documento as OfficialLetterDocType)
      ? raw.tipo_documento
      : 'Ofício') as OfficialLetterDocType,
    valor_estimado: typeof raw.valor_estimado === 'number' ? raw.valor_estimado : null,
    data_validade: raw.data_validade ? String(raw.data_validade) : null,
    numero_ano: String(raw.numero_ano || ''),
    data_emissao: String(raw.data_emissao || getTodaySaoPauloIso()),
    assunto: String(raw.assunto || ''),
    destinatario: String(raw.destinatario || ''),
    status: (OFFICIAL_LETTER_STATUS_OPTIONS.includes(raw.status as OfficialLetterStatus)
      ? raw.status
      : 'Enviado') as OfficialLetterStatus,
    observacoes: raw.observacoes ? String(raw.observacoes) : undefined,
    ...extractAttachment(raw),
    proof_file_name: proof.file_name,
    proof_file_type: proof.file_type,
    proof_file_size: proof.file_size,
    proof_storage_path: proof.storage_path,
    proof_storage_mode: proof.storage_mode,
    proof_file_parts: proof.file_parts,
    uploaded_by_uid: String(raw.uploaded_by_uid || ''),
    uploaded_by_nome: String(raw.uploaded_by_nome || ''),
    created_at: firestoreTimestampToIso(raw.created_at) || new Date().toISOString(),
    updated_at: firestoreTimestampToIso(raw.updated_at) || new Date().toISOString(),
  };
}

function attachFields(payload: Record<string, unknown>, att?: InstitutionFileAttachment, prefix = ''): void {
  if (!att) return;
  const k = (name: string) => (prefix ? `${prefix}_${name}` : name);
  if (att.file_name) payload[k('file_name')] = clamp(att.file_name, 255);
  if (att.file_type) payload[k('file_type')] = clamp(att.file_type, 120);
  if (typeof att.file_size === 'number') payload[k('file_size')] = att.file_size;
  if (att.storage_path) payload[k('storage_path')] = clamp(att.storage_path, 400);
  if (att.storage_mode) payload[k('storage_mode')] = att.storage_mode;
  if (typeof att.file_parts === 'number') payload[k('file_parts')] = att.file_parts;
}

// --- Institutions CRUD ---

export async function listAuthorizedInstitutions(actor: PortalUser): Promise<Institution[]> {
  try {
    const allowed = actor.allowed_institutions || [];
    if (actor.role === 'master_admin' || allowed.includes('*')) {
      const snap = await getDocs(
        query(collection(db, 'institutions'), orderBy('nome_fantasia', 'asc'), limit(100))
      );
      return snap.docs.map((d) => hydrateInstitution(d.id, d.data() as Record<string, unknown>));
    }

    if (allowed.length === 0) return [];
    const results: Institution[] = [];
    for (const instId of allowed.slice(0, 50)) {
      if (!instId || instId === '*') continue;
      try {
        const snap = await getDoc(doc(db, 'institutions', instId));
        if (snap.exists()) {
          results.push(hydrateInstitution(snap.id, snap.data() as Record<string, unknown>));
        }
      } catch {
        // Isolamento: ignora IDs sem permissão
      }
    }
    return results.sort((a, b) => a.nome_fantasia.localeCompare(b.nome_fantasia, 'pt-BR'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'institutions');
  }
}

export interface UpsertInstitutionInput {
  id?: string;
  entity_type?: InstitutionEntityType;
  segmento?: string;
  nome_fantasia: string;
  razao_social: string;
  cnpj: string;
  municipio_sede: string;
  uf: string;
  status: InstitutionStatus;
  cnd_alerta_dias_padrao: number;
  responsavel_legal?: string;
  email_contato?: string;
  telefone_contato?: string;
  observacoes?: string;
}

export async function saveInstitution(
  actor: PortalUser,
  input: UpsertInstitutionInput
): Promise<Institution> {
  const isNew = !input.id;
  const entityType: InstitutionEntityType =
    input.entity_type === 'parceiro' ? 'parceiro' : 'instituicao';
  const instId = input.id || cleanId(entityType === 'parceiro' ? 'parc' : 'inst');
  const docRef = doc(db, 'institutions', instId);
  const labelSingular = entityType === 'parceiro' ? 'Cliente / Parceiro' : 'Instituição';
  const routePrefix = entityType === 'parceiro' ? '/clientes-parceiros' : '/instituicoes';

  try {
    const payload: Record<string, unknown> = {
      entity_type: entityType,
      segmento: clamp(input.segmento, 80),
      nome_fantasia: clamp(input.nome_fantasia, 200),
      razao_social: clamp(input.razao_social || input.nome_fantasia, 220),
      cnpj: clamp(input.cnpj, 24),
      municipio_sede: clamp(input.municipio_sede, 160),
      uf: clamp(input.uf || 'SC', 2).toUpperCase(),
      status: input.status === 'inativo' ? 'inativo' : 'ativo',
      cnd_alerta_dias_padrao: Math.max(1, Math.min(365, Math.round(Number(input.cnd_alerta_dias_padrao) || 30))),
      responsavel_legal: clamp(input.responsavel_legal, 160),
      email_contato: clamp(input.email_contato, 120),
      telefone_contato: clamp(input.telefone_contato, 40),
      observacoes: clamp(input.observacoes, 1500),
      updated_at: serverTimestamp(),
      updated_by_uid: actor.uid,
    };

    if (isNew) {
      payload.id = instId;
      payload.created_at = serverTimestamp();
      payload.created_by_uid = actor.uid;
      payload.created_by_nome = clamp(actor.nome, 160);
      await setDoc(docRef, payload);
    } else {
      await updateDoc(docRef, payload);
    }

    await recordAuditEvent({
      actor,
      institution_id: instId,
      event_type: isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
      target_project_or_unit: clamp(input.nome_fantasia, 160),
      target_entity: entityType === 'parceiro' ? 'partner' : 'institution',
      target_id: instId,
      action_summary: isNew
        ? `${labelSingular} cadastrado(a): ${input.nome_fantasia} (${input.cnpj}).`
        : `${labelSingular} atualizado(a): ${input.nome_fantasia} (status: ${input.status}).`,
      route: `${routePrefix}/${instId}`,
    });

    const snap = await getDoc(docRef);
    return hydrateInstitution(instId, snap.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `institutions/${instId}`);
  }
}

export async function toggleInstitutionStatus(
  actor: PortalUser,
  institution: Institution
): Promise<Institution> {
  const nextStatus: InstitutionStatus = institution.status === 'ativo' ? 'inativo' : 'ativo';
  const docRef = doc(db, 'institutions', institution.id);
  const isPartner = institution.entity_type === 'parceiro';
  const labelSingular = isPartner ? 'Cliente / Parceiro' : 'Instituição';
  const routePrefix = isPartner ? '/clientes-parceiros' : '/instituicoes';
  try {
    await updateDoc(docRef, {
      status: nextStatus,
      updated_at: serverTimestamp(),
      updated_by_uid: actor.uid,
    });
    await recordAuditEvent({
      actor,
      institution_id: institution.id,
      event_type: 'RECORD_UPDATED',
      target_project_or_unit: institution.nome_fantasia,
      target_entity: isPartner ? 'partner' : 'institution',
      target_id: institution.id,
      action_summary:
        nextStatus === 'inativo'
          ? `${labelSingular} inativado(a)/descadastrado(a): ${institution.nome_fantasia}.`
          : `${labelSingular} reativado(a): ${institution.nome_fantasia}.`,
      route: `${routePrefix}/${institution.id}`,
    });
    const snap = await getDoc(docRef);
    return hydrateInstitution(institution.id, snap.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `institutions/${institution.id}`);
  }
}

export async function deleteInstitutionRecord(
  actor: PortalUser,
  institution: Institution
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'institutions', institution.id));
    await recordAuditEvent({
      actor,
      institution_id: institution.id,
      event_type: 'RECORD_DELETED',
      target_project_or_unit: institution.nome_fantasia,
      target_entity: 'institution',
      target_id: institution.id,
      action_summary: `Instituição excluída: ${institution.nome_fantasia} (${institution.cnpj}).`,
      route: '/instituicoes',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `institutions/${institution.id}`);
  }
}

// --- Subcollection Loader ---

export interface InstitutionBundle {
  documents: InstitutionDocument[];
  cnds: InstitutionCnd[];
  municipalities: Municipality[];
  contracts: InstitutionContract[];
  letters: OfficialLetter[];
}

export async function loadInstitutionBundle(institutionId: string): Promise<InstitutionBundle> {
  const [docsSnap, cndsSnap, munSnap, ctrSnap, letSnap] = await Promise.all([
    getDocs(query(collection(db, 'institutions', institutionId, 'documents'), where('institution_id', '==', institutionId), limit(200))),
    getDocs(query(collection(db, 'institutions', institutionId, 'cnds'), where('institution_id', '==', institutionId), limit(250))),
    getDocs(query(collection(db, 'institutions', institutionId, 'municipalities'), where('institution_id', '==', institutionId), limit(200))),
    getDocs(query(collection(db, 'institutions', institutionId, 'contracts'), where('institution_id', '==', institutionId), limit(200))),
    getDocs(query(collection(db, 'institutions', institutionId, 'official_letters'), where('institution_id', '==', institutionId), limit(250))),
  ]);

  const documents = docsSnap.docs
    .map((d) => hydrateDocument(d.id, institutionId, d.data() as Record<string, unknown>))
    .sort((a, b) => (b.data_documento || '').localeCompare(a.data_documento || '') || (b.created_at || '').localeCompare(a.created_at || ''));

  const cnds = cndsSnap.docs
    .map((d) => hydrateCnd(d.id, institutionId, d.data() as Record<string, unknown>))
    .sort((a, b) => (a.data_vencimento || '').localeCompare(b.data_vencimento || ''));

  const municipalities = munSnap.docs
    .map((d) => hydrateMunicipality(d.id, institutionId, d.data() as Record<string, unknown>))
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));

  const contracts = ctrSnap.docs
    .map((d) => hydrateContract(d.id, institutionId, d.data() as Record<string, unknown>))
    .sort((a, b) => (a.data_fim || '').localeCompare(b.data_fim || ''));

  const letters = letSnap.docs
    .map((d) => hydrateOfficialLetter(d.id, institutionId, d.data() as Record<string, unknown>))
    .sort((a, b) => (b.data_emissao || '').localeCompare(a.data_emissao || ''));

  return { documents, cnds, municipalities, contracts, letters };
}

// --- Institutional Documents ---

export async function saveInstitutionDocument(
  actor: PortalUser,
  institution: Institution,
  input: {
    id?: string;
    titulo: string;
    categoria: InstitutionDocumentCategory;
    data_documento: string;
    versao: string;
    descricao?: string;
    file?: File | null;
    existingDoc?: InstitutionDocument | null;
  }
): Promise<InstitutionDocument> {
  const isNew = !input.id;
  const docId = input.id || cleanId('doc');
  const docRef = doc(db, 'institutions', institution.id, 'documents', docId);

  let uploadedMeta: InstitutionFileAttachment | undefined;
  if (input.file) {
    uploadedMeta = await uploadInstitutionAttachment({
      institutionId: institution.id,
      folder: 'docs',
      subcollection: 'documents',
      docId,
      file: input.file,
      actorUid: actor.uid,
      skipCleanup: isNew,
    });
  }

  const payload: Record<string, unknown> = {
    titulo: clamp(input.titulo, 200),
    categoria: input.categoria,
    data_documento: clampDate(input.data_documento),
    versao: clamp(input.versao || '1.0', 40),
    descricao: clamp(input.descricao, 1500),
    updated_at: serverTimestamp(),
  };
  if (uploadedMeta) {
    attachFields(payload, uploadedMeta);
    payload.uploaded_by_uid = actor.uid;
    payload.uploaded_by_nome = clamp(actor.nome, 160);
  }

  try {
    if (isNew) {
      payload.id = docId;
      payload.institution_id = institution.id;
      payload.uploaded_by_uid = actor.uid;
      payload.uploaded_by_nome = clamp(actor.nome, 160);
      payload.created_at = serverTimestamp();
      await setDoc(docRef, payload);
    } else {
      await updateDoc(docRef, payload);
    }

    await recordAuditEvent({
      actor,
      institution_id: institution.id,
      event_type: uploadedMeta ? 'FILE_UPLOAD' : isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
      target_project_or_unit: institution.nome_fantasia,
      target_entity: 'institution_document',
      target_id: docId,
      action_summary: `${isNew ? 'Documento anexado' : 'Documento atualizado'}: ${input.titulo} (${input.categoria})${uploadedMeta ? ` · Arquivo: ${uploadedMeta.file_name}` : ''}.`,
      route: `/instituicoes/${institution.id}/documentos`,
    });

    const snap = await getDoc(docRef);
    return hydrateDocument(docId, institution.id, snap.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `institutions/${institution.id}/documents/${docId}`);
  }
}

export async function deleteInstitutionDocument(
  actor: PortalUser,
  institution: Institution,
  item: InstitutionDocument
): Promise<void> {
  if (item.file_name) {
    await deleteInstitutionAttachment({
      institutionId: institution.id,
      subcollection: 'documents',
      docId: item.id,
      attachment: item,
    });
  }
  await deleteDoc(doc(db, 'institutions', institution.id, 'documents', item.id));
  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'institution_document',
    target_id: item.id,
    action_summary: `Documento excluído: ${item.titulo} (${item.categoria}).`,
    route: `/instituicoes/${institution.id}/documentos`,
  });
}

// --- CNDs & Certidões ---

export async function saveInstitutionCnd(
  actor: PortalUser,
  institution: Institution,
  input: {
    id?: string;
    tipo_nome: string;
    orgao_emissor: string;
    numero_controle: string;
    data_emissao: string;
    data_vencimento: string;
    dias_para_alerta: number;
    observacoes?: string;
    file?: File | null;
  }
): Promise<InstitutionCnd> {
  const isNew = !input.id;
  const cndId = input.id || cleanId('cnd');
  const cndRef = doc(db, 'institutions', institution.id, 'cnds', cndId);

  let uploadedMeta: InstitutionFileAttachment | undefined;
  if (input.file) {
    uploadedMeta = await uploadInstitutionAttachment({
      institutionId: institution.id,
      folder: 'cnds',
      subcollection: 'cnds',
      docId: cndId,
      file: input.file,
      actorUid: actor.uid,
    });
  }

  const payload: Record<string, unknown> = {
    tipo_nome: clamp(input.tipo_nome, 200),
    orgao_emissor: clamp(input.orgao_emissor, 180),
    numero_controle: clamp(input.numero_controle, 120),
    data_emissao: clampDate(input.data_emissao),
    data_vencimento: clampDate(input.data_vencimento),
    dias_para_alerta: Math.max(0, Math.min(365, Math.round(Number(input.dias_para_alerta) || institution.cnd_alerta_dias_padrao))),
    observacoes: clamp(input.observacoes, 1500),
    updated_at: serverTimestamp(),
  };
  if (uploadedMeta) {
    attachFields(payload, uploadedMeta);
    payload.uploaded_by_uid = actor.uid;
    payload.uploaded_by_nome = clamp(actor.nome, 160);
  }

  if (isNew) {
    payload.id = cndId;
    payload.institution_id = institution.id;
    payload.is_current = true;
    payload.versao = 1;
    payload.parent_cnd_id = null;
    payload.renewed_at = null;
    payload.uploaded_by_uid = actor.uid;
    payload.uploaded_by_nome = clamp(actor.nome, 160);
    payload.created_at = serverTimestamp();
    await setDoc(cndRef, payload);
  } else {
    await updateDoc(cndRef, payload);
  }

  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: uploadedMeta ? 'FILE_UPLOAD' : isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'institution_cnd',
    target_id: cndId,
    action_summary: `${isNew ? 'CND cadastrada' : 'CND atualizada'}: ${input.tipo_nome} (vencimento: ${input.data_vencimento}).`,
    route: `/instituicoes/${institution.id}/cnds`,
  });

  const snap = await getDoc(cndRef);
  return hydrateCnd(cndId, institution.id, snap.data() as Record<string, unknown>);
}

export async function renewInstitutionCnd(
  actor: PortalUser,
  institution: Institution,
  previousCnd: InstitutionCnd,
  input: {
    numero_controle: string;
    data_emissao: string;
    data_vencimento: string;
    dias_para_alerta: number;
    observacoes?: string;
    file?: File | null;
  }
): Promise<InstitutionCnd> {
  const newId = cleanId('cnd');
  const prevRef = doc(db, 'institutions', institution.id, 'cnds', previousCnd.id);
  const newRef = doc(db, 'institutions', institution.id, 'cnds', newId);

  let uploadedMeta: InstitutionFileAttachment | undefined;
  if (input.file) {
    uploadedMeta = await uploadInstitutionAttachment({
      institutionId: institution.id,
      folder: 'cnds',
      subcollection: 'cnds',
      docId: newId,
      file: input.file,
      actorUid: actor.uid,
    });
  }

  const rootId = previousCnd.parent_cnd_id || previousCnd.id;
  const newPayload: Record<string, unknown> = {
    id: newId,
    institution_id: institution.id,
    tipo_nome: previousCnd.tipo_nome,
    orgao_emissor: previousCnd.orgao_emissor,
    numero_controle: clamp(input.numero_controle, 120),
    data_emissao: clampDate(input.data_emissao),
    data_vencimento: clampDate(input.data_vencimento),
    dias_para_alerta: Math.max(0, Math.min(365, Math.round(Number(input.dias_para_alerta) || previousCnd.dias_para_alerta))),
    observacoes: clamp(input.observacoes, 1500),
    is_current: true,
    versao: previousCnd.versao + 1,
    parent_cnd_id: rootId,
    renewed_at: null,
    uploaded_by_uid: actor.uid,
    uploaded_by_nome: clamp(actor.nome, 160),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  };
  if (uploadedMeta) attachFields(newPayload, uploadedMeta);

  const batch = writeBatch(db);
  batch.update(prevRef, {
    is_current: false,
    renewed_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });
  batch.set(newRef, newPayload);
  await batch.commit();

  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: 'RECORD_CREATED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'institution_cnd_renewal',
    target_id: newId,
    action_summary: `CND renovada (v${previousCnd.versao + 1}): ${previousCnd.tipo_nome}. Anterior arquivada no histórico (${previousCnd.data_vencimento} → ${input.data_vencimento}).`,
    route: `/instituicoes/${institution.id}/cnds`,
  });

  const snap = await getDoc(newRef);
  return hydrateCnd(newId, institution.id, snap.data() as Record<string, unknown>);
}

export async function updateInstitutionGlobalCndAlertDays(
  actor: PortalUser,
  institution: Institution,
  diasPadrao: number
): Promise<Institution> {
  const safeDays = Math.max(1, Math.min(365, Math.round(Number(diasPadrao) || 30)));
  const instRef = doc(db, 'institutions', institution.id);
  await updateDoc(instRef, {
    cnd_alerta_dias_padrao: safeDays,
    updated_at: serverTimestamp(),
    updated_by_uid: actor.uid,
  });
  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: 'RECORD_UPDATED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'institution',
    target_id: institution.id,
    action_summary: `Alerta padrão global de CNDs alterado para ${safeDays} dia(s).`,
    route: `/instituicoes/${institution.id}/cnds`,
  });
  const snap = await getDoc(instRef);
  return hydrateInstitution(institution.id, snap.data() as Record<string, unknown>);
}

export async function deleteInstitutionCnd(
  actor: PortalUser,
  institution: Institution,
  item: InstitutionCnd
): Promise<void> {
  if (item.file_name) {
    await deleteInstitutionAttachment({
      institutionId: institution.id,
      subcollection: 'cnds',
      docId: item.id,
      attachment: item,
    });
  }
  await deleteDoc(doc(db, 'institutions', institution.id, 'cnds', item.id));
  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'institution_cnd',
    target_id: item.id,
    action_summary: `CND excluída: ${item.tipo_nome} (v${item.versao}).`,
    route: `/instituicoes/${institution.id}/cnds`,
  });
}

// --- Municipalities ---

export async function saveMunicipality(
  actor: PortalUser,
  institution: Institution,
  input: {
    id?: string;
    nome: string;
    uf: string;
    esfera_orgao: string;
    status: MunicipalityStatus;
    data_protocolo?: string;
    data_qualificacao?: string;
    numero_processo?: string;
    observacoes?: string;
    file?: File | null;
  }
): Promise<Municipality> {
  const isNew = !input.id;
  const munId = input.id || cleanId('mun');
  const munRef = doc(db, 'institutions', institution.id, 'municipalities', munId);

  let uploadedMeta: InstitutionFileAttachment | undefined;
  if (input.file) {
    uploadedMeta = await uploadInstitutionAttachment({
      institutionId: institution.id,
      folder: 'municipalities',
      subcollection: 'municipalities',
      docId: munId,
      file: input.file,
      actorUid: actor.uid,
    });
  }

  const payload: Record<string, unknown> = {
    nome: clamp(input.nome, 160),
    uf: clamp(input.uf || 'SC', 2).toUpperCase(),
    esfera_orgao: clamp(input.esfera_orgao || 'Secretaria Municipal de Saúde', 180),
    status: input.status,
    data_protocolo: input.data_protocolo ? input.data_protocolo.slice(0, 10) : '',
    data_qualificacao: input.data_qualificacao ? input.data_qualificacao.slice(0, 10) : '',
    numero_processo: clamp(input.numero_processo, 120),
    observacoes: clamp(input.observacoes, 1500),
    updated_at: serverTimestamp(),
  };
  if (uploadedMeta) attachFields(payload, uploadedMeta);

  if (isNew) {
    payload.id = munId;
    payload.institution_id = institution.id;
    payload.created_by_uid = actor.uid;
    payload.created_by_nome = clamp(actor.nome, 160);
    payload.created_at = serverTimestamp();
    await setDoc(munRef, payload);
  } else {
    await updateDoc(munRef, payload);
  }

  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'municipality',
    target_id: munId,
    action_summary: `${isNew ? 'Município cadastrado' : 'Município atualizado'}: ${input.nome}/${input.uf} (${input.status}).`,
    route: `/instituicoes/${institution.id}/municipios`,
  });

  const snap = await getDoc(munRef);
  return hydrateMunicipality(munId, institution.id, snap.data() as Record<string, unknown>);
}

export async function inactivateMunicipality(
  actor: PortalUser,
  institution: Institution,
  mun: Municipality
): Promise<Municipality> {
  const munRef = doc(db, 'institutions', institution.id, 'municipalities', mun.id);
  await updateDoc(munRef, {
    status: 'Inativo / Descadastrado',
    updated_at: serverTimestamp(),
  });
  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: 'RECORD_UPDATED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'municipality',
    target_id: mun.id,
    action_summary: `Município inativado/descadastrado: ${mun.nome}/${mun.uf}.`,
    route: `/instituicoes/${institution.id}/municipios`,
  });
  const snap = await getDoc(munRef);
  return hydrateMunicipality(mun.id, institution.id, snap.data() as Record<string, unknown>);
}

export async function deleteMunicipality(
  actor: PortalUser,
  institution: Institution,
  mun: Municipality
): Promise<void> {
  if (mun.file_name) {
    await deleteInstitutionAttachment({
      institutionId: institution.id,
      subcollection: 'municipalities',
      docId: mun.id,
      attachment: mun,
    });
  }
  await deleteDoc(doc(db, 'institutions', institution.id, 'municipalities', mun.id));
  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'municipality',
    target_id: mun.id,
    action_summary: `Município excluído: ${mun.nome}/${mun.uf}.`,
    route: `/instituicoes/${institution.id}/municipios`,
  });
}

// --- Contracts ---

export async function updatePartnerLinkedUnits(
  actor: PortalUser,
  partner: Institution,
  nextUnitIds: string[],
  actionSummary: string
): Promise<Institution> {
  const cleanIds = Array.from(
    new Set(nextUnitIds.map((u) => u.trim()).filter((u) => u.length > 0 && u.length <= 128))
  ).slice(0, 50);
  const instRef = doc(db, 'institutions', partner.id);
  await updateDoc(instRef, {
    linked_unit_ids: cleanIds,
    updated_at: serverTimestamp(),
    updated_by_uid: actor.uid,
  });
  await recordAuditEvent({
    actor,
    institution_id: partner.id,
    event_type: 'RECORD_UPDATED',
    target_project_or_unit: partner.nome_fantasia,
    target_entity: 'partner',
    target_id: partner.id,
    action_summary: actionSummary,
    route: `/clientes-parceiros/${partner.id}/municipios`,
  });
  const snap = await getDoc(instRef);
  return hydrateInstitution(partner.id, snap.data() as Record<string, unknown>);
}

export async function saveInstitutionContract(
  actor: PortalUser,
  institution: Institution,
  input: {
    id?: string;
    municipality_id: string;
    municipality_nome: string;
    unit_id?: string | null;
    unit_nome?: string | null;
    numero_contrato: string;
    objeto: string;
    data_inicio: string;
    data_fim: string;
    dias_para_alerta: number;
    valor_global?: number | null;
    valor_mensal?: number | null;
    status_manual: 'Ativo' | 'Rescindido';
    observacoes?: string;
    file?: File | null;
  }
): Promise<InstitutionContract> {
  const isNew = !input.id;
  const ctrId = input.id || cleanId('ctr');
  const ctrRef = doc(db, 'institutions', institution.id, 'contracts', ctrId);

  let uploadedMeta: InstitutionFileAttachment | undefined;
  if (input.file) {
    uploadedMeta = await uploadInstitutionAttachment({
      institutionId: institution.id,
      folder: 'contracts',
      subcollection: 'contracts',
      docId: ctrId,
      file: input.file,
      actorUid: actor.uid,
      skipCleanup: isNew,
    });
  }

  const payload: Record<string, unknown> = {
    municipality_id: clamp(input.municipality_id, 128),
    municipality_nome: clamp(input.municipality_nome, 160),
    unit_id: input.unit_id ? clamp(input.unit_id, 128) : null,
    unit_nome: input.unit_nome ? clamp(input.unit_nome, 200) : null,
    numero_contrato: clamp(input.numero_contrato, 120),
    objeto: clamp(input.objeto, 600),
    data_inicio: clampDate(input.data_inicio),
    data_fim: clampDate(input.data_fim),
    dias_para_alerta: Math.max(0, Math.min(365, Math.round(Number(input.dias_para_alerta) || 30))),
    valor_global: typeof input.valor_global === 'number' && !Number.isNaN(input.valor_global) ? input.valor_global : null,
    valor_mensal: typeof input.valor_mensal === 'number' && !Number.isNaN(input.valor_mensal) ? input.valor_mensal : null,
    status_manual: input.status_manual === 'Rescindido' ? 'Rescindido' : 'Ativo',
    observacoes: clamp(input.observacoes, 1500),
    updated_at: serverTimestamp(),
  };
  if (uploadedMeta) {
    attachFields(payload, uploadedMeta);
    payload.uploaded_by_uid = actor.uid;
    payload.uploaded_by_nome = clamp(actor.nome, 160);
  }

  if (isNew) {
    payload.id = ctrId;
    payload.institution_id = institution.id;
    payload.uploaded_by_uid = actor.uid;
    payload.uploaded_by_nome = clamp(actor.nome, 160);
    payload.created_at = serverTimestamp();
    await setDoc(ctrRef, payload);
  } else {
    await updateDoc(ctrRef, payload);
  }

  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: uploadedMeta ? 'FILE_UPLOAD' : isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: `${institution.nome_fantasia} · ${input.municipality_nome}`.slice(0, 160),
    target_entity: 'institution_contract',
    target_id: ctrId,
    action_summary: `${isNew ? 'Contrato cadastrado' : 'Contrato atualizado'}: ${input.numero_contrato} (${input.municipality_nome}).`,
    route: `/instituicoes/${institution.id}/contratos`,
  });

  const snap = await getDoc(ctrRef);
  return hydrateContract(ctrId, institution.id, snap.data() as Record<string, unknown>);
}

export async function deleteInstitutionContract(
  actor: PortalUser,
  institution: Institution,
  item: InstitutionContract
): Promise<void> {
  if (item.file_name) {
    await deleteInstitutionAttachment({
      institutionId: institution.id,
      subcollection: 'contracts',
      docId: item.id,
      attachment: item,
    });
  }
  await deleteDoc(doc(db, 'institutions', institution.id, 'contracts', item.id));
  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'institution_contract',
    target_id: item.id,
    action_summary: `Contrato excluído: ${item.numero_contrato} (${item.municipality_nome}).`,
    route: `/instituicoes/${institution.id}/contratos`,
  });
}

// --- Official Letters (Ofícios) ---

export async function saveOfficialLetter(
  actor: PortalUser,
  institution: Institution,
  input: {
    id?: string;
    municipality_id: string;
    municipality_nome: string;
    unit_id?: string | null;
    unit_nome?: string | null;
    contract_id?: string | null;
    contract_numero?: string | null;
    tipo_documento?: OfficialLetterDocType;
    valor_estimado?: number | null;
    data_validade?: string | null;
    numero_ano: string;
    data_emissao: string;
    assunto: string;
    destinatario: string;
    status: OfficialLetterStatus;
    observacoes?: string;
    letterFile?: File | null;
    proofFile?: File | null;
  }
): Promise<OfficialLetter> {
  const isNew = !input.id;
  const letterId = input.id || cleanId('ofi');
  const letterRef = doc(db, 'institutions', institution.id, 'official_letters', letterId);

  let letterMeta: InstitutionFileAttachment | undefined;
  if (input.letterFile) {
    letterMeta = await uploadInstitutionAttachment({
      institutionId: institution.id,
      folder: 'official_letters',
      subcollection: 'official_letters',
      docId: letterId,
      file: input.letterFile,
      actorUid: actor.uid,
      partSubcollection: 'arquivo_partes',
      filePrefix: 'oficio',
      skipCleanup: isNew,
    });
  }

  let proofMeta: InstitutionFileAttachment | undefined;
  if (input.proofFile) {
    proofMeta = await uploadInstitutionAttachment({
      institutionId: institution.id,
      folder: 'official_letters',
      subcollection: 'official_letters',
      docId: letterId,
      file: input.proofFile,
      actorUid: actor.uid,
      partSubcollection: 'proof_partes',
      filePrefix: 'comprovante',
      skipCleanup: isNew,
    });
  }

  const docType: OfficialLetterDocType =
    input.tipo_documento && OFFICIAL_LETTER_DOC_TYPES.includes(input.tipo_documento)
      ? input.tipo_documento
      : 'Ofício';
  const validadeClean =
    input.data_validade && /^\d{4}-\d{2}-\d{2}$/.test(input.data_validade.trim())
      ? input.data_validade.trim()
      : null;

  const payload: Record<string, unknown> = {
    municipality_id: clamp(input.municipality_id, 128),
    municipality_nome: clamp(input.municipality_nome, 160),
    unit_id: input.unit_id ? clamp(input.unit_id, 128) : null,
    unit_nome: input.unit_nome ? clamp(input.unit_nome, 200) : null,
    contract_id: input.contract_id ? clamp(input.contract_id, 128) : null,
    contract_numero: input.contract_numero ? clamp(input.contract_numero, 120) : null,
    tipo_documento: docType,
    valor_estimado:
      typeof input.valor_estimado === 'number' && !Number.isNaN(input.valor_estimado) && input.valor_estimado >= 0
        ? input.valor_estimado
        : null,
    data_validade: validadeClean,
    numero_ano: clamp(input.numero_ano, 80),
    data_emissao: clampDate(input.data_emissao),
    assunto: clamp(input.assunto, 300),
    destinatario: clamp(input.destinatario, 200),
    status: input.status,
    observacoes: clamp(input.observacoes, 1500),
    updated_at: serverTimestamp(),
  };

  if (letterMeta) {
    attachFields(payload, letterMeta);
    payload.uploaded_by_uid = actor.uid;
    payload.uploaded_by_nome = clamp(actor.nome, 160);
  }
  if (proofMeta) {
    attachFields(payload, proofMeta, 'proof');
  }

  if (isNew) {
    payload.id = letterId;
    payload.institution_id = institution.id;
    payload.uploaded_by_uid = actor.uid;
    payload.uploaded_by_nome = clamp(actor.nome, 160);
    payload.created_at = serverTimestamp();
    await setDoc(letterRef, payload);
  } else {
    await updateDoc(letterRef, payload);
  }

  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: letterMeta || proofMeta ? 'FILE_UPLOAD' : isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: `${institution.nome_fantasia} · ${input.municipality_nome}`.slice(0, 160),
    target_entity: 'official_letter',
    target_id: letterId,
    action_summary: `${isNew ? `${docType} cadastrado` : `${docType} atualizado`}: ${input.numero_ano} — ${input.assunto} (${input.status}).`,
    route: `/instituicoes/${institution.id}/oficios`,
  });

  const snap = await getDoc(letterRef);
  return hydrateOfficialLetter(letterId, institution.id, snap.data() as Record<string, unknown>);
}

export async function deleteOfficialLetter(
  actor: PortalUser,
  institution: Institution,
  item: OfficialLetter
): Promise<void> {
  if (item.file_name) {
    await deleteInstitutionAttachment({
      institutionId: institution.id,
      subcollection: 'official_letters',
      docId: item.id,
      attachment: item,
      partSubcollection: 'arquivo_partes',
    });
  }
  if (item.proof_file_name) {
    await deleteInstitutionAttachment({
      institutionId: institution.id,
      subcollection: 'official_letters',
      docId: item.id,
      attachment: {
        file_name: item.proof_file_name,
        storage_path: item.proof_storage_path,
        storage_mode: item.proof_storage_mode,
      },
      partSubcollection: 'proof_partes',
    });
  }
  await deleteDoc(doc(db, 'institutions', institution.id, 'official_letters', item.id));
  await recordAuditEvent({
    actor,
    institution_id: institution.id,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: institution.nome_fantasia,
    target_entity: 'official_letter',
    target_id: item.id,
    action_summary: `Ofício excluído: ${item.numero_ano} (${item.municipality_nome}).`,
    route: `/instituicoes/${institution.id}/oficios`,
  });
}
