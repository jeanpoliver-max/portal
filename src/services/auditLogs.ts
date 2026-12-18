import {
  Timestamp,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { AuditEventType, AuditLogEntry, PortalUser } from '../types/dashboard';
import { escapeCSVField, generateId } from '../utils/temporal';

export const LGPD_CURRENT_VERSION = '2026.1';

function clampStr(val: string | null | undefined, max: number, fallback = ''): string {
  const s = (val ?? '').trim() || fallback;
  return s.length > max ? s.slice(0, max) : s;
}

export function formatTimestampSaoPaulo(isoUtc: string | null | undefined): string {
  if (!isoUtc) return '—';
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return String(isoUtc);
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
}

export function formatTimestampUtc(isoUtc: string | null | undefined): string {
  if (!isoUtc) return '—';
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return String(isoUtc);
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function firestoreTimestampToIso(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return null;
}

export interface RecordAuditParams {
  actor?: PortalUser | null;
  fallbackActor?: {
    uid: string;
    nome?: string | null;
    email?: string | null;
    empresa?: string;
    setor_unidade?: string;
  };
  event_type: AuditEventType;
  target_project_or_unit: string;
  target_entity: string;
  target_id: string;
  action_summary: string;
  route?: string;
  institution_id?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export async function recordAuditEvent(params: RecordAuditParams): Promise<void> {
  const uid = params.actor?.uid || params.fallbackActor?.uid || auth.currentUser?.uid;
  if (!uid) return;

  const logId = generateId('log').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const actorNome = clampStr(
    params.actor?.nome || params.fallbackActor?.nome || auth.currentUser?.displayName || auth.currentUser?.email,
    160,
    'Usuário Autenticado'
  );
  const actorEmail = clampStr(
    params.actor?.email || params.fallbackActor?.email || auth.currentUser?.email,
    120,
    ''
  );
  const empresa = clampStr(
    params.actor?.empresa || params.fallbackActor?.empresa,
    160,
    'Não informada'
  );
  const setorUnidade = clampStr(
    params.actor?.setor_unidade || params.fallbackActor?.setor_unidade,
    160,
    'Geral'
  );
  const currentRoute = clampStr(
    params.route || (typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : '/'),
    200,
    '/'
  );

  const sanitizedMeta: Record<string, string | number | boolean | null> = {};
  if (params.metadata) {
    Object.entries(params.metadata)
      .slice(0, 12)
      .forEach(([k, v]) => {
        const cleanKey = clampStr(k, 40);
        if (!cleanKey) return;
        if (typeof v === 'string') {
          sanitizedMeta[cleanKey] = clampStr(v, 180);
        } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
          sanitizedMeta[cleanKey] = v;
        }
      });
  }

  const payload: Record<string, unknown> = {
    id: logId,
    timestamp: serverTimestamp(),
    actor_uid: uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
    actor_nome: actorNome,
    actor_email: actorEmail,
    empresa,
    setor_unidade: setorUnidade,
    event_type: params.event_type,
    target_project_or_unit: clampStr(params.target_project_or_unit, 160, 'portal'),
    target_entity: clampStr(params.target_entity, 80, 'sistema'),
    target_id: clampStr(params.target_id, 160, '-'),
    action_summary: clampStr(params.action_summary, 500, params.event_type),
    route: currentRoute,
  };

  if (params.institution_id && params.institution_id.trim()) {
    payload.institution_id = params.institution_id
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 128);
  }

  if (Object.keys(sanitizedMeta).length > 0) {
    payload.metadata = sanitizedMeta;
  }

  try {
    await setDoc(doc(db, 'audit_logs', logId), payload);
  } catch (err) {
    console.warn('Falha ao gravar log de auditoria:', err);
  }
}

export async function fetchAuditLogs(maxLogs = 500): Promise<AuditLogEntry[]> {
  const q = query(
    collection(db, 'audit_logs'),
    orderBy('timestamp', 'desc'),
    limit(maxLogs)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => {
    const raw = d.data() as Record<string, unknown>;
    return {
      id: String(raw.id || d.id),
      timestamp: firestoreTimestampToIso(raw.timestamp) || new Date().toISOString(),
      actor_uid: String(raw.actor_uid || ''),
      actor_nome: String(raw.actor_nome || ''),
      actor_email: String(raw.actor_email || ''),
      empresa: String(raw.empresa || ''),
      setor_unidade: String(raw.setor_unidade || ''),
      event_type: raw.event_type as AuditEventType,
      target_project_or_unit: String(raw.target_project_or_unit || ''),
      target_entity: String(raw.target_entity || ''),
      target_id: String(raw.target_id || ''),
      action_summary: String(raw.action_summary || ''),
      route: String(raw.route || '/'),
      institution_id: raw.institution_id ? String(raw.institution_id) : null,
      metadata:
        raw.metadata && typeof raw.metadata === 'object'
          ? (raw.metadata as Record<string, string | number | boolean | null>)
          : undefined,
    };
  });
}

export const AUDIT_EVENT_LABELS: Record<AuditEventType, string> = {
  LOGIN_SUCESSO: 'Login com Sucesso',
  LOGIN_BLOQUEADO_EXPIRADO: 'Login Bloqueado (Expirado)',
  LOGIN_BLOQUEADO_INATIVO: 'Login Bloqueado (Inativo / Não Cadastrado)',
  LOGOUT: 'Logout / Saída',
  PAGE_VIEW: 'Visualização de Página',
  USER_CREATED: 'Usuário Cadastrado',
  USER_UPDATED: 'Usuário Atualizado',
  USER_INACTIVATED: 'Usuário Inativado',
  PERMISSION_CHANGED: 'Permissões Alteradas',
  RECORD_CREATED: 'Registro Criado',
  RECORD_UPDATED: 'Registro Atualizado',
  RECORD_DELETED: 'Registro Excluído',
  FILE_UPLOAD: 'Upload de Arquivo',
  FILE_DOWNLOAD: 'Download de Arquivo',
  LGPD_ACCEPTED: 'Aceite de Termos LGPD',
};

export function exportAuditLogsCsv(logs: AuditLogEntry[]): void {
  const headers = [
    'ID',
    'Data/Hora (America/Sao_Paulo)',
    'Timestamp UTC',
    'Evento',
    'Usuário (Nome)',
    'E-mail',
    'UID',
    'Empresa',
    'Setor/Unidade',
    'Projeto/Unidade Alvo',
    'Entidade',
    'ID Alvo',
    'ID Instituição',
    'Resumo da Ação',
    'Rota',
    'Metadados',
  ];

  const lines = [
    headers.map(escapeCSVField).join(';'),
    ...logs.map((l) =>
      [
        l.id,
        formatTimestampSaoPaulo(l.timestamp),
        formatTimestampUtc(l.timestamp),
        `${l.event_type} (${AUDIT_EVENT_LABELS[l.event_type] || l.event_type})`,
        l.actor_nome,
        l.actor_email,
        l.actor_uid,
        l.empresa,
        l.setor_unidade,
        l.target_project_or_unit,
        l.target_entity,
        l.target_id,
        l.institution_id || '',
        l.action_summary,
        l.route,
        l.metadata ? JSON.stringify(l.metadata) : '',
      ]
        .map(escapeCSVField)
        .join(';')
    ),
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\n')], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `auditoria-portal-hemera-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
