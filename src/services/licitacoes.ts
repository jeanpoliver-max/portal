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
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
} from '../firebase';
import {
  LicitacaoAiExtractionResult,
  LicitacaoDocumentoLink,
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
export const MAX_RESUMO_PDF_BYTES = 5 * 1024 * 1024; // 5 MB (PDF de resumo 1-2 páginas)
const RESUMO_PDF_CHUNK_CHARS = 550_000;

export const LICITACAO_DOCUMENTO_TIPOS = [
  'Edital Principal',
  'Termo de Referência',
  'Planilha / Orçamento',
  'Minuta de Contrato',
  'Retificação / Errata',
  'Esclarecimento / Impugnação',
  'Anexo / Outro',
] as const;

const COLLECTION_PATH = 'licitacoes';
const RESUMO_PARTES_SUBCOLLECTION = 'resumo_partes';

export function validateResumoPdfFile(file: File): string | null {
  if (!file || file.size <= 0) {
    return 'O arquivo PDF de resumo está vazio.';
  }
  const isPdf =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf) {
    return 'Envie o documento de resumo no formato PDF (.pdf).';
  }
  if (file.size > MAX_RESUMO_PDF_BYTES) {
    return 'O PDF de resumo excede o limite de 5 MB. Salve o edital completo no Google Drive e anexe aqui apenas o resumo de 1 a 2 páginas.';
  }
  return null;
}

function sanitizePdfFileName(raw: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._\-\s]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  if (!cleaned) return 'resumo_licitacao.pdf';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

function readFileAsBase64Pure(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo PDF de resumo.'));
    reader.readAsDataURL(file);
  });
}

function base64ToPdfBlob(base64: string, mimeType = 'application/pdf'): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/pdf' });
}

function sanitizeDocumentosLinks(raw: unknown): LicitacaoDocumentoLink[] {
  if (!Array.isArray(raw)) return [];
  const result: LicitacaoDocumentoLink[] = [];
  for (let i = 0; i < raw.length && result.length < 15; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const url = normalizeSafeUrl(String(obj.url || ''));
    const titulo = clampStr(String(obj.titulo || ''), 200);
    if (!url || !titulo) continue;
    const rawId = clampStr(String(obj.id || ''), 128).replace(/[^a-zA-Z0-9_-]/g, '_');
    const id = rawId || `doc_${Date.now().toString(36)}_${i + 1}`;
    const tipo = clampStr(String(obj.tipo || 'Anexo / Outro'), 80) || 'Anexo / Outro';
    result.push({ id, tipo, titulo, url });
  }
  return result;
}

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
    documentos_links: sanitizeDocumentosLinks(raw.documentos_links),
    resumo_pdf_nome: String(raw.resumo_pdf_nome || ''),
    resumo_pdf_tipo: String(raw.resumo_pdf_tipo || ''),
    resumo_pdf_tamanho:
      typeof raw.resumo_pdf_tamanho === 'number' && Number.isFinite(raw.resumo_pdf_tamanho)
        ? raw.resumo_pdf_tamanho
        : null,
    resumo_pdf_partes:
      typeof raw.resumo_pdf_partes === 'number' && Number.isFinite(raw.resumo_pdf_partes)
        ? raw.resumo_pdf_partes
        : null,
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
  documentos_links?: LicitacaoDocumentoLink[];
  resumo_pdf_nome?: string;
  resumo_pdf_tipo?: string;
  resumo_pdf_tamanho?: number | null;
  resumo_pdf_partes?: number | null;
  resumo_pdf_file?: File | null;
  remove_resumo_pdf?: boolean;
  unidade_id?: string;
  unidade_nome?: string;
  participantes_ids?: string[];
  participantes_nomes?: string[];
  preenchido_por_ia: boolean;
  observacoes?: string;
}

