import type ExcelJS from 'exceljs';
import { ContratoSituacao, ContratoUnidade } from '../types/dashboard';
import { formatDateBR } from './temporal';

async function getExcelJS(): Promise<typeof ExcelJS> {
  const mod = await import('exceljs');
  return (mod.default ?? mod) as typeof ExcelJS;
}

function triggerXlsxDownload(buffer: ArrayBuffer | ArrayLike<number>, fileName: string): void {
  const copy = new ArrayBuffer(buffer instanceof ArrayBuffer ? buffer.byteLength : buffer.length);
  new Uint8Array(copy).set(buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer);
  const blob = new Blob([copy], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function unwrapExcelCellValue(val: unknown): unknown {
  if (val === null || val === undefined) return '';
  if (val instanceof Date || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === 'object' ? String((part as { text?: unknown }).text ?? '') : ''))
        .join('');
    }
    if ('result' in obj && obj.result !== undefined) {
      return unwrapExcelCellValue(obj.result);
    }
    if (typeof obj.text === 'string') return obj.text;
    if (typeof obj.hyperlink === 'string') return obj.hyperlink;
    if ('error' in obj) return '';
  }
  return String(val);
}

function parseCsvToMatrix(rawText: string, maxRows: number): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter = semiCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.slice(0, MAX_CELL_CHARS));
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.slice(0, MAX_CELL_CHARS));
      field = '';
      if (row.some((c) => c.trim() !== '')) {
        rows.push(row);
        if (rows.length >= maxRows) return rows;
      }
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.slice(0, MAX_CELL_CHARS));
    if (row.some((c) => c.trim() !== '')) {
      rows.push(row);
    }
  }
  return rows;
}

export const MASTER_EXCEL_COLUMNS = [
  'Lote',
  'ID',
  'Nº Contrato',
  'Fornecedor / Parceiro',
  'CNPJ / CPF Contraparte',
  'Categoria',
  'Objeto Resumido',
  'Modalidade Cobrança',
  'Valor Fixo Mensal (R$)',
  'Valor Pontual / Inicial (R$)',
  'Detalhamento de Valores / Tarifas',
  'Dia Venc. Fatura',
  'Início / Assinatura',
  'Término / Vigência',
  'Renovação Automática?',
  'Status',
  'Histórico de Aditivos / Alterações',
  'CNPJ Contratante (ISSC)',
  'Índice Reajuste',
  'Condições de Rescisão / Multa',
] as const;

export interface ParsedExcelContractItem {
  contract: ContratoUnidade;
  action: 'create' | 'update';
  matchedId?: string;
  rawStatus?: string;
}

export interface ContractsExcelParseResult {
  fileName: string;
  sheetName: string;
  headerRowNumber: number; // 1-indexed
  totalDataRows: number;
  items: ParsedExcelContractItem[];
  newCount: number;
  updateCount: number;
  warnings: string[];
}

function normalizeKey(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function slugSafeId(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

const MAX_EXCEL_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_EXCEL_ROWS = 2000;
const MAX_CELL_CHARS = 2000;
const DANGEROUS_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, MAX_CELL_CHARS).replace(/\s+/g, ' ').trim();
}

function neutralizeExcelFormula(val: string): string {
  if (!val) return '';
  return /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
}

