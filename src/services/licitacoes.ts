import {
  Timestamp,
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
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
} from '../firebase';
import {
  LicitacaoAiExtractionResult,
  LicitacaoDocumentoLink,
  LicitacaoEspecialidadeValor,
  LicitacaoModalidade,
  LicitacaoRecord,
  LicitacaoStatusAnalise,
  PortalUser,
  PublicLicitacaoShare,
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

export const DEFAULT_HEMERA_WHATSAPP_DIGITS = '5517997176084';
export const DEFAULT_HEMERA_WHATSAPP_DISPLAY = '(17) 99717-6084';
export const PRODUCTION_PORTAL_BASE_URL = 'https://portal.hemeragestao.com.br/';

export const LICITACAO_DOCUMENTO_TIPOS = [
  'Edital Principal',
  'Termo de Referência',
  'Planilha / Orçamento',
  'Minuta de Contrato',
  'Retificação / Errata',
  'Esclarecimento / Impugnação',
  'Anexo / Outro',
] as const;

export const LICITACAO_UNIDADES_VALOR = [
  'por hora',
  'plantão 12h',
  'plantão 24h',
  'consulta',
  'procedimento',
  'mensal',
  'valor fixo',
] as const;

const COLLECTION_PATH = 'licitacoes';
const SHARED_COLLECTION_PATH = 'licitacoes_compartilhadas';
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

function sanitizeEspecialidadesValores(raw: unknown): LicitacaoEspecialidadeValor[] {
  if (!Array.isArray(raw)) return [];
  const result: LicitacaoEspecialidadeValor[] = [];
  for (let i = 0; i < raw.length && result.length < 50; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const especialidade = clampStr(String(obj.especialidade || ''), 160);
    if (!especialidade) continue;
    const rawId = clampStr(String(obj.id || ''), 128).replace(/[^a-zA-Z0-9_-]/g, '_');
    const id = rawId || `esp_${Date.now().toString(36)}_${i + 1}`;
    const numVal =
      typeof obj.valor_hora === 'number' && Number.isFinite(obj.valor_hora) && obj.valor_hora >= 0
        ? Math.min(100_000_000, Math.round(obj.valor_hora * 100) / 100)
        : null;
    const unidade_valor = clampStr(String(obj.unidade_valor || 'por hora'), 60) || 'por hora';
    const observacao = clampStr(String(obj.observacao || ''), 300);
    result.push({
      id,
      especialidade,
      valor_hora: numVal,
      unidade_valor,
      observacao,
    });
  }
  return result;
}

export function normalizeWhatsappDigits(raw: string | null | undefined): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return DEFAULT_HEMERA_WHATSAPP_DIGITS;
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    return digits;
  }
  if (digits.length >= 8 && digits.length <= 15) {
    return digits;
  }
  return DEFAULT_HEMERA_WHATSAPP_DIGITS;
}

export function formatWhatsappDisplay(raw: string | null | undefined): string {
  const digits = normalizeWhatsappDigits(raw);
  const local = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return local || DEFAULT_HEMERA_WHATSAPP_DISPLAY;
}

function sanitizeWhatsappField(raw: string | null | undefined): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/[^0-9+\- ()]/g, '')
    .trim()
    .slice(0, 30);
}