async function deleteResumoPdfParts(docId: string): Promise<void> {
  const partsCol = collection(db, COLLECTION_PATH, docId, RESUMO_PARTES_SUBCOLLECTION);
  const snap = await getDocs(query(partsCol, where('ordem', '>=', 1), limit(30)));
  if (snap.empty) return;
  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

async function writeResumoPdfParts(
  docId: string,
  chunks: string[],
  actorUid: string
): Promise<void> {
  const batch = writeBatch(db);
  chunks.forEach((conteudo, idx) => {
    const partId = `parte_${String(idx + 1).padStart(2, '0')}`;
    const partRef = doc(db, COLLECTION_PATH, docId, RESUMO_PARTES_SUBCOLLECTION, partId);
    batch.set(partRef, {
      id: partId,
      ordem: idx + 1,
      conteudo,
      createdBy: actorUid,
      createdAt: serverTimestamp(),
    });
  });
  await batch.commit();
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

  // Prepara chunks do PDF de resumo (se novo arquivo foi selecionado)
  let newPdfChunks: string[] | null = null;
  let resumo_pdf_nome = input.remove_resumo_pdf ? '' : clampStr(input.resumo_pdf_nome, 255);
  let resumo_pdf_tipo = input.remove_resumo_pdf ? '' : clampStr(input.resumo_pdf_tipo, 120);
  let resumo_pdf_tamanho: number | null = input.remove_resumo_pdf
    ? null
    : typeof input.resumo_pdf_tamanho === 'number' && Number.isFinite(input.resumo_pdf_tamanho)
    ? Math.round(input.resumo_pdf_tamanho)
    : null;
  let resumo_pdf_partes: number | null = input.remove_resumo_pdf
    ? null
    : typeof input.resumo_pdf_partes === 'number' && Number.isFinite(input.resumo_pdf_partes)
    ? Math.round(input.resumo_pdf_partes)
    : null;

  if (input.resumo_pdf_file) {
    const fileErr = validateResumoPdfFile(input.resumo_pdf_file);
    if (fileErr) {
      throw new Error(fileErr);
    }
    const base64 = await readFileAsBase64Pure(input.resumo_pdf_file);
    const chunks: string[] = [];
    for (let offset = 0; offset < base64.length; offset += RESUMO_PDF_CHUNK_CHARS) {
      chunks.push(base64.slice(offset, offset + RESUMO_PDF_CHUNK_CHARS));
    }
    if (chunks.length === 0 || chunks.length > 20) {
      throw new Error(
        'O PDF de resumo excedeu o limite suportado após codificação. Compacte o PDF para abaixo de 5 MB.'
      );
    }
    newPdfChunks = chunks;
    resumo_pdf_nome = sanitizePdfFileName(input.resumo_pdf_file.name);
    resumo_pdf_tipo = 'application/pdf';
    resumo_pdf_tamanho = Math.round(input.resumo_pdf_file.size);
    resumo_pdf_partes = chunks.length;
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
    documentos_links: sanitizeDocumentosLinks(input.documentos_links),
    resumo_pdf_nome,
    resumo_pdf_tipo,
    resumo_pdf_tamanho,
    resumo_pdf_partes,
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

    if (newPdfChunks) {
      if (!isNew) {
        await deleteResumoPdfParts(docId);
      }
      await writeResumoPdfParts(docId, newPdfChunks, actor.uid);
    } else if (input.remove_resumo_pdf && !isNew) {
      await deleteResumoPdfParts(docId);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, docPath);
  }

  void recordAuditEvent({
    actor,
    event_type: newPdfChunks ? 'FILE_UPLOAD' : isNew ? 'RECORD_CREATED' : 'RECORD_UPDATED',
    target_project_or_unit: sharedPayload.unidade_id || 'portal-licitacoes',
    target_entity: 'licitacoes',
    target_id: docId,
    action_summary: `${isNew ? 'Cadastrada' : 'Atualizada'} licitação ${
      sharedPayload.numero_edital || sharedPayload.orgao
    } (${sharedPayload.status_analise})${
      newPdfChunks ? ` · PDF de resumo anexado (${resumo_pdf_nome})` : ''
    }${sharedPayload.preenchido_por_ia ? ' · Importada com IA' : ''}.`,
    route: '/admin/licitacoes',
    metadata: {
      modalidade: sharedPayload.modalidade,
      estado: sharedPayload.estado || null,
      status_analise: sharedPayload.status_analise,
      preenchido_por_ia: sharedPayload.preenchido_por_ia,
      has_resumo_pdf: Boolean(resumo_pdf_nome),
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

export async function fetchLicitacaoResumoPdfBlob(record: LicitacaoRecord): Promise<Blob> {
  const partsPath = `${COLLECTION_PATH}/${record.id}/${RESUMO_PARTES_SUBCOLLECTION}`;
  try {
    const q = query(
      collection(db, COLLECTION_PATH, record.id, RESUMO_PARTES_SUBCOLLECTION),
      where('ordem', '>=', 1),
      orderBy('ordem', 'asc'),
      limit(25)
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      throw new Error('O PDF de resumo não foi encontrado para esta licitação.');
    }
    const base64 = snap.docs
      .map((d) => String((d.data() as { conteudo?: unknown }).conteudo || ''))
      .join('');
    if (!base64) {
      throw new Error('O arquivo PDF de resumo está corrompido ou vazio.');
    }
    return base64ToPdfBlob(base64, record.resumo_pdf_tipo || 'application/pdf');
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('O ')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.LIST, partsPath);
  }
}

export async function downloadLicitacaoResumoPdf(
  record: LicitacaoRecord,
  actor: PortalUser
): Promise<void> {
  const blob = await fetchLicitacaoResumoPdfBlob(record);
  const fileName = sanitizePdfFileName(
    record.resumo_pdf_nome || `Resumo_${record.numero_edital || record.id}.pdf`
  );
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);

  void recordAuditEvent({
    actor,
    event_type: 'FILE_DOWNLOAD',
    target_project_or_unit: record.unidade_id || 'portal-licitacoes',
    target_entity: 'licitacoes',
    target_id: record.id,
    action_summary: `Download do PDF de resumo (${fileName}) da licitação ${
      record.numero_edital || record.orgao
    }.`,
    route: '/admin/licitacoes',
  });
}

export async function deleteLicitacao(
  record: LicitacaoRecord,
  actor: PortalUser
): Promise<void> {
  const docPath = `${COLLECTION_PATH}/${record.id}`;
  try {
    if (record.resumo_pdf_nome || (record.resumo_pdf_partes && record.resumo_pdf_partes > 0)) {
      await deleteResumoPdfParts(record.id);
    }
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