function parseExcelDate(
  val: unknown
): { iso: string | null; indeterminateHint: boolean; raw: string } {
  if (val === null || val === undefined || val === '') {
    return { iso: null, indeterminateHint: false, raw: '' };
  }

  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return { iso: `${y}-${m}-${d}`, indeterminateHint: false, raw: `${d}/${m}/${y}` };
  }

  if (typeof val === 'number' && val > 20000 && val < 90000) {
    // Excel serial date (25569 = 1970-01-01 UTC, compensating for Excel's 1900 leap-year offset)
    const dt = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(dt.getTime())) {
      const y = String(dt.getUTCFullYear()).padStart(4, '0');
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      const iso = `${y}-${m}-${d}`;
      return { iso, indeterminateHint: false, raw: formatDateBR(iso) };
    }
  }

  const raw = cellToString(val);
  const norm = normalizeKey(raw);
  const indeterminateHint =
    norm.includes('indeterminad') ||
    norm.includes('renovacao automatica') ||
    norm.includes('renov auto') ||
    norm.includes('continuada');

  // DD/MM/YYYY anywhere in text (e.g. "28/02/2026 (Renov. Auto)")
  const brMatch = raw.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (brMatch) {
    const d = brMatch[1].padStart(2, '0');
    const m = brMatch[2].padStart(2, '0');
    const y = brMatch[3];
    const numM = Number(m);
    const numD = Number(d);
    if (numM >= 1 && numM <= 12 && numD >= 1 && numD <= 31) {
      return { iso: `${y}-${m}-${d}`, indeterminateHint, raw };
    }
  }

  // YYYY-MM-DD anywhere in text
  const isoMatch = raw.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return { iso: `${y}-${m}-${d}`, indeterminateHint, raw };
  }

  // DD.MM.YY or DD/MM/YY
  const shortBrMatch = raw.match(/(\d{1,2})[./](\d{1,2})[./](\d{2})\b/);
  if (shortBrMatch) {
    const d = shortBrMatch[1].padStart(2, '0');
    const m = shortBrMatch[2].padStart(2, '0');
    const y = `20${shortBrMatch[3]}`;
    return { iso: `${y}-${m}-${d}`, indeterminateHint, raw };
  }

  return { iso: null, indeterminateHint, raw };
}

function parseBRLNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : 0;
  }
  const raw = cellToString(val);
  if (!raw) return 0;
  const cleaned = raw.replace(/R\$/gi, '').replace(/\s+/g, '');
  if (!cleaned || cleaned === '-' || normalizeKey(cleaned).includes('demanda')) {
    return 0;
  }

  // Handle both "178.425,00" (BR) and "178425.00" (EN)
  let normalized = cleaned;
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  if (hasComma && hasDot) {
    normalized =
      cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.');
  } else if (hasDot && /\.\d{3}(\.|$)/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '');
  }

  const num = Number(normalized.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : 0;
}

function normalizeCnpj(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Não informado no doc';
  const norm = normalizeKey(trimmed);
  if (
    norm.includes('nao informado') ||
    norm === 's n' ||
    norm === 'n a' ||
    norm === 'na' ||
    norm === '-'
  ) {
    return 'Não informado no doc';
  }
  const safe = trimmed.slice(0, 24);
  return safe.length >= 11 ? safe : 'Não informado no doc';
}

function mapStatus(rawStatus: string): ContratoSituacao {
  const norm = normalizeKey(rawStatus);
  if (norm.includes('distrat')) return 'distratado';
  if (norm.includes('substituid')) return 'substituido';
  if (norm.includes('encerrad') && !norm.includes('ativo')) return 'distratado';
  return 'ativo';
}

type FieldKey =
  | 'lote'
  | 'id'
  | 'numero_contrato'
  | 'fornecedor'
  | 'cnpj'
  | 'categoria'
  | 'objeto'
  | 'modalidade'
  | 'valor_mensal'
  | 'valor_pontual'
  | 'detalhamento_valores'
  | 'dia_venc'
  | 'data_inicio'
  | 'data_fim'
  | 'renovacao_auto'
  | 'status'
  | 'historico_aditivos'
  | 'cnpj_contratante'
  | 'indice_reajuste'
  | 'rescisao'
  | 'observacao';