export function buildWhatsappUrl(phoneRaw: string | null | undefined, message: string): string {
  const digits = normalizeWhatsappDigits(phoneRaw);
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function buildWhatsappSharePickerUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function buildPublicEditalShareUrl(token: string, mode: 'production' | 'current' = 'production'): string {
  const safeToken = encodeURIComponent(token.trim());
  if (mode === 'current' && typeof window !== 'undefined') {
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?edital=${safeToken}`;
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host.includes('hemeragestao.com.br') || host.includes('github.io')) {
      return `${window.location.origin}${window.location.pathname}?edital=${safeToken}`;
    }
  }
  return `${PRODUCTION_PORTAL_BASE_URL}?edital=${safeToken}`;
}

function formatDatePtBrSimple(raw: string): string {
  if (!raw) return '';
  const datePart = raw.slice(0, 10);
  const m = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return raw;
  const timePart = raw.length >= 16 && raw[10] === 'T' ? ` às ${raw.slice(11, 16)}` : '';
  return `${m[3]}/${m[2]}/${m[1]}${timePart}`;
}

function formatCurrencyInline(val: number): string {
  return val.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

export function buildClientWhatsappShareMessage(
  info: {
    numero_edital: string;
    orgao: string;
    municipio: string;
    estado: string;
    modalidade: string;
    data_sessao?: string;
    data_limite_credenciamento?: string;
    destinatario_nome?: string;
    vigencia_texto?: string;
    destaques_pdf?: string[];
    especialidades_valores?: LicitacaoEspecialidadeValor[];
    resumo?: string;
  },
  shareUrl: string
): string {
  const saudacao = info.destinatario_nome?.trim()
    ? `Olá, ${info.destinatario_nome.trim()}! Aqui é da Hêmera Gestão.`
    : 'Olá! Aqui é da Hêmera Gestão.';
  const tituloEdital = info.numero_edital
    ? `Edital ${info.numero_edital}`
    : info.modalidade || 'Edital de Licitação';
  const local = [info.municipio, info.estado].filter(Boolean).join('/');

  const linhas: string[] = [
    saudacao,
    '',
    `Segue o resumo do *${tituloEdital}* para sua validação:`,
  ];

  if (info.orgao) linhas.push(`• *Órgão:* ${info.orgao}`);
  if (local) linhas.push(`• *Local:* ${local}`);

  if (info.data_sessao) {
    linhas.push(`• *Abertura / Credenciamento:* ${formatDatePtBrSimple(info.data_sessao)}`);
  }
  if (info.data_limite_credenciamento) {
    linhas.push(
      `• *Prazo limite / Vigência:* ${formatDatePtBrSimple(info.data_limite_credenciamento)}`
    );
  }
  if (
    info.vigencia_texto &&
    (!info.data_limite_credenciamento ||
      !info.vigencia_texto.includes(formatDatePtBrSimple(info.data_limite_credenciamento).slice(0, 10)))
  ) {
    linhas.push(`• *Vigência:* ${info.vigencia_texto.replace(/^vig[êe]ncia\s*[:\-–—]\s*/i, '')}`);
  }

  const destaquesLimpos = (info.destaques_pdf || [])
    .map((d) => d.trim())
    .filter((d) => d && d !== info.vigencia_texto?.trim())
    .slice(0, 2);

  if (destaquesLimpos.length > 0) {
    linhas.push('');
    destaquesLimpos.forEach((d) => {
      linhas.push(d.startsWith('Objeto:') ? `*${d.slice(0, 7)}*${d.slice(7)}` : d);
    });
  } else if (info.resumo?.trim()) {
    const firstChunk = info.resumo.replace(/\s+/g, ' ').trim().slice(0, 220);
    linhas.push('', `*Resumo:* ${firstChunk}${info.resumo.trim().length > 220 ? '...' : ''}`);
  }

  const esps = (info.especialidades_valores || []).filter((e) => e.especialidade);
  if (esps.length > 0) {
    linhas.push('', '*Valores de referência:*');
    esps.slice(0, 4).forEach((e) => {
      const valorTxt =
        e.valor_hora !== null
          ? `${formatCurrencyInline(e.valor_hora)}${e.unidade_valor ? ` (${e.unidade_valor})` : ''}`
          : 'A definir';
      linhas.push(`• ${e.especialidade}: *${valorTxt}*`);
    });
    if (esps.length > 4) {
      linhas.push(`• _+ ${esps.length - 4} especialidades no link abaixo_`);
    }
  }

  linhas.push('', 'Confira todos os detalhes e baixe o PDF de resumo pelo link:', shareUrl);
  return linhas.join('\n');
}

function generateSecureShareToken(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let token = '';
  for (let i = 0; i < bytes.length; i += 1) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return token;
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

function normalizeDataLimiteCredenciamento(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const full = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (full) return `${full[1]}T${full[2]}`;
  const dateOnly = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return dateOnly ? dateOnly[1] : '';
}

function normalizeUf(raw: string): string {
  const s = raw.trim().toUpperCase().replace(/[^A-Z]/g, '');
  return (ESTADOS_BR as readonly string[]).includes(s) ? s : '';
}

function normalizeValor(val: number | null | undefined): number | null {
  if (val === null || val === undefined || !Number.isFinite(val) || val < 0) return null;
  return Math.min(10_000_000_000_000, Math.round(val * 100) / 100);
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
    data_limite_credenciamento: String(raw.data_limite_credenciamento || ''),
    valor_estimado:
      typeof raw.valor_estimado === 'number' && Number.isFinite(raw.valor_estimado)
        ? raw.valor_estimado
        : null,
    resumo: String(raw.resumo || ''),
    especialidades_valores: sanitizeEspecialidadesValores(raw.especialidades_valores),
    whatsapp_contato: String(raw.whatsapp_contato || ''),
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
    share_token: String(raw.share_token || ''),
    share_ativo: Boolean(raw.share_ativo),
    share_permitir_pdf: Boolean(raw.share_permitir_pdf),
    share_destinatario: String(raw.share_destinatario || ''),
    share_updated_at: String(raw.share_updated_at || ''),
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
  data_limite_credenciamento?: string;
  valor_estimado: number | null;
  resumo: string;
  especialidades_valores?: LicitacaoEspecialidadeValor[];
  whatsapp_contato?: string;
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
  // Grava cada parte individualmente para evitar o limite do Firestore de 10 exists()/get()
  // e o teto de 10 MiB por writeBatch em PDFs maiores (até 5 MB).
  for (let idx = 0; idx < chunks.length; idx += 1) {
    const partId = `parte_${String(idx + 1).padStart(2, '0')}`;
    const partRef = doc(db, COLLECTION_PATH, docId, RESUMO_PARTES_SUBCOLLECTION, partId);
    await setDoc(partRef, {
      id: partId,
      ordem: idx + 1,
      conteudo: chunks[idx],
      createdBy: actorUid,
      createdAt: serverTimestamp(),
    });
  }
}

export async function saveLicitacao(
  input: SaveLicitacaoInput,
  actor: PortalUser
): Promise<LicitacaoRecord> {
  const actorUid = auth.currentUser?.uid || actor.uid;
  const actorNome = clampStr(actor.nome, 160) || clampStr(actor.email, 160) || 'Operador';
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
    : typeof input.resumo_pdf_tamanho === 'number' &&
      Number.isFinite(input.resumo_pdf_tamanho) &&
      input.resumo_pdf_tamanho >= 0
    ? Math.min(5_242_880, Math.round(input.resumo_pdf_tamanho))
    : null;
  let resumo_pdf_partes: number | null = input.remove_resumo_pdf
    ? null
    : typeof input.resumo_pdf_partes === 'number' &&
      Number.isFinite(input.resumo_pdf_partes) &&
      input.resumo_pdf_partes >= 0
    ? Math.min(20, Math.round(input.resumo_pdf_partes))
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
    resumo_pdf_tamanho = Math.min(5_242_880, Math.round(input.resumo_pdf_file.size));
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
    data_limite_credenciamento: normalizeDataLimiteCredenciamento(input.data_limite_credenciamento),
    valor_estimado: normalizeValor(input.valor_estimado),
    resumo: clampStr(input.resumo, 6000),
    especialidades_valores: sanitizeEspecialidadesValores(input.especialidades_valores),
    whatsapp_contato: sanitizeWhatsappField(input.whatsapp_contato),
    status_analise: (LICITACAO_STATUS_ANALISE as readonly string[]).includes(input.status_analise)
      ? input.status_analise
      : ('Não Analisado' as LicitacaoStatusAnalise),
    arquivo_origem: clampStr(input.arquivo_origem, 260),
    arquivo_tamanho_bytes:
      typeof input.arquivo_tamanho_bytes === 'number' &&
      Number.isFinite(input.arquivo_tamanho_bytes) &&
      input.arquivo_tamanho_bytes >= 0
        ? Math.min(200_000_000, Math.round(input.arquivo_tamanho_bytes))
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
    updated_by_uid: actorUid,
    updated_by_nome: actorNome,
    updated_at: serverTimestamp(),
  };

  try {
    if (isNew) {
      await setDoc(doc(db, COLLECTION_PATH, docId), {
        id: docId,
        ...sharedPayload,
        created_by_uid: actorUid,
        created_by_nome: actorNome,
        created_at: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, COLLECTION_PATH, docId), sharedPayload);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, docPath);
  }

  if (newPdfChunks || (input.remove_resumo_pdf && !isNew)) {
    const partsPath = `${docPath}/${RESUMO_PARTES_SUBCOLLECTION}`;
    try {
      if (newPdfChunks) {
        if (!isNew) {
          await deleteResumoPdfParts(docId);
        }
        await writeResumoPdfParts(docId, newPdfChunks, actorUid);
      } else if (input.remove_resumo_pdf && !isNew) {
        await deleteResumoPdfParts(docId);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, partsPath);
    }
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
    route: '/licitacoes',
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
    created_by_uid: actorUid,
    created_by_nome: actorNome,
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
    route: '/licitacoes',
  });
}

async function deleteSharedResumoPdfParts(shareToken: string): Promise<void> {
  const partsCol = collection(
    db,
    SHARED_COLLECTION_PATH,
    shareToken,
    RESUMO_PARTES_SUBCOLLECTION
  );
  const snap = await getDocs(query(partsCol, where('ordem', '>=', 1), limit(30)));
  if (snap.empty) return;
  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

export interface PublishLicitacaoShareOptions {
  destinatarioNome?: string;
  whatsappContato?: string;
  permitirDownloadPdf: boolean;
  overrides?: {
    data_sessao?: string;
    data_limite_credenciamento?: string;
    resumo?: string;
    especialidades_valores?: LicitacaoEspecialidadeValor[];
  };
}

export async function publishLicitacaoShareLink(
  record: LicitacaoRecord,
  options: PublishLicitacaoShareOptions,
  actor: PortalUser
): Promise<{ share: PublicLicitacaoShare; token: string }> {
  const existingToken =
    record.share_token && /^[a-zA-Z0-9_-]{16,64}$/.test(record.share_token)
      ? record.share_token
      : '';
  const token = existingToken || generateSecureShareToken();
  const sharePath = `${SHARED_COLLECTION_PATH}/${token}`;
  const shareRef = doc(db, SHARED_COLLECTION_PATH, token);

  const destinatario_nome = clampStr(options.destinatarioNome, 160);
  const whatsappClean =
    sanitizeWhatsappField(options.whatsappContato || record.whatsapp_contato) ||
    DEFAULT_HEMERA_WHATSAPP_DISPLAY;
  const hasInternalPdf = Boolean(
    record.resumo_pdf_nome && record.resumo_pdf_partes && record.resumo_pdf_partes > 0
  );
  const permitir_download_pdf = Boolean(options.permitirDownloadPdf && hasInternalPdf);

  const effectiveDataSessao = normalizeDataSessao(
    options.overrides?.data_sessao || record.data_sessao
  );
  const effectiveDataLimite = normalizeDataLimiteCredenciamento(
    options.overrides?.data_limite_credenciamento || record.data_limite_credenciamento
  );
  const effectiveResumo = clampStr(
    options.overrides?.resumo !== undefined ? options.overrides.resumo : record.resumo,
    6000
  );
  const effectiveEspecialidades = sanitizeEspecialidadesValores(
    options.overrides?.especialidades_valores && options.overrides.especialidades_valores.length > 0
      ? options.overrides.especialidades_valores
      : record.especialidades_valores
  );

  const shareDataBase = {
    ativo: true,
    numero_edital: clampStr(record.numero_edital, 120),
    orgao: clampStr(record.orgao, 240),
    estado: normalizeUf(record.estado),
    municipio: clampStr(record.municipio, 160),
    modalidade: (LICITACAO_MODALIDADES as readonly string[]).includes(record.modalidade)
      ? record.modalidade
      : ('Outro' as LicitacaoModalidade),
    data_sessao: effectiveDataSessao,
    data_limite_credenciamento: effectiveDataLimite,
    valor_estimado: normalizeValor(record.valor_estimado),
    resumo: effectiveResumo,
    especialidades_valores: effectiveEspecialidades,
    whatsapp_contato: whatsappClean,
    destinatario_nome,
    permitir_download_pdf,
    resumo_pdf_nome: permitir_download_pdf ? clampStr(record.resumo_pdf_nome, 255) : '',
    resumo_pdf_tipo: permitir_download_pdf
      ? clampStr(record.resumo_pdf_tipo || 'application/pdf', 120)
      : '',
    resumo_pdf_tamanho:
      permitir_download_pdf && typeof record.resumo_pdf_tamanho === 'number'
        ? Math.round(record.resumo_pdf_tamanho)
        : null,
    resumo_pdf_partes:
      permitir_download_pdf && typeof record.resumo_pdf_partes === 'number'
        ? Math.round(record.resumo_pdf_partes)
        : null,
    updated_at: serverTimestamp(),
  };

  const actorUid = auth.currentUser?.uid || actor.uid;
  const actorNome = clampStr(actor.nome, 160) || clampStr(actor.email, 160) || 'Operador';
  let createdByUid = actorUid;
  try {
    let existsAlready = false;
    if (existingToken) {
      const existingSnap = await getDoc(shareRef);
      if (existingSnap.exists()) {
        existsAlready = true;
        const rawExisting = existingSnap.data() as Record<string, unknown>;
        if (typeof rawExisting.created_by_uid === 'string' && rawExisting.created_by_uid) {
          createdByUid = rawExisting.created_by_uid;
        }
      }
    }

    if (existsAlready) {
      await updateDoc(shareRef, shareDataBase);
    } else {
      await setDoc(shareRef, {
        token,
        licitacao_id: record.id,
        ...shareDataBase,
        created_by_uid: actorUid,
      });
    }

    // Sincroniza partes do PDF público sequencialmente (evita limite de 10 exists() e 10 MiB por batch)
    await deleteSharedResumoPdfParts(token);
    if (permitir_download_pdf) {
      const srcSnap = await getDocs(
        query(
          collection(db, COLLECTION_PATH, record.id, RESUMO_PARTES_SUBCOLLECTION),
          where('ordem', '>=', 1),
          orderBy('ordem', 'asc'),
          limit(25)
        )
      );
      for (let idx = 0; idx < srcSnap.docs.length; idx += 1) {
        const d = srcSnap.docs[idx];
        const data = d.data() as { ordem?: unknown; conteudo?: unknown };
        const ordem =
          typeof data.ordem === 'number' && Number.isFinite(data.ordem) ? Math.round(data.ordem) : idx + 1;
        const partId = `parte_${String(ordem).padStart(2, '0')}`;
        const destRef = doc(
          db,
          SHARED_COLLECTION_PATH,
          token,
          RESUMO_PARTES_SUBCOLLECTION,
          partId
        );
        await setDoc(destRef, {
          id: partId,
          ordem,
          conteudo: String(data.conteudo || ''),
          createdBy: actorUid,
          createdAt: serverTimestamp(),
        });
      }
    }

    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, COLLECTION_PATH, record.id), {
      share_token: token,
      share_ativo: true,
      share_permitir_pdf: permitir_download_pdf,
      share_destinatario: destinatario_nome,
      share_updated_at: nowIso,
      whatsapp_contato: whatsappClean,
      updated_by_uid: actorUid,
      updated_by_nome: actorNome,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, sharePath);
  }

  void recordAuditEvent({
    actor,
    event_type: 'RECORD_UPDATED',
    target_project_or_unit: record.unidade_id || 'portal-licitacoes',
    target_entity: 'licitacoes_compartilhadas',
    target_id: record.id,
    action_summary: `Link público de validação ${
      existingToken ? 'atualizado' : 'gerado'
    } para a licitação ${record.numero_edital || record.orgao}${
      destinatario_nome ? ` (destinatário: ${destinatario_nome})` : ''
    }${permitir_download_pdf ? ' · PDF de resumo liberado' : ''}.`,
    route: '/licitacoes',
  });

  const nowIso = new Date().toISOString();
  const share: PublicLicitacaoShare = {
    token,
    licitacao_id: record.id,
    ativo: true,
    numero_edital: shareDataBase.numero_edital,
    orgao: shareDataBase.orgao,
    estado: shareDataBase.estado,
    municipio: shareDataBase.municipio,
    modalidade: shareDataBase.modalidade,
    data_sessao: shareDataBase.data_sessao,
    data_limite_credenciamento: shareDataBase.data_limite_credenciamento,
    valor_estimado: shareDataBase.valor_estimado,
    resumo: shareDataBase.resumo,
    especialidades_valores: shareDataBase.especialidades_valores,
    whatsapp_contato: shareDataBase.whatsapp_contato,
    destinatario_nome: shareDataBase.destinatario_nome,
    permitir_download_pdf: shareDataBase.permitir_download_pdf,
    resumo_pdf_nome: shareDataBase.resumo_pdf_nome,
    resumo_pdf_tipo: shareDataBase.resumo_pdf_tipo,
    resumo_pdf_tamanho: shareDataBase.resumo_pdf_tamanho,
    resumo_pdf_partes: shareDataBase.resumo_pdf_partes,
    created_by_uid: createdByUid,
    updated_at: nowIso,
  };

  return { share, token };
}

export async function revokeLicitacaoShareLink(
  record: LicitacaoRecord,
  actor: PortalUser
): Promise<void> {
  const actorUid = auth.currentUser?.uid || actor.uid;
  const actorNome = clampStr(actor.nome, 160) || clampStr(actor.email, 160) || 'Operador';
  const token = record.share_token?.trim();
  const nowIso = new Date().toISOString();
  try {
    if (token && /^[a-zA-Z0-9_-]{16,64}$/.test(token)) {
      await deleteSharedResumoPdfParts(token);
      await deleteDoc(doc(db, SHARED_COLLECTION_PATH, token));
    }
    await updateDoc(doc(db, COLLECTION_PATH, record.id), {
      share_ativo: false,
      share_permitir_pdf: false,
      share_updated_at: nowIso,
      updated_by_uid: actorUid,
      updated_by_nome: actorNome,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${SHARED_COLLECTION_PATH}/${token || record.id}`);
  }

  void recordAuditEvent({
    actor,
    event_type: 'RECORD_UPDATED',
    target_project_or_unit: record.unidade_id || 'portal-licitacoes',
    target_entity: 'licitacoes_compartilhadas',
    target_id: record.id,
    action_summary: `Link público de validação desativado para a licitação ${
      record.numero_edital || record.orgao
    }.`,
    route: '/licitacoes',
  });
}

