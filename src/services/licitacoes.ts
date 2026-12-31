import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
} from '../firebase';
import {
  LicitacaoAiExtractionResult,
  LicitacaoModalidade,
  LicitacaoRecord,
  LicitacaoStatusAnalise,
  PortalUser,
} from '../types/dashboard';
import { recordAuditEvent } from './auditLogs';

export const LICITACAO_MODALIDADES: LicitacaoModalidade[] = [
  'Pregão Eletrônico',
  'Concorrência',
  'Dispensa',
  'Credenciamento',
  'Chamamento Público / Credenciamento',
  'Outro',
];

export const LICITACAO_STATUS_ANALISE: LicitacaoStatusAnalise[] = [
  'Não Analisado',
  'Em Análise',
  'Apto / Participar',
  'Descartado',
  'Em Disputa',
  'Homologado',
  'Encerrado',
];

export const ESTADOS_BR = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;

export const MAX_EDITAL_PDF_BYTES = 12 * 1024 * 1024; // 12 MB

const COLLECTION_PATH = 'licitacoes';

function tsToIso(val: unknown): string {
  if (!val) return '';
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && 'seconds' in (val as Record<string, unknown>)) {
    const secs = Number((val as { seconds?: unknown }).seconds);
    if (Number.isFinite(secs)) return new Date(secs * 1000).toISOString();
  }
  return '';
}

function clampStr(val: string | null | undefined, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function normalizeSafeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 1000);
    }
    return '';
  } catch {
    return '';
  }
}

function normalizeDataSessao(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  const match = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  return match ? `${match[1]}T${match[2]}` : '';
}

function normalizeUf(raw: string): string {
  const s = raw.trim().toUpperCase().replace(/[^A-Z]/g, '');
  return (ESTADOS_BR as readonly string[]).includes(s) ? s : '';
}

function normalizeValor(val: number | null | undefined): number | null {
  if (val === null || val === undefined || !Number.isFinite(val) || val < 0) return null;
  return Math.round(val * 100) / 100;
}

function mapDocToLicitacao(id: string, raw: Record<string, unknown>): LicitacaoRecord {
  const modalidadeRaw = String(raw.modalidade || 'Outro');
  const modalidade: LicitacaoModalidade = (
    LICITACAO_MODALIDADES as readonly string[]
  ).includes(modalidadeRaw)
    ? (modalidadeRaw as LicitacaoModalidade)
    : 'Outro';

  const statusRaw = String(raw.status_analise || 'Não Analisado');
  const status_analise: LicitacaoStatusAnalise = (
    LICITACAO_STATUS_ANALISE as readonly string[]
  ).includes(statusRaw)
    ? (statusRaw as LicitacaoStatusAnalise)
    : 'Não Analisado';

  return {
    id,
    numero_edital: String(raw.numero_edital || ''),
    orgao: String(raw.orgao || ''),
    estado: String(raw.estado || ''),
    municipio: String(raw.municipio || ''),
    modalidade,
    data_sessao: String(raw.data_sessao || ''),
    valor_estimado:
      typeof raw.valor_estimado === 'number' && Number.isFinite(raw.valor_estimado)
        ? raw.valor_estimado
        : null,
    resumo: String(raw.resumo || ''),
    status_analise,
    arquivo_origem: String(raw.arquivo_origem || ''),
    arquivo_tamanho_bytes:
      typeof raw.arquivo_tamanho_bytes === 'number' && Number.isFinite(raw.arquivo_tamanho_bytes)
        ? raw.arquivo_tamanho_bytes
        : null,
    origem_carregamento: String(raw.origem_carregamento || ''),
    data_importacao: String(raw.data_importacao || ''),
    link_drive: String(raw.link_drive || ''),
    caminho_drive: String(raw.caminho_drive || ''),
    unidade_id: String(raw.unidade_id || ''),
    unidade_nome: String(raw.unidade_nome || ''),
    participantes_ids: Array.isArray(raw.participantes_ids)
      ? raw.participantes_ids.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 30)
      : [],
    participantes_nomes: Array.isArray(raw.participantes_nomes)
      ? raw.participantes_nomes.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 30)
      : [],
    preenchido_por_ia: Boolean(raw.preenchido_por_ia),
    observacoes: String(raw.observacoes || ''),
    created_by_uid: String(raw.created_by_uid || ''),
    created_by_nome: String(raw.created_by_nome || ''),
    created_at: tsToIso(raw.created_at),
    updated_by_uid: String(raw.updated_by_uid || ''),
    updated_by_nome: String(raw.updated_by_nome || ''),
    updated_at: tsToIso(raw.updated_at),
  };
}