const HEADER_MATCHERS: { field: FieldKey; match: (h: string) => boolean }[] = [
  { field: 'id', match: (h) => h === 'id' || h === 'codigo' || h === 'cod' || h === 'id contrato' },
  { field: 'lote', match: (h) => h === 'lote' || h.startsWith('lote ') },
  {
    field: 'numero_contrato',
    match: (h) =>
      h.includes('n contrato') ||
      h.includes('no contrato') ||
      h.includes('num contrato') ||
      h.includes('numero contrato') ||
      h.includes('numero do contrato') ||
      h === 'contrato',
  },
  {
    field: 'fornecedor',
    match: (h) =>
      h.includes('fornecedor') ||
      h.includes('parceiro') ||
      h.includes('nome fantasia') ||
      h.includes('razao social') ||
      h.includes('contratado') ||
      h.includes('empresa'),
  },
  {
    field: 'cnpj_contratante',
    match: (h) => h.includes('cnpj contratante') || h.includes('issc'),
  },
  {
    field: 'cnpj',
    match: (h) => h.includes('cnpj') || h.includes('cpf'),
  },
  { field: 'categoria', match: (h) => h.includes('categoria') || h.includes('tipo servico') },
  { field: 'objeto', match: (h) => h.includes('objeto') },
  { field: 'modalidade', match: (h) => h.includes('modalidade') },
  {
    field: 'valor_pontual',
    match: (h) => h.includes('pontual') || h.includes('valor inicial'),
  },
  {
    field: 'valor_mensal',
    match: (h) =>
      h.includes('valor fixo') ||
      h.includes('valor mensal') ||
      h === 'valor' ||
      h === 'valor r' ||
      h.startsWith('valor '),
  },
  {
    field: 'detalhamento_valores',
    match: (h) => h.includes('detalhamento') || h.includes('tarifa'),
  },
  { field: 'dia_venc', match: (h) => h.includes('venc') || h.includes('fatura') },
  {
    field: 'data_inicio',
    match: (h) =>
      h.includes('inicio') ||
      h.includes('assinatura') ||
      h.includes('data inicio'),
  },
  {
    field: 'data_fim',
    match: (h) =>
      h.includes('termino') ||
      h.includes('vigencia') ||
      h.includes('vencimento contrato') ||
      h.includes('data fim'),
  },
  { field: 'renovacao_auto', match: (h) => h.includes('renovacao') || h.includes('renov auto') },
  { field: 'status', match: (h) => h.includes('status') || h.includes('situacao') },
  {
    field: 'historico_aditivos',
    match: (h) => h.includes('historico') || h.includes('aditivo'),
  },
  { field: 'indice_reajuste', match: (h) => h.includes('indice') || h.includes('reajuste') },
  { field: 'rescisao', match: (h) => h.includes('rescis') || h.includes('multa') },
  { field: 'observacao', match: (h) => h.includes('observa') || h === 'obs' },
];

function detectHeaderRow(matrix: unknown[][]): {
  rowIndex: number;
  columnMap: Partial<Record<FieldKey, number>>;
} | null {
  const maxScan = Math.min(matrix.length, 12);
  let bestScore = 0;
  let bestRow = -1;
  let bestMap: Partial<Record<FieldKey, number>> = {};

  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r] || [];
    const currentMap: Partial<Record<FieldKey, number>> = {};
    let score = 0;

    row.forEach((cell, colIdx) => {
      const h = normalizeKey(cellToString(cell));
      if (!h) return;
      for (const matcher of HEADER_MATCHERS) {
        if (currentMap[matcher.field] !== undefined) continue;
        if (matcher.match(h)) {
          currentMap[matcher.field] = colIdx;
          score += 1;
          break;
        }
      }
    });

    const hasCore =
      currentMap.fornecedor !== undefined &&
      (currentMap.numero_contrato !== undefined ||
        currentMap.cnpj !== undefined ||
        currentMap.data_inicio !== undefined ||
        currentMap.data_fim !== undefined ||
        currentMap.valor_mensal !== undefined);

    if (hasCore && score > bestScore) {
      bestScore = score;
      bestRow = r;
      bestMap = currentMap;
    }
  }

  if (bestRow < 0) return null;
  return { rowIndex: bestRow, columnMap: bestMap };
}