export async function getPublicLicitacaoShare(
  shareToken: string
): Promise<PublicLicitacaoShare | null> {
  const token = shareToken.trim();
  if (!/^[a-zA-Z0-9_-]{16,64}$/.test(token)) {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, SHARED_COLLECTION_PATH, token));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    if (raw.ativo !== true) return null;

    const modalidadeRaw = String(raw.modalidade || 'Outro');
    const modalidade: LicitacaoModalidade = (
      LICITACAO_MODALIDADES as readonly string[]
    ).includes(modalidadeRaw)
      ? (modalidadeRaw as LicitacaoModalidade)
      : 'Outro';

    return {
      token: String(raw.token || token),
      licitacao_id: String(raw.licitacao_id || ''),
      ativo: true,
      numero_edital: String(raw.numero_edital || ''),
      orgao: String(raw.orgao || ''),
      estado: String(raw.estado || ''),
      municipio: String(raw.municipio || ''),
      modalidade,
      data_sessao: String(raw.data_sessao || ''),
      data_limite_credenciamento: String(raw.data_limite_credenciamento || ''),
      valor_estimado:
        typeof raw.valor_estimado === 'number' && Number.isFinite(raw.valor_estimado)
          ? raw.valor_estimado
          : null,
      resumo: String(raw.resumo || ''),
      especialidades_valores: sanitizeEspecialidadesValores(raw.especialidades_valores),
      whatsapp_contato: String(raw.whatsapp_contato || DEFAULT_HEMERA_WHATSAPP_DISPLAY),
      destinatario_nome: String(raw.destinatario_nome || ''),
      permitir_download_pdf: Boolean(raw.permitir_download_pdf),
      resumo_pdf_nome: String(raw.resumo_pdf_nome || ''),
      resumo_pdf_tipo: String(raw.resumo_pdf_tipo || 'application/pdf'),
      resumo_pdf_tamanho:
        typeof raw.resumo_pdf_tamanho === 'number' && Number.isFinite(raw.resumo_pdf_tamanho)
          ? raw.resumo_pdf_tamanho
          : null,
      resumo_pdf_partes:
        typeof raw.resumo_pdf_partes === 'number' && Number.isFinite(raw.resumo_pdf_partes)
          ? raw.resumo_pdf_partes
          : null,
      created_by_uid: String(raw.created_by_uid || ''),
      updated_at: tsToIso(raw.updated_at),
    };
  } catch {
    return null;
  }
}