export async function listLicitacoes(): Promise<LicitacaoRecord[]> {
  try {
    const q = query(
      collection(db, COLLECTION_PATH),
      orderBy('created_at', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapDocToLicitacao(d.id, d.data() as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, COLLECTION_PATH);
  }
}

export interface SaveLicitacaoInput {
  id?: string;
  numero_edital: string;
  orgao: string;
  estado: string;
  municipio: string;
  modalidade: LicitacaoModalidade;
  data_sessao: string;
  valor_estimado: number | null;
  resumo: string;
  status_analise: LicitacaoStatusAnalise;
  arquivo_origem: string;
  arquivo_tamanho_bytes: number | null;
  origem_carregamento: string;
  data_importacao: string;
  link_drive: string;
  caminho_drive: string;
  unidade_id?: string;
  unidade_nome?: string;
  participantes_ids?: string[];
  participantes_nomes?: string[];
  preenchido_por_ia: boolean;
  observacoes?: string;
}

export async function saveLicitacao(
  input: SaveLicitacaoInput,
  actor: PortalUser
): Promise<LicitacaoRecord> {
  const isNew = !input.id;
  const docId =
    input.id ||
    `lic_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const docPath = `${COLLECTION_PATH}/${docId}`;

  const numero_edital = clampStr(input.numero_edital, 120);
  const orgao = clampStr(input.orgao, 240);
  if (!numero_edital && !orgao) {
    throw new Error('Informe ao menos o Número do Edital ou o Órgão contratante antes de salvar.');
  }

  const sharedPayload = {
    numero_edital,
    orgao,
    estado: normalizeUf(input.estado),
    municipio: clampStr(input.municipio, 160),
    modalidade: (LICITACAO_MODALIDADES as readonly string[]).includes(input.modalidade)
      ? input.modalidade
      : ('Outro' as LicitacaoModalidade),
    data_sessao: normalizeDataSessao(input.data_sessao),
    valor_estimado: normalizeValor(input.valor_estimado),
    resumo: clampStr(input.resumo, 6000),
    status_analise: (LICITACAO_STATUS_ANALISE as readonly string[]).includes(input.status_analise)
      ? input.status_analise
      : ('Não Analisado' as LicitacaoStatusAnalise),
    arquivo_origem: clampStr(input.arquivo_origem, 260),
    arquivo_tamanho_bytes:
      typeof input.arquivo_tamanho_bytes === 'number' &&
      Number.isFinite(input.arquivo_tamanho_bytes) &&
      input.arquivo_tamanho_bytes >= 0
        ? Math.round(input.arquivo_tamanho_bytes)
        : null,
    origem_carregamento: clampStr(input.origem_carregamento, 320),
    data_importacao: clampStr(input.data_importacao, 40),
    link_drive: normalizeSafeUrl(input.link_drive),
    caminho_drive: clampStr(input.caminho_drive, 500),
    unidade_id: clampStr(input.unidade_id, 128),
    unidade_nome: clampStr(input.unidade_nome, 200),
    participantes_ids: Array.from(
      new Set(
        (input.participantes_ids || [])
          .map((id) => clampStr(id, 128))
          .filter((id) => /^[a-zA-Z0-9_-]+$/.test(id))
      )
    ).slice(0, 30),
    participantes_nomes: Array.from(
      new Set(
        (input.participantes_nomes || [])
          .map((name) => clampStr(name, 200))
          .filter(Boolean)
      )
    ).slice(0, 30),
    preenchido_por_ia: Boolean(input.preenchido_por_ia),
    observacoes: clampStr(input.observacoes, 2000),
    updated_by_uid: actor.uid,
    updated_by_nome: clampStr(actor.nome, 160) || actor.email,
    updated_at: serverTimestamp(),
  };

  try {
    if (isNew) {
      await setDoc(doc(db, COLLECTION_PATH, docId), {
        id: docId,
        ...sharedPayload,
        created_by_uid: actor.uid,
        created_by_nome: clampStr(actor.nome, 160) || actor.email,
        created_at: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, COLLECTION_PATH, docId), sharedPayload);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, docPath);
  }

  void recordAuditEvent({
    actor,
    event_type: isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: sharedPayload.unidade_id || 'portal-licitacoes',
    target_entity: 'licitacoes',
    target_id: docId,
    action_summary: `${isNew ? 'Cadastrada' : 'Atualizada'} licitação ${
      sharedPayload.numero_edital || sharedPayload.orgao
    } (${sharedPayload.status_analise})${
      sharedPayload.preenchido_por_ia ? ' · Importada com IA' : ''
    }.`,
    route: '/admin/licitacoes',
    metadata: {
      modalidade: sharedPayload.modalidade,
      estado: sharedPayload.estado || null,
      status_analise: sharedPayload.status_analise,
      preenchido_por_ia: sharedPayload.preenchido_por_ia,
    },
  });

  const nowIso = new Date().toISOString();
  return {
    id: docId,
    ...sharedPayload,
    created_by_uid: actor.uid,
    created_by_nome: clampStr(actor.nome, 160) || actor.email,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export async function deleteLicitacao(
  record: LicitacaoRecord,
  actor: PortalUser
): Promise<void> {
  const docPath = `${COLLECTION_PATH}/${record.id}`;
  try {
    await deleteDoc(doc(db, COLLECTION_PATH, record.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }

  void recordAuditEvent({
    actor,
    event_type: 'RECORD_DELETED',
    target_project_or_unit: record.unidade_id || 'portal-licitacoes',
    target_entity: 'licitacoes',
    target_id: record.id,
    action_summary: `Excluída licitação ${record.numero_edital || record.orgao}.`,
    route: '/admin/licitacoes',
  });
}

export class EditalAiError extends Error {
  suggestTextMode: boolean;

  constructor(message: string, suggestTextMode = false) {
    super(message);
    this.name = 'EditalAiError';
    this.suggestTextMode = suggestTextMode;
  }
}

export async function analyzeEditalWithAi(
  payload:
    | { mode: 'pdf'; pdfBase64: string; fileName: string }
    | { mode: 'text'; text: string }
): Promise<LicitacaoAiExtractionResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new EditalAiError(
      'Sessão expirada. Faça login novamente antes de analisar o edital com IA.',
      false
    );
  }

  const idToken = await currentUser.getIdToken();
  const configuredBase = (
    (import.meta.env.VITE_API_BASE_URL as string | undefined) || ''
  )
    .trim()
    .replace(/\/+$/, '');
  const endpointUrl = configuredBase
    ? `${configuredBase}/api/licitacoes/analisar-edital`
    : '/api/licitacoes/analisar-edital';

  let response: Response;
  try {
    response = await fetch(endpointUrl, {
      method: 'POST',
      credentials: configuredBase ? 'omit' : 'include',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new EditalAiError(
      'Não foi possível conectar ao servidor de análise com IA. Verifique sua conexão ou tente novamente usando a aba "Colar Texto / Primeira Página".',
      payload.mode === 'pdf'
    );
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (response.status === 413) {
      throw new EditalAiError(
        'O arquivo PDF excede o limite aceito pelo servidor. Use a aba "Colar Texto / Primeira Página" com o preâmbulo e o objeto do edital.',
        true
      );
    }
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new EditalAiError(
        'O servidor de análise com IA está iniciando ou temporariamente ocupado. Aguarde alguns segundos e clique novamente.',
        payload.mode === 'pdf'
      );
    }
    const host = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
    const isStaticGithubHost =
      !configuredBase &&
      (host.includes('hemeragestao.com.br') || host.includes('github.io'));

    if (isStaticGithubHost) {
      throw new EditalAiError(
        'Você está acessando pelo GitHub Pages (portal.hemeragestao.com.br), que é estático e não executa a IA. Para usar o Importar Edital com IA sem custo, faça a importação pela aba de Preview aqui dentro do AI Studio — ao salvar, ela aparece automaticamente no portal.',
        false
      );
    }

    throw new EditalAiError(
      `O servidor retornou uma resposta inesperada (HTTP ${response.status} em ${host || 'preview'}). Atualize o preview do AI Studio (F5) e tente novamente.`,
      payload.mode === 'pdf'
    );
  }

  const body = (await response.json()) as {
    ok?: boolean;
    data?: LicitacaoAiExtractionResult;
    error?: string;
    suggestTextMode?: boolean;
  };

  if (!response.ok || !body.ok || !body.data) {
    throw new EditalAiError(
      body.error ||
        'Não foi possível analisar o edital automaticamente. Tente novamente ou use a aba "Colar Texto / Primeira Página".',
      Boolean(body.suggestTextMode ?? payload.mode === 'pdf')
    );
  }

  return body.data;
}