function buildObservacao(parts: {
  rawStatus: string;
  modalidade: string;
  valorPontual: number;
  detalhamento: string;
  diaVenc: string;
  renovacaoAuto: string;
  historicoAditivos: string;
  cnpjContratante: string;
  indiceReajuste: string;
  rescisao: string;
  extraObs: string;
}): string {
  const segments: string[] = [];
  if (parts.rawStatus) segments.push(`Status: ${parts.rawStatus}`);
  if (parts.modalidade) segments.push(`Modalidade: ${parts.modalidade}`);
  if (parts.valorPontual > 0) {
    segments.push(
      `Valor pontual/inicial: R$ ${parts.valorPontual.toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`
    );
  }
  if (parts.detalhamento) segments.push(parts.detalhamento);
  if (parts.diaVenc) segments.push(`Venc.: ${parts.diaVenc}`);
  if (parts.renovacaoAuto) segments.push(`Renov. auto: ${parts.renovacaoAuto}`);
  if (parts.historicoAditivos) segments.push(`Aditivos: ${parts.historicoAditivos}`);
  if (parts.cnpjContratante) segments.push(`CNPJ Contratante: ${parts.cnpjContratante}`);
  if (parts.indiceReajuste) segments.push(`Reajuste: ${parts.indiceReajuste}`);
  if (parts.rescisao) segments.push(`Rescisão: ${parts.rescisao}`);
  if (parts.extraObs) segments.push(parts.extraObs);

  const joined = segments.join(' · ');
  return joined.length > 990 ? `${joined.slice(0, 987)}...` : joined;
}