export async function downloadPublicLicitacaoResumoPdf(
  share: PublicLicitacaoShare
): Promise<void> {
  if (!share.permitir_download_pdf || !share.resumo_pdf_partes || share.resumo_pdf_partes <= 0) {
    throw new Error('O PDF de resumo não está disponível para este edital.');
  }
  const totalParts = Math.min(20, Math.max(1, Math.round(share.resumo_pdf_partes)));
  const chunks: string[] = [];

  for (let i = 1; i <= totalParts; i += 1) {
    const partId = `parte_${String(i).padStart(2, '0')}`;
    const snap = await getDoc(
      doc(db, SHARED_COLLECTION_PATH, share.token, RESUMO_PARTES_SUBCOLLECTION, partId)
    );
    if (!snap.exists()) {
      throw new Error('Não foi possível localizar todas as partes do PDF de resumo.');
    }
    const content = String((snap.data() as { conteudo?: unknown }).conteudo || '');
    if (!content) {
      throw new Error('O arquivo PDF de resumo está vazio ou indisponível.');
    }
    chunks.push(content);
  }

  const blob = base64ToPdfBlob(chunks.join(''), share.resumo_pdf_tipo || 'application/pdf');
  const fileName = sanitizePdfFileName(
    share.resumo_pdf_nome || `Resumo_${share.numero_edital || 'Edital'}.pdf`
  );
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}

export async function deleteLicitacao(
  record: LicitacaoRecord,
  actor: PortalUser
): Promise<void> {
  const docPath = `${COLLECTION_PATH}/${record.id}`;
  try {
    if (record.share_token && /^[a-zA-Z0-9_-]{16,64}$/.test(record.share_token)) {
      try {
        await deleteSharedResumoPdfParts(record.share_token);
        await deleteDoc(doc(db, SHARED_COLLECTION_PATH, record.share_token));
      } catch {
        // Ignora caso o link público já tenha sido removido
      }
    }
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
    route: '/licitacoes',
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