export async function parseContractsExcelFile(
  file: File,
  existingContracts: ContratoUnidade[]
): Promise<ContractsExcelParseResult> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'xls') {
    throw new Error(
      'O formato legado .xls não é suportado por segurança. Salve a planilha como .xlsx ou .csv no Excel e envie novamente.'
    );
  }
  if (!['xlsx', 'csv'].includes(ext)) {
    throw new Error('Formato inválido. Envie um arquivo .xlsx ou .csv.');
  }
  if (file.size <= 0 || file.size > MAX_EXCEL_FILE_BYTES) {
    throw new Error('Arquivo excede o limite de segurança de 5 MB ou está vazio.');
  }

  let sheetName = 'Contratos';
  let matrix: unknown[][] = [];

  if (ext === 'csv') {
    const text = await file.text();
    sheetName = 'CSV';
    matrix = parseCsvToMatrix(text, MAX_EXCEL_ROWS + 12);
  } else {
    const Excel = await getExcelJS();
    const workbook = new Excel.Workbook();
    const buffer = await file.arrayBuffer();
    await workbook.xlsx.load(buffer);

    const safeWorksheets = workbook.worksheets.filter(
      (ws) => typeof ws.name === 'string' && !DANGEROUS_OBJECT_KEYS.has(ws.name)
    );
    const worksheet =
      safeWorksheets.find((ws) => normalizeKey(ws.name).includes('contrat')) ||
      safeWorksheets[0];
    if (!worksheet) {
      throw new Error('Nenhuma aba válida encontrada na planilha.');
    }
    sheetName = worksheet.name;

    const maxRowsToRead = Math.min(worksheet.rowCount, MAX_EXCEL_ROWS + 12);
    for (let r = 1; r <= maxRowsToRead; r++) {
      const row = worksheet.getRow(r);
      const colCount = Math.min(Math.max(row.cellCount, row.actualCellCount, 25), 60);
      const vals: unknown[] = [];
      let hasNonEmpty = false;
      for (let c = 1; c <= colCount; c++) {
        const unwrapped = unwrapExcelCellValue(row.getCell(c).value);
        if (unwrapped !== '' && unwrapped !== null && unwrapped !== undefined) {
          hasNonEmpty = true;
        }
        vals.push(unwrapped);
      }
      if (hasNonEmpty) {
        matrix.push(vals);
      }
    }
  }

  if (matrix.length === 0) {
    throw new Error('A planilha selecionada está vazia.');
  }

  const headerInfo = detectHeaderRow(matrix);
  if (!headerInfo) {
    throw new Error(
      'Não foi possível reconhecer os cabeçalhos. Use o Modelo Excel oficial ou garanta colunas como "Nº Contrato", "Fornecedor / Parceiro", "CNPJ", "Valor Fixo Mensal (R$)", "Início / Assinatura" e "Término / Vigência".'
    );
  }

  const { rowIndex: headerRowIdx, columnMap } = headerInfo;
  const warnings: string[] = [];
  const items: ParsedExcelContractItem[] = [];

  const existingById = new Map(existingContracts.map((c) => [c.id.toLowerCase(), c]));
  const existingByNumero = new Map<string, ContratoUnidade>();
  existingContracts.forEach((c) => {
    if (c.numero_contrato) {
      existingByNumero.set(normalizeKey(c.numero_contrato), c);
    }
  });

  const usedIdsInBatch = new Set<string>();
  let totalDataRows = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const getVal = (field: FieldKey) => {
      const col = columnMap[field];
      return col === undefined ? '' : row[col];
    };

    const fornecedor = cellToString(getVal('fornecedor')).slice(0, 200);
    const numeroContrato = cellToString(getVal('numero_contrato')).slice(0, 40);
    const rawId = cellToString(getVal('id'));

    // Skip totally empty or footer summary rows
    if (!fornecedor && !numeroContrato && !rawId) continue;
    const normForn = normalizeKey(fornecedor);
    if (!fornecedor) {
      warnings.push(`Linha ${r + 1} ignorada: coluna "Fornecedor / Parceiro" vazia.`);
      continue;
    }
    if (normForn.startsWith('total') && !numeroContrato) {
      continue;
    }

    totalDataRows++;

    const lote = cellToString(getVal('lote'));
    const rawCat = cellToString(getVal('categoria'));
    const categoria = [lote, rawCat].filter(Boolean).join(' · ').slice(0, 120);
    const cnpj = normalizeCnpj(cellToString(getVal('cnpj')));
    const objeto = cellToString(getVal('objeto')).slice(0, 500);
    const modalidade = cellToString(getVal('modalidade'));
    const valorMensal = parseBRLNumber(getVal('valor_mensal'));
    const valorPontual = parseBRLNumber(getVal('valor_pontual'));
    const detalhamento = cellToString(getVal('detalhamento_valores'));
    const diaVenc = cellToString(getVal('dia_venc'));
    const renovacaoAuto = cellToString(getVal('renovacao_auto'));
    const rawStatus = cellToString(getVal('status'));
    const historicoAditivos = cellToString(getVal('historico_aditivos'));
    const cnpjContratante = cellToString(getVal('cnpj_contratante'));
    const indiceReajuste = cellToString(getVal('indice_reajuste'));
    const rescisao = cellToString(getVal('rescisao'));
    const extraObs = cellToString(getVal('observacao'));

    const inicioParsed = parseExcelDate(getVal('data_inicio'));
    const fimParsed = parseExcelDate(getVal('data_fim'));

    const dataInicio = inicioParsed.iso || new Date().toISOString().slice(0, 10);
    if (!inicioParsed.iso) {
      warnings.push(
        `Linha ${r + 1} (${numeroContrato || fornecedor}): data de início não identificada — usada ${formatDateBR(dataInicio)}.`
      );
    }

    const renovNorm = normalizeKey(renovacaoAuto);
    const statusNorm = normalizeKey(rawStatus);
    const situacao = mapStatus(rawStatus);

    const prazoIndeterminado =
      situacao === 'ativo' &&
      (fimParsed.indeterminateHint ||
        renovNorm.includes('indeterminad') ||
        renovNorm.includes('continuada') ||
        renovNorm.includes('automatica sucessiva') ||
        statusNorm.includes('indeterminado'));

    const dataFim = fimParsed.iso || dataInicio;
    if (!fimParsed.iso && !prazoIndeterminado) {
      warnings.push(
        `Linha ${r + 1} (${numeroContrato || fornecedor}): término não numérico ("${
          fimParsed.raw || 'vazio'
        }") — preenchido com a data de início.`
      );
    }

    const observacao = buildObservacao({
      rawStatus,
      modalidade,
      valorPontual,
      detalhamento,
      diaVenc,
      renovacaoAuto,
      historicoAditivos,
      cnpjContratante,
      indiceReajuste,
      rescisao,
      extraObs,
    });

    // Try matching existing contract by normalized ID or Nº Contrato
    const candidateSeedId = rawId
      ? `ctr_${slugSafeId(rawId).replace(/^ctr_/, '')}`
      : numeroContrato
      ? `ctr_${slugSafeId(numeroContrato)}`
      : `ctr_${slugSafeId(fornecedor)}_${r}`;

    const matchByRawId = existingById.get(candidateSeedId.toLowerCase());
    const matchByExcelId = existingById.get(rawId.toLowerCase());
    const matchByNumero = numeroContrato
      ? existingByNumero.get(normalizeKey(numeroContrato))
      : undefined;
    const matched = matchByRawId || matchByExcelId || matchByNumero;

    let finalId = matched ? matched.id : candidateSeedId;
    if (!matched && usedIdsInBatch.has(finalId)) {
      finalId = `${candidateSeedId}_${r}`;
    }
    usedIdsInBatch.add(finalId);

    const contract: ContratoUnidade = {
      id: finalId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
      numero_contrato: numeroContrato || undefined,
      categoria: categoria || undefined,
      nome_fantasia: fornecedor,
      cnpj,
      valor: valorMensal,
      data_inicio: dataInicio,
      data_fim: dataFim,
      prazo_indeterminado: prazoIndeterminado,
      situacao_contratual: situacao,
      objeto: objeto || undefined,
      ordem_renovacao: matched?.ordem_renovacao || 1,
      contrato_mae_id: matched?.contrato_mae_id,
      contrato_mae_rotulo: matched?.contrato_mae_rotulo,
      arquivo_nome: matched?.arquivo_nome,
      arquivo_tipo: matched?.arquivo_tipo,
      arquivo_tamanho: matched?.arquivo_tamanho,
      arquivo_partes: matched?.arquivo_partes,
      observacao: observacao || undefined,
    };

    items.push({
      contract,
      action: matched ? 'update' : 'create',
      matchedId: matched?.id,
      rawStatus: rawStatus || undefined,
    });
  }

  if (items.length === 0) {
    throw new Error('Nenhum contrato válido foi encontrado abaixo da linha de cabeçalhos.');
  }

  return {
    fileName: file.name,
    sheetName,
    headerRowNumber: headerRowIdx + 1,
    totalDataRows,
    items,
    newCount: items.filter((i) => i.action === 'create').length,
    updateCount: items.filter((i) => i.action === 'update').length,
    warnings,
  };
}

export async function downloadContractsExcelTemplate(): Promise<void> {
  const Excel = await getExcelJS();
  const wb = new Excel.Workbook();
  wb.creator = 'Hemera Gestão';
  wb.created = new Date();

  const wsContratos = wb.addWorksheet('Contratos');
  const colWidths = [10, 10, 16, 36, 22, 26, 42, 22, 18, 18, 36, 18, 16, 18, 24, 22, 36, 24, 18, 30];
  wsContratos.columns = MASTER_EXCEL_COLUMNS.map((header, idx) => ({
    header,
    key: header,
    width: colWidths[idx] ?? 20,
  }));

  const headerRow = wsContratos.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF00609E' },
  };

  wsContratos.addRows([
    {
      Lote: 'Lote 01',
      ID: 'CTR-001',
      'Nº Contrato': 'CTR-2025-001',
      'Fornecedor / Parceiro': 'Exemplo Serviços Médicos Ltda.',
      'CNPJ / CPF Contraparte': '00.000.000/0001-00',
      Categoria: 'Serviços Médicos / Plantões',
      'Objeto Resumido': 'Serviços médicos assistenciais 24h na unidade',
      'Modalidade Cobrança': 'Valor Fixo Mensal',
      'Valor Fixo Mensal (R$)': 178425,
      'Valor Pontual / Inicial (R$)': 0,
      'Detalhamento de Valores / Tarifas': 'R$ 178.425,00/mês vinculado a horas comprovadas',
      'Dia Venc. Fatura': '30º dia pós-mês',
      'Início / Assinatura': '08/03/2025',
      'Término / Vigência': '28/02/2026',
      'Renovação Automática?': 'Sim (vinculado ao contrato de gestão)',
      Status: 'Ativo / Vigente',
      'Histórico de Aditivos / Alterações': '1º Aditivo (01/09/25): prorrogado até 28/02/2026',
      'CNPJ Contratante (ISSC)': '00.000.000/0001-00',
      'Índice Reajuste': 'Anual pelo IPCA',
      'Condições de Rescisão / Multa': 'Aviso prévio 30 dias sem multa',
    },
    {
      Lote: 'Lote 04',
      ID: 'CTR-024',
      'Nº Contrato': 'Emergencial (S/N)',
      'Fornecedor / Parceiro': 'Exemplo Gases Medicinais Ltda.',
      'CNPJ / CPF Contraparte': 'Não informado no doc',
      Categoria: 'Insumos / Gases Medicinais',
      'Objeto Resumido': 'Fornecimento emergencial de oxigênio medicinal',
      'Modalidade Cobrança': 'Por Demanda (Unitário)',
      'Valor Fixo Mensal (R$)': 0,
      'Valor Pontual / Inicial (R$)': 0,
      'Detalhamento de Valores / Tarifas': 'Por demanda conforme consumo mensal',
      'Dia Venc. Fatura': 'Até dia 05 pós-mês',
      'Início / Assinatura': '28/07/2026',
      'Término / Vigência': 'Indeterminado',
      'Renovação Automática?': 'Sim (Prazo indeterminado)',
      Status: 'Ativo / Vigente',
      'Histórico de Aditivos / Alterações': 'Sem aditivos',
      'CNPJ Contratante (ISSC)': '00.000.000/0001-00',
      'Índice Reajuste': 'Não especificado',
      'Condições de Rescisão / Multa': 'Rescisão antecipada sem ônus',
    },
  ]);

  const wsInstr = wb.addWorksheet('Instrucoes');
  wsInstr.columns = [
    { header: 'Coluna', key: 'col', width: 26 },
    { header: 'Obrigatória?', key: 'req', width: 14 },
    { header: 'Formato / Como preencher', key: 'fmt', width: 76 },
  ];
  wsInstr.getRow(1).font = { bold: true };
  wsInstr.addRows([
    { col: 'Lote', req: 'Não', fmt: 'Ex.: Lote 01, Lote 02, Lote 03, Lote 04 (unido à Categoria)' },
    { col: 'ID', req: 'Não', fmt: 'Ex.: CTR-001. Se mantiver o mesmo ID ou Nº Contrato, a importação atualiza o registro sem duplicar' },
    { col: 'Nº Contrato', req: 'Recomendado', fmt: 'Ex.: CTR-2025-001, Emergencial (S/N)' },
    { col: 'Fornecedor / Parceiro', req: 'Sim', fmt: 'Nome fantasia ou razão social do fornecedor' },
    { col: 'CNPJ / CPF Contraparte', req: 'Não', fmt: 'Ex.: 42.825.560/0001-25 ou "Não informado no doc"' },
    { col: 'Valor Fixo Mensal (R$)', req: 'Não', fmt: 'Número (ex.: 178425) ou texto BR (R$ 178.425,00). Use 0 para cobrança por demanda' },
    { col: 'Início / Assinatura', req: 'Recomendado', fmt: 'DD/MM/AAAA, AAAA-MM-DD ou data nativa do Excel' },
    { col: 'Término / Vigência', req: 'Recomendado', fmt: 'DD/MM/AAAA ou "Indeterminado" / "Renovação Automática"' },
    { col: 'Status', req: 'Não', fmt: 'Valores reconhecidos: Ativo / Vigente, Vencido, Distratado, Substituído' },
    { col: 'Dica de Compatibilidade', req: 'Info', fmt: 'Você pode enviar sua planilha Master original (.xlsx ou .csv) mesmo com linhas de título mescladas no topo — o sistema detecta o cabeçalho automaticamente.' },
  ]);

  const buffer = await wb.xlsx.writeBuffer();
  triggerXlsxDownload(buffer as ArrayBuffer, 'Modelo_Importacao_Contratos_Hemera.xlsx');
}

export async function exportContractsToExcel(
  contratos: ContratoUnidade[],
  unidadeNome: string
): Promise<void> {
  const Excel = await getExcelJS();
  const wb = new Excel.Workbook();
  wb.creator = 'Hemera Gestão';
  wb.created = new Date();

  const ws = wb.addWorksheet('Contratos');
  const colWidths = [10, 14, 16, 36, 22, 26, 42, 22, 18, 18, 28, 16, 16, 18, 22, 22, 46, 24, 18, 28];
  ws.columns = MASTER_EXCEL_COLUMNS.map((header, idx) => ({
    header,
    key: header,
    width: colWidths[idx] ?? 20,
  }));

  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF00609E' },
  };

  const rows = contratos.map((c) => {
    const catParts = (c.categoria || '').split(' · ');
    const lote = catParts.length > 1 ? catParts[0] : '';
    const categoria = catParts.length > 1 ? catParts.slice(1).join(' · ') : c.categoria || '';
    const statusLabel =
      c.situacao_contratual === 'distratado'
        ? 'Encerrado / Distratado'
        : c.situacao_contratual === 'substituido'
        ? 'Encerrado / Substituído'
        : 'Ativo / Vigente';

    return {
      Lote: neutralizeExcelFormula(lote),
      ID: neutralizeExcelFormula(c.id),
      'Nº Contrato': neutralizeExcelFormula(c.numero_contrato || ''),
      'Fornecedor / Parceiro': neutralizeExcelFormula(c.nome_fantasia),
      'CNPJ / CPF Contraparte': neutralizeExcelFormula(c.cnpj),
      Categoria: neutralizeExcelFormula(categoria),
      'Objeto Resumido': neutralizeExcelFormula(c.objeto || ''),
      'Modalidade Cobrança': c.valor > 0 ? 'Valor Fixo Mensal' : 'Por Demanda (Unitário)',
      'Valor Fixo Mensal (R$)': c.valor || 0,
      'Valor Pontual / Inicial (R$)': 0,
      'Detalhamento de Valores / Tarifas': '',
      'Dia Venc. Fatura': '',
      'Início / Assinatura': formatDateBR(c.data_inicio),
      'Término / Vigência': c.prazo_indeterminado
        ? 'Indeterminado'
        : formatDateBR(c.data_fim),
      'Renovação Automática?': c.prazo_indeterminado ? 'Sim (Indeterminado)' : 'Não',
      Status: statusLabel,
      'Histórico de Aditivos / Alterações': neutralizeExcelFormula(c.observacao || ''),
      'CNPJ Contratante (ISSC)': '',
      'Índice Reajuste': '',
      'Condições de Rescisão / Multa': '',
    };
  });

  if (rows.length > 0) {
    ws.addRows(rows);
  }

  const slug = slugSafeId(unidadeNome || 'unidade');
  const dateSuffix = new Date().toISOString().slice(0, 10);
  const buffer = await wb.xlsx.writeBuffer();
  triggerXlsxDownload(buffer as ArrayBuffer, `contratos-${slug}-${dateSuffix}.xlsx`);
}
