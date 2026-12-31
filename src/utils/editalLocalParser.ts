import {
  ESTADOS_BR,
  LICITACAO_MODALIDADES,
} from '../services/licitacoes';
import {
  LicitacaoAiExtractionResult,
  LicitacaoEspecialidadeValor,
  LicitacaoModalidade,
} from '../types/dashboard';

export const MAX_LOCAL_PDF_PAGES = 25;

export const EDITAL_AI_PROMPT_TEMPLATE = `Atue como especialista em análise de editais de licitação pública brasileira (Lei 14.133/2021, Pregão Eletrônico, Concorrência, Dispensa, Credenciamento e Chamamento Público em Saúde).

Leia o(s) arquivo(s) do edital anexado(s) — caso haja múltiplos arquivos (Edital, Termo de Referência, Planilhas, Anexos ou Retificações), consolide tudo priorizando a retificação mais recente — e devolva EXCLUSIVAMENTE um bloco JSON válido com exatamente estas 8 chaves:

\`\`\`json
{
  "numero_edital": "",
  "orgao": "",
  "estado": "",
  "municipio": "",
  "modalidade": "Pregão Eletrônico",
  "data_sessao": "",
  "valor_estimado": null,
  "resumo": ""
}
\`\`\`

Regras obrigatórias:
- "numero_edital": número do edital/pregão/processo (ex.: "PE 014/2026", "Chamamento Público 003/2026"). Se não constar, "".
- "orgao": nome completo do órgão, prefeitura, secretaria, consórcio ou fundo municipal. Se não constar, "".
- "estado": sigla UF com exatamente 2 letras maiúsculas (ex.: "SC", "PR", "SP"). Se não constar, "".
- "municipio": nome do município (sem repetir a UF). Se não constar, "".
- "modalidade": use EXATAMENTE uma destas opções: "Pregão Eletrônico", "Concorrência", "Dispensa", "Credenciamento", "Chamamento Público / Credenciamento" ou "Outro".
- "data_sessao": data e hora da sessão pública / abertura no formato "YYYY-MM-DDTHH:mm" (horário de Brasília). Se não constar, "".
- "valor_estimado": número decimal puro em reais, sem "R$" e sem separador de milhar (ex.: 1250000.50). Se sigiloso ou não informado, use null.
- "resumo": resumo executivo direto em português organizado em 3 pontos: (1) Objeto; (2) Principais exigências de habilitação e atestados técnicos; (3) Prazo de vigência e local de execução.
- NUNCA invente números, datas, valores ou órgãos. Retorne apenas o JSON.`;

export class EditalLocalParseError extends Error {
  suggestAiPrompt: boolean;

  constructor(message: string, suggestAiPrompt = false) {
    super(message);
    this.name = 'EditalLocalParseError';
    this.suggestAiPrompt = suggestAiPrompt;
  }
}

export interface PdfTextExtractionResult {
  text: string;
  pageCount: number;
  pagesRead: number;
}

export interface LocalEditalParseReport {
  extracted: LicitacaoAiExtractionResult;
  matchedFieldsCount: number;
  warnings: string[];
}

const STATE_NAME_TO_UF: Record<string, string> = {
  ACRE: 'AC',
  ALAGOAS: 'AL',
  AMAPA: 'AP',
  AMAZONAS: 'AM',
  BAHIA: 'BA',
  CEARA: 'CE',
  'DISTRITO FEDERAL': 'DF',
  'ESPIRITO SANTO': 'ES',
  GOIAS: 'GO',
  MARANHAO: 'MA',
  'MATO GROSSO': 'MT',
  'MATO GROSSO DO SUL': 'MS',
  'MINAS GERAIS': 'MG',
  PARA: 'PA',
  PARAIBA: 'PB',
  PARANA: 'PR',
  PERNAMBUCO: 'PE',
  PIAUI: 'PI',
  'RIO DE JANEIRO': 'RJ',
  'RIO GRANDE DO NORTE': 'RN',
  'RIO GRANDE DO SUL': 'RS',
  RONDONIA: 'RO',
  RORAIMA: 'RR',
  'SANTA CATARINA': 'SC',
  'SAO PAULO': 'SP',
  SERGIPE: 'SE',
  TOCANTINS: 'TO',
};

const MONTHS_PT: Record<string, string> = {
  janeiro: '01',
  fevereiro: '02',
  marco: '03',
  abril: '04',
  maio: '05',
  junho: '06',
  julho: '07',
  agosto: '08',
  setembro: '09',
  outubro: '10',
  novembro: '11',
  dezembro: '12',
};

function stripAccents(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function normalizeUf(raw: unknown): string {
  const clean = stripAccents(String(raw ?? '')).toUpperCase().trim();
  if (!clean) return '';
  if (STATE_NAME_TO_UF[clean]) return STATE_NAME_TO_UF[clean];
  const letters = clean.replace(/[^A-Z]/g, '');
  if ((ESTADOS_BR as readonly string[]).includes(letters)) return letters;
  return '';
}

function normalizeModalidade(raw: unknown): LicitacaoModalidade {
  const s = String(raw ?? '').trim();
  if ((LICITACAO_MODALIDADES as readonly string[]).includes(s)) {
    return s as LicitacaoModalidade;
  }
  const low = stripAccents(s).toLowerCase();
  if (low.includes('pregao')) return 'Pregão Eletrônico';
  if (low.includes('credenciamento') && !low.includes('chamamento')) {
    return 'Credenciamento';
  }
  if (
    low.includes('chamamento') ||
    low.includes('credenciamento') ||
    low.includes('organizacao social') ||
    low.includes('selecao publica')
  ) {
    return 'Chamamento Público / Credenciamento';
  }
  if (low.includes('concorrencia')) return 'Concorrência';
  if (low.includes('dispensa') || low.includes('inexigibilidade')) return 'Dispensa';
  return 'Outro';
}

function parsePtBrMoney(raw: string): number | null {
  const cleaned = raw
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned) return null;

  // Format: 1.234.567,89
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(cleaned) || /^\d+,\d{1,2}$/.test(cleaned)) {
    const num = Number(cleaned.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : null;
  }

  // Format: 1234567.89
  if (/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    const num = Number(cleaned);
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : null;
  }

  // Format: 1,234,567.89
  if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(cleaned)) {
    const num = Number(cleaned.replace(/,/g, ''));
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : null;
  }

  return null;
}

function normalizeValorEstimado(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : null;
  }
  if (typeof raw === 'string') {
    return parsePtBrMoney(raw);
  }
  return null;
}

function normalizeDataSessao(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';

  // Already ISO YYYY-MM-DDTHH:mm or YYYY-MM-DD HH:mm
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}T${isoMatch[4]}:${isoMatch[5]}`;
  }

  // ISO date only YYYY-MM-DD
  const isoDateOnly = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    return `${isoDateOnly[1]}-${isoDateOnly[2]}-${isoDateOnly[3]}T09:00`;
  }

  // Brazilian DD/MM/YYYY + optional HH:mm or HHhMM
  const brMatch = s.match(
    /(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})(?:[^\d]{1,15}(\d{1,2})(?:[:hH](\d{2})|h\b))?/
  );
  if (brMatch) {
    const day = brMatch[1].padStart(2, '0');
    const month = brMatch[2].padStart(2, '0');
    const year = brMatch[3];
    const hour = (brMatch[4] || '09').padStart(2, '0');
    const minute = (brMatch[5] || '00').padStart(2, '0');
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return `${year}-${month}-${day}T${hour}:${minute}`;
    }
  }

  return '';
}

function toSmartTitleCase(raw: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  // Only convert if mostly uppercase
  const letters = clean.replace(/[^A-Za-zÀ-ÿ]/g, '');
  const upperLetters = clean.replace(/[^A-ZÀ-Þ]/g, '');
  if (!letters || upperLetters.length / letters.length < 0.75) {
    return clean;
  }
  const lowercaseWords = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no', 'para', 'por']);
  return clean
    .toLowerCase()
    .split(' ')
    .map((word, idx) => {
      if (!word) return '';
      if (idx > 0 && lowercaseWords.has(word)) return word;
      if (word.length === 2 && (ESTADOS_BR as readonly string[]).includes(word.toUpperCase())) {
        return word.toUpperCase();
      }
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function cleanEntityPhrase(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/\s*[,;:\-–—.]+\s*$/, '')
    .replace(
      /(?:,\s*)?\b(?:CNPJ|CPF|inscrit[oa]|sediad[oa]|pessoa\s+jur[ií]dica|pessoa\b|[óo]rg[aã]o\s+p[úu]blico|torna\s+p[úu]blico|com\s+sede|atrav[ée]s|por\s+meio|faz\s+saber).*$/i,
      ''
    )
    .replace(/\s*[,;:\-–—.]+\s*$/, '')
    .trim();
}

/**
 * Extrai texto de um Blob ou File PDF diretamente no navegador (100% client-side, zero servidor).
 * Carrega pdfjs-dist sob demanda para não pesar o carregamento inicial do portal.
 */
export async function extractTextFromPdfBlob(
  blob: Blob,
  maxPages = MAX_LOCAL_PDF_PAGES
): Promise<PdfTextExtractionResult> {
  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

  const buffer = await blob.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;
  try {
    const pageCount = pdfDoc.numPages;
    const pagesRead = Math.min(pageCount, maxPages);
    const pageTexts: string[] = [];

    for (let pageNum = 1; pageNum <= pagesRead; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';
      let lastY: number | null = null;

      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const str = item.str;
        const transform = 'transform' in item && Array.isArray(item.transform) ? item.transform : null;
        const y = transform && typeof transform[5] === 'number' ? Math.round(transform[5]) : null;

        if (lastY !== null && y !== null && Math.abs(y - lastY) > 3) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = str;
        } else {
          currentLine += currentLine && str && !currentLine.endsWith(' ') && !str.startsWith(' ')
            ? ` ${str}`
            : str;
        }
        if (y !== null) lastY = y;
      }

      if (currentLine.trim()) lines.push(currentLine.trim());
      pageTexts.push(lines.join('\n'));
    }

    const fullText = pageTexts.join('\n\n').trim();
    if (fullText.replace(/\s+/g, '').length < 40) {
      throw new EditalLocalParseError(
        'Este PDF parece ser digitalizado (imagem escaneada sem texto selecionável). Use a aba "3. IA Gratuita (Prompt + JSON)": anexe o PDF no Gemini gratuito, cole o prompt pronto e traga o JSON de volta em segundos.',
        true
      );
    }

    return {
      text: fullText,
      pageCount,
      pagesRead,
    };
  } finally {
    await loadingTask.destroy();
  }
}

export async function extractTextFromPdfFile(
  file: File,
  maxPages = MAX_LOCAL_PDF_PAGES
): Promise<PdfTextExtractionResult> {
  return extractTextFromPdfBlob(file, maxPages);
}

function detectModalidadeFromText(headerText: string): LicitacaoModalidade {
  const norm = stripAccents(headerText).toLowerCase();
  if (/preg[a]o\s+eletronico|\bpe\s*n?[°º.]?\s*\d{1,5}\s*\/\s*20\d{2}/.test(norm)) {
    return 'Pregão Eletrônico';
  }
  if (/credenciamento/.test(norm) && !/chamamento\s+publico/.test(norm)) {
    return 'Credenciamento';
  }
  if (
    /chamamento\s+publico|credenciamento|organizacao\s+social|termo\s+de\s+colaboracao|selecao\s+publica/.test(
      norm
    )
  ) {
    return 'Chamamento Público / Credenciamento';
  }
  if (/concorrencia(\s+eletronica|\s+publica)?/.test(norm)) {
    return 'Concorrência';
  }
  if (/dispensa(\s+eletronica|\s+de\s+licitacao)?|inexigibilidade/.test(norm)) {
    return 'Dispensa';
  }
  return 'Outro';
}

function extractNumeroEdital(headerText: string): string {
  const patterns: Array<{ regex: RegExp; prefix: string }> = [
    {
      regex: /(?:edital\s+de\s+)?preg[aã]o\s+eletr[oô]nico\s*(?:srp\s*)?(?:n[º°o\.]*)?\s*[:\-]?\s*(\d{1,5}(?:[.\-]\d+)?\s*\/\s*20\d{2})/i,
      prefix: 'PE',
    },
    {
      regex: /chamamento\s+p[uú]blico\s*(?:n[º°o\.]*)?\s*[:\-]?\s*(\d{1,5}(?:[.\-]\d+)?\s*\/\s*20\d{2})/i,
      prefix: 'Chamamento Público',
    },
    {
      regex: /credenciamento\s*(?:n[º°o\.]*)?\s*[:\-]?\s*(\d{1,5}(?:[.\-]\d+)?\s*\/\s*20\d{2})/i,
      prefix: 'Credenciamento',
    },
    {
      regex: /concorr[eê]ncia(?:\s+eletr[oô]nica|\s+p[uú]blica)?\s*(?:n[º°o\.]*)?\s*[:\-]?\s*(\d{1,5}(?:[.\-]\d+)?\s*\/\s*20\d{2})/i,
      prefix: 'Concorrência',
    },
    {
      regex: /dispensa(?:\s+eletr[oô]nica|\s+de\s+licita[çc][aã]o)?\s*(?:n[º°o\.]*)?\s*[:\-]?\s*(\d{1,5}(?:[.\-]\d+)?\s*\/\s*20\d{2})/i,
      prefix: 'Dispensa',
    },
    {
      regex: /inexigibilidade\s*(?:n[º°o\.]*)?\s*[:\-]?\s*(\d{1,5}(?:[.\-]\d+)?\s*\/\s*20\d{2})/i,
      prefix: 'Inexigibilidade',
    },
    {
      regex: /edital\s*(?:de\s+licita[çc][aã]o\s*)?(?:n[º°o\.]*)?\s*[:\-]?\s*(\d{1,5}(?:[.\-]\d+)?\s*\/\s*20\d{2})/i,
      prefix: 'Edital',
    },
    {
      regex: /\bPE\s*(?:n[º°o\.]*)?\s*[:\-]?\s*(\d{1,5}\s*\/\s*20\d{2})\b/,
      prefix: 'PE',
    },
    {
      regex: /processo\s+(?:administrativo|licitat[oó]rio|de\s+compras?)?\s*(?:n[º°o\.]*)?\s*[:\-]?\s*(\d{1,6}(?:[.\-]\d+)?\s*\/\s*20\d{2})/i,
      prefix: 'Processo',
    },
  ];

  for (const { regex, prefix } of patterns) {
    const m = headerText.match(regex);
    if (m?.[1]) {
      const code = m[1].replace(/\s+/g, '');
      return `${prefix} ${code}`;
    }
  }
  return '';
}

function extractOrgao(headerText: string): string {
  const patterns = [
    /(Fundo\s+Municipal\s+de\s+Sa[úu]de\s+(?:de|do|da)\s+[^\n;]{2,90})/i,
    /(Secretaria\s+(?:Municipal|Estadual)\s+de\s+[^\n;]{2,95})/i,
    /(Cons[oó]rcio\s+Intermunicipal\s+[^\n;]{2,110})/i,
    /(Hospital\s+(?:Municipal|Regional|Estadual|Universit[aá]rio)\s+[^\n;]{2,90})/i,
    /(Prefeitura\s+(?:Municipal\s+)?d[eoas]\s+[^\n;]{2,90})/i,
    /(Munic[ií]pio\s+d[eoas]\s+[^\n;]{2,80})/i,
    /(Estado\s+d[eoas]\s+[^\n;]{2,60})/i,
  ];

  for (const regex of patterns) {
    const m = headerText.match(regex);
    if (m?.[1]) {
      const cleaned = cleanEntityPhrase(m[1]);
      if (cleaned.length >= 6) {
        return toSmartTitleCase(cleaned).slice(0, 240);
      }
    }
  }
  return '';
}

function extractUfAndMunicipio(headerText: string, orgao: string): { estado: string; municipio: string } {
  let estado = '';
  let municipio = '';

  // 1. Check "Estado de Santa Catarina", "Estado do Paraná", etc.
  const estadoNameMatch = headerText.match(
    /Estado\s+d[eoas]\s+([A-ZÀ-ÿa-zà-ÿ]+(?:\s+[A-ZÀ-ÿa-zà-ÿ]+){0,3})/i
  );
  if (estadoNameMatch?.[1]) {
    const candidate = stripAccents(estadoNameMatch[1]).toUpperCase().trim();
    for (const [stateName, uf] of Object.entries(STATE_NAME_TO_UF)) {
      if (candidate === stateName || candidate.startsWith(`${stateName} `)) {
        estado = uf;
        break;
      }
    }
  }

  // 2. Check "Cidade/UF" or "Cidade - UF" or "Cidade, UF"
  const ufListPattern = ESTADOS_BR.join('|');
  const cityUfRegex = new RegExp(
    `([A-ZÀ-Þ][A-Za-zÀ-ÿ]+(?:\\s+(?:d[eoas]|e|[A-ZÀ-Þ][A-Za-zÀ-ÿ]+)){0,4})\\s*(?:\\/|\\s[-–—]\\s|,\\s*)\\s*(${ufListPattern})(?![A-Za-zÀ-ÿ])`,
    'g'
  );

  const cityUfMatches = [...headerText.matchAll(cityUfRegex)];
  for (const m of cityUfMatches) {
    const rawCity = m[1]?.trim() || '';
    const rawUf = m[2]?.toUpperCase() || '';
    const lowCity = stripAccents(rawCity).toLowerCase();
    // Skip false positives like "CEP", "CNPJ", "Lei", "Edital", "Rua", "Av", "Bairro"
    if (
      /^(cep|cnpj|lei|edital|artigo|rua|av|avenida|bairro|centro|pra[cç]a|numero|processo|pregao|anexo|item|lote|pagina|horario|brasilia)$/.test(
        lowCity
      ) ||
      rawCity.length < 3
    ) {
      continue;
    }
    if (!estado) estado = rawUf;
    if (!municipio) {
      municipio = toSmartTitleCase(
        rawCity
          .replace(/^(?:Munic[ií]pio|Prefeitura(?:\s+Municipal)?|Cidade|Comarca)\s+d[eoas]\s+/i, '')
          .replace(/^(?:de|do|da|dos|das)\s+/i, '')
      );
    }
    if (estado && municipio) break;
  }

  // 3. Fallback: extract municipality from orgao ("Prefeitura Municipal de X" / "Fundo Municipal de Saúde de X")
  if (!municipio && orgao) {
    const fromOrgao = orgao.match(
      /(?:Prefeitura(?:\s+Municipal)?|Munic[ií]pio|Fundo\s+Municipal\s+de\s+Sa[úu]de|Secretaria\s+Municipal\s+de\s+Sa[úu]de)\s+d[eoas]\s+([^/\-–—,;(]{2,70})/i
    );
    if (fromOrgao?.[1]) {
      municipio = toSmartTitleCase(cleanEntityPhrase(fromOrgao[1]));
    }
  }

  // 4. Fallback UF: standalone "/SC" or "- SC" in header
  if (!estado) {
    const standaloneUf = headerText.match(new RegExp(`[\\/\\-–—]\\s*(${ufListPattern})\\b`));
    if (standaloneUf?.[1]) {
      estado = standaloneUf[1].toUpperCase();
    }
  }

  // Clean trailing UF or leading preposition from municipio
  if (municipio) {
    municipio = municipio.replace(/^(?:de|do|da|dos|das)\s+/i, '').trim();
    if (estado) {
      municipio = municipio.replace(new RegExp(`\\s*(?:\\/|[-–—,])\\s*${estado}$`, 'i'), '').trim();
    }
  }

  return {
    estado: normalizeUf(estado),
    municipio: municipio.slice(0, 160),
  };
}

function extractDataSessao(text: string): { value: string; hourWasAssumed: boolean } {
  const sample = text.slice(0, 18000);
  const keywordRegex =
    /(?:sess[aã]o\s+p[uú]blica|abertura\s+(?:da\s+sess[aã]o|das\s+propostas|do\s+certame|dos\s+envelopes)|in[ií]cio\s+da\s+(?:sess[aã]o|disputa)|data\s+(?:e\s+hor[aá]rio\s+)?(?:da\s+)?(?:abertura|sess[aã]o|disputa|realiza[çc][aã]o)|realiza[çc][aã]o\s+da\s+sess[aã]o|recebimento\s+(?:das\s+)?propostas)/gi;

  const matches = [...sample.matchAll(keywordRegex)];

  for (const kw of matches) {
    const start = Math.max(0, (kw.index ?? 0) - 40);
    const windowStr = sample.slice(start, start + 260);

    // Numeric DD/MM/YYYY
    const dateMatch = windowStr.match(/(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})/);
    if (dateMatch) {
      const day = dateMatch[1].padStart(2, '0');
      const month = dateMatch[2].padStart(2, '0');
      const year = dateMatch[3];
      if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
        const afterDate = windowStr.slice((dateMatch.index ?? 0) + dateMatch[0].length);
        const timeMatch =
          afterDate.match(/(?:[àa]s|hor[aá]rio|hora|in[ií]cio)?[^\d]{0,20}(\d{1,2})\s*(?::|h|horas?)\s*(\d{2})?/i) ||
          windowStr.match(/(\d{1,2})\s*(?::|h)\s*(\d{2})/i);

        if (timeMatch) {
          const h = Number(timeMatch[1]);
          const m = Number(timeMatch[2] || '0');
          if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
            return {
              value: `${year}-${month}-${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
              hourWasAssumed: false,
            };
          }
        }
        return {
          value: `${year}-${month}-${day}T09:00`,
          hourWasAssumed: true,
        };
      }
    }

    // Written date: "28 de maio de 2026"
    const writtenMatch = stripAccents(windowStr).match(
      /(\d{1,2})\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(20\d{2})/i
    );
    if (writtenMatch) {
      const day = writtenMatch[1].padStart(2, '0');
      const month = MONTHS_PT[writtenMatch[2].toLowerCase()];
      const year = writtenMatch[3];
      if (month) {
        const timeMatch = windowStr.match(/(\d{1,2})\s*(?::|h)\s*(\d{2})?/i);
        const h = timeMatch ? Number(timeMatch[1]) : 9;
        const m = timeMatch ? Number(timeMatch[2] || '0') : 0;
        const validTime = Boolean(timeMatch && h >= 0 && h <= 23 && m >= 0 && m <= 59);
        return {
          value: `${year}-${month}-${day}T${String(validTime ? h : 9).padStart(2, '0')}:${String(
            validTime ? m : 0
          ).padStart(2, '0')}`,
          hourWasAssumed: !validTime,
        };
      }
    }
  }

  return { value: '', hourWasAssumed: false };
}

function extractValorEstimado(text: string): number | null {
  const sample = text.slice(0, 35000);
  const keywordRegex =
    /(?:valor\s+(?:global\s+)?(?:total\s+)?(?:estimado|m[aá]ximo|de\s+refer[eê]ncia|previsto|or[çc]ado)|pre[çc]o\s+(?:global\s+)?(?:total\s+)?m[aá]ximo|or[çc]amento\s+estimado|estimativa\s+de\s+valor|valor\s+total\s+(?:da\s+contrata[çc][aã]o|do\s+objeto|previsto)|recurso\s+or[çc]ament[aá]rio)/gi;

  const matches = [...sample.matchAll(keywordRegex)];
  for (const kw of matches) {
    const start = kw.index ?? 0;
    const windowStr = sample.slice(start, start + 240);
    const moneyMatch = windowStr.match(/R\$\s*([\d.]+,\d{2})/);
    if (moneyMatch?.[1]) {
      const parsed = parsePtBrMoney(moneyMatch[1]);
      if (parsed !== null && parsed > 0) return parsed;
    }
  }

  // Secondary check: "R$ X.XXX,XX" near "global" or "total"
  const fallbackMatch = sample.match(
    /(?:total|global|anual|estimado)[^\n]{0,40}R\$\s*([\d.]+,\d{2})/i
  );
  if (fallbackMatch?.[1]) {
    const parsed = parsePtBrMoney(fallbackMatch[1]);
    if (parsed !== null && parsed >= 1000) return parsed;
  }

  return null;
}

function extractResumo(text: string): string {
  const sections: string[] = [];

  // (1) Objeto
  const objetoMatch = text.match(
    /(?:(?:DO\s+OBJETO|OBJETO\s*:|1\.\s*DO\s+OBJETO|1\.1\.?\s*(?:O\s+presente|Constitui\s+objeto|Tem\s+por\s+objeto|Objeto)))([\s\S]{30,900})/i
  );
  if (objetoMatch?.[1]) {
    const cleanedObj = objetoMatch[1]
      .replace(/^\s*[:\-–—.]+\s*/, '')
      .split(/\n\s*(?:(?:[2-9]|\d{2})\.\s+|CL[AÁ]USULA\s+|DA\s+PARTICIPA|DA\s+QUALIFICA|DA\s+HABILITA|DOS\s+RECURSOS|DAS\s+CONDI|DO\s+PRAZO)/i)[0]
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 520);
    if (cleanedObj.length >= 25) {
      sections.push(`(1) Objeto: ${cleanedObj}${cleanedObj.length >= 520 ? '...' : ''}`);
    }
  }

  // (2) Habilitação / Qualificação Técnica
  const sentences = text
    .slice(0, 45000)
    .replace(/\r/g, '\n')
    .split(/(?<=[.;])\s+|\n{2,}/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 30 && s.length <= 320);

  const habKeywords =
    /atestado\s+de\s+capacidade|qualifica[çc][aã]o\s+t[ée]cnica|registro\s+no\s+conselho|\bCRM\b|\bCOREN\b|\bCNES\b|\bCRF\b|respons[aá]vel\s+t[ée]cnico|comprova[çc][aã]o\s+de\s+aptid[aã]o/i;
  const habSnippets: string[] = [];
  for (const s of sentences) {
    if (habKeywords.test(s) && !habSnippets.some((existing) => existing.includes(s.slice(0, 40)))) {
      habSnippets.push(s);
      if (habSnippets.length >= 2) break;
    }
  }
  if (habSnippets.length > 0) {
    sections.push(`(2) Exigências / Qualificação Técnica: ${habSnippets.join(' ')}`);
  }

  // (3) Prazo / Vigência / Local
  const prazoKeywords =
    /prazo\s+de\s+vig[eê]ncia|vig[eê]ncia\s+do\s+contrato|prazo\s+de\s+execu[çc][aã]o|local\s+da\s+presta[çc][aã]o|dura[çc][aã]o\s+de\s+\d+\s*\(?[a-z\s]*\)?\s*meses/i;
  const prazoSnippets: string[] = [];
  for (const s of sentences) {
    if (prazoKeywords.test(s) && !prazoSnippets.some((existing) => existing.includes(s.slice(0, 40)))) {
      prazoSnippets.push(s);
      if (prazoSnippets.length >= 2) break;
    }
  }
  if (prazoSnippets.length > 0) {
    sections.push(`(3) Prazo e Local: ${prazoSnippets.join(' ')}`);
  }

  if (sections.length === 0) {
    const fallbackSnippet = text.replace(/\s+/g, ' ').trim().slice(0, 450);
    if (fallbackSnippet) {
      sections.push(`Trecho inicial do edital: ${fallbackSnippet}${text.length > 450 ? '...' : ''}`);
    }
  }

  return sections.join('\n\n').slice(0, 5500);
}

/**
 * Executa extração heurística 100% local de um texto de edital brasileiro.
 */
export function parseEditalTextLocally(rawText: string): LocalEditalParseReport {
  const cleanText = rawText.replace(/\r\n/g, '\n').trim();
  const headerText = cleanText.slice(0, 5500);

  const modalidade = detectModalidadeFromText(headerText);
  const numero_edital = extractNumeroEdital(headerText);
  const orgao = extractOrgao(headerText);
  const { estado, municipio } = extractUfAndMunicipio(headerText, orgao);
  const sessaoResult = extractDataSessao(cleanText);
  const valor_estimado = extractValorEstimado(cleanText);
  const resumo = extractResumo(cleanText);

  const warnings: string[] = [];
  if (sessaoResult.value && sessaoResult.hourWasAssumed) {
    warnings.push('Horário da sessão não localizado com clareza (preenchido provisoriamente como 09:00 — confira no edital).');
  }
  if (!numero_edital) warnings.push('Número do edital não identificado automaticamente.');
  if (!orgao) warnings.push('Órgão contratante não identificado automaticamente.');
  if (valor_estimado === null) warnings.push('Valor estimado não identificado (pode ser sigiloso ou estar em anexo).');

  const extracted: LicitacaoAiExtractionResult = {
    numero_edital: clampStr(numero_edital, 120),
    orgao: clampStr(orgao, 240),
    estado,
    municipio: clampStr(municipio, 160),
    modalidade,
    data_sessao: sessaoResult.value,
    valor_estimado,
    resumo,
  };

  let matchedFieldsCount = 0;
  if (extracted.numero_edital) matchedFieldsCount++;
  if (extracted.orgao) matchedFieldsCount++;
  if (extracted.estado) matchedFieldsCount++;
  if (extracted.municipio) matchedFieldsCount++;
  if (extracted.modalidade !== 'Outro') matchedFieldsCount++;
  if (extracted.data_sessao) matchedFieldsCount++;
  if (extracted.valor_estimado !== null) matchedFieldsCount++;
  if (extracted.resumo) matchedFieldsCount++;

  return {
    extracted,
    matchedFieldsCount,
    warnings,
  };
}

/**
 * Interpreta e sanitiza o JSON colado pelo usuário após análise em IA gratuita (Gemini, ChatGPT etc.).
 */
export function parseEditalJsonFromAi(rawInput: string): LicitacaoAiExtractionResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new EditalLocalParseError('Cole o JSON retornado pela IA antes de importar.');
  }

  // Remove cercas markdown ```json ... ```
  let candidate = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  // Caso o usuário tenha copiado texto antes/depois do JSON, extrai o bloco { ... }
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidate = candidate.slice(firstBrace, lastBrace + 1);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    throw new EditalLocalParseError(
      'O texto colado não contém um JSON válido. Copie exatamente o bloco entre { e } devolvido pelo Gemini.'
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new EditalLocalParseError(
      'Formato inválido: o JSON precisa ser um objeto com os campos do edital (numero_edital, orgao, estado, etc.).'
    );
  }

  const obj = parsed as Record<string, unknown>;
  const numero_edital = clampStr(obj.numero_edital ?? obj.numeroEdital ?? obj.edital, 120);
  const orgao = clampStr(obj.orgao ?? obj.orgao_contratante ?? obj.entidade, 240);
  const estado = normalizeUf(obj.estado ?? obj.uf);
  const municipio = clampStr(obj.municipio ?? obj.cidade, 160);
  const modalidade = normalizeModalidade(obj.modalidade);
  const data_sessao = normalizeDataSessao(obj.data_sessao ?? obj.dataSessao ?? obj.abertura);
  const valor_estimado = normalizeValorEstimado(
    obj.valor_estimado ?? obj.valorEstimado ?? obj.valor_global ?? obj.valor
  );
  const resumo = clampStr(obj.resumo ?? obj.objeto, 6000);

  const hasUsefulData = Boolean(
    numero_edital || orgao || estado || municipio || data_sessao || valor_estimado !== null || resumo
  );
  if (!hasUsefulData) {
    throw new EditalLocalParseError(
      'O JSON foi lido, mas todos os campos do edital vieram vazios. Verifique se a IA recebeu o arquivo do edital corretamente.'
    );
  }

  return {
    numero_edital,
    orgao,
    estado,
    municipio,
    modalidade,
    data_sessao,
    valor_estimado,
    resumo,
  };
}

export interface ResumoPdfClientExtraction {
  pageCount: number;
  rawText: string;
  resumoObjetivo: string;
  destaquesWhatsapp: string[];
  dataAbertura: string; // YYYY-MM-DDTHH:mm ou ""
  dataLimiteCredenciamento: string; // YYYY-MM-DD ou YYYY-MM-DDTHH:mm ou ""
  vigenciaTexto: string;
  especialidadesValores: LicitacaoEspecialidadeValor[];
}

function parseBrDateMatch(
  dayRaw: string,
  monthRaw: string,
  yearRaw: string,
  hourRaw?: string,
  minuteRaw?: string
): { isoDate: string; isoDateTime: string } | null {
  const dayNum = Number(dayRaw);
  const monthNum = Number(monthRaw);
  const yearNum = Number(yearRaw);
  if (
    !Number.isFinite(dayNum) ||
    !Number.isFinite(monthNum) ||
    !Number.isFinite(yearNum) ||
    dayNum < 1 ||
    dayNum > 31 ||
    monthNum < 1 ||
    monthNum > 12 ||
    yearNum < 2020 ||
    yearNum > 2040
  ) {
    return null;
  }
  const isoDate = `${String(yearNum)}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
  const hour = hourRaw ? String(Math.min(23, Math.max(0, Number(hourRaw)))).padStart(2, '0') : '09';
  const minute = minuteRaw ? String(Math.min(59, Math.max(0, Number(minuteRaw)))).padStart(2, '0') : '00';
  return {
    isoDate,
    isoDateTime: `${isoDate}T${hour}:${minute}`,
  };
}

function extractDateFromLine(line: string): { isoDate: string; isoDateTime: string; hasTime: boolean } | null {
  const br = line.match(
    /(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})(?:[^\d]{1,18}?(\d{1,2})(?:[:hH](\d{2})|h\b))?/
  );
  if (br) {
    const parsed = parseBrDateMatch(br[1], br[2], br[3], br[4], br[5]);
    if (parsed) return { ...parsed, hasTime: Boolean(br[4]) };
  }
  const ext = stripAccents(line)
    .toLowerCase()
    .match(
      /(\d{1,2})\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(20\d{2})/
    );
  if (ext) {
    const month = MONTHS_PT[ext[2]];
    if (month) {
      const parsed = parseBrDateMatch(ext[1], month, ext[3]);
      if (parsed) return { ...parsed, hasTime: false };
    }
  }
  return null;
}

function detectUnidadeValorFromContext(lineNorm: string, hasHourContext: boolean): string {
  if (/plant[aã]o\s*24|24\s*h\b|24\s*horas/i.test(lineNorm)) return 'plantão 24h';
  if (/plant[aã]o\s*12|12\s*h\b|12\s*horas/i.test(lineNorm)) return 'plantão 12h';
  if (/consulta/i.test(lineNorm)) return 'consulta';
  if (/procedimento|exame|laudo|cirurgia/i.test(lineNorm)) return 'procedimento';
  if (/mensal|\/m[eê]s|\bmes\b/i.test(lineNorm)) return 'mensal';
  if (/\/h\b|por\s+hora|valor\s*hora|\bhora\b|horas\b/i.test(lineNorm)) return 'por hora';
  return hasHourContext ? 'por hora' : 'valor fixo';
}

function extractEspecialidadesFromResumoLines(lines: string[]): LicitacaoEspecialidadeValor[] {
  const result: LicitacaoEspecialidadeValor[] = [];
  const seen = new Set<string>();
  const globalTextNorm = stripAccents(lines.join(' ')).toLowerCase();
  const hasHourContext = /valor\s*(?:da\s*)?hora|r\$\s*\/?\s*h|por\s+hora|plant[aã]o/i.test(
    globalTextNorm
  );

  const ignoredTerms =
    /\b(valor\s+total|valor\s+global|valor\s+estimado|total\s+geral|subtotal|orcamento|dotacao|recurso|verba|teto\s+global|valor\s+anual|valor\s+mensal\s+total|pagina\s+\d)\b/i;

  for (let i = 0; i < lines.length && result.length < 30; i += 1) {
    const rawLine = lines[i].replace(/\s+/g, ' ').trim();
    if (!rawLine || rawLine.length < 6) continue;

    const currencyMatch = rawLine.match(/R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/i);
    if (!currencyMatch) continue;

    const lineNorm = stripAccents(rawLine).toLowerCase();
    if (ignoredTerms.test(lineNorm)) continue;

    const valorNum = normalizeValorEstimado(currencyMatch[1]);
    if (valorNum === null || valorNum <= 0 || valorNum > 500_000) continue;

    const idxCurrency = rawLine.indexOf(currencyMatch[0]);
    const beforeCurrency = rawLine.slice(0, idxCurrency);
    const afterCurrency = rawLine.slice(idxCurrency + currencyMatch[0].length);

    const cleanedName = beforeCurrency
      .replace(/^(?:[\-\u2022\u25AA\u25CF*]+|\d{1,2}[.)\-]\s*|item\s*\d+\s*[:\-–—.]?\s*|lote\s*\d+\s*[:\-–—.]?\s*)/i, '')
      .replace(/\s*(?:valor\s*(?:hora|unitario|pago|plantao|da\s*hora)?|r\$)\s*[:\-–—]*\s*$/i, '')
      .replace(/[\s:\-–—|•]+$/, '')
      .trim();

    if (cleanedName.length < 3 || cleanedName.length > 140) continue;
    if (/^\d+([.,/\-]\d+)*$/.test(cleanedName)) continue;

    const dedupeKey = stripAccents(cleanedName).toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const unidade = detectUnidadeValorFromContext(lineNorm, hasHourContext);
    const obsClean = afterCurrency
      .replace(/^(?:\s*[/\-–—:|]\s*(?:hora|h|por\s+hora|plant[aã]o\s*(?:12h|24h)?|consulta|mensal|procedimento|unidade)\b)/i, '')
      .replace(/^[\s:\-–—|,/()]+/, '')
      .replace(/[\s)]+$/, '')
      .trim()
      .slice(0, 160);

    result.push({
      id: `esp_pdf_${i + 1}_${Math.random().toString(36).slice(2, 6)}`,
      especialidade: cleanedName.slice(0, 160),
      valor_hora: valorNum,
      unidade_valor: unidade,
      observacao: obsClean,
    });
  }

  return result;
}

export function parseResumoPdfTextForClient(
  rawText: string,
  pageCount = 1
): ResumoPdfClientExtraction {
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => {
      if (!l) return false;
      if (/^p[aá]gina\s+\d+(?:\s*(?:de|\/)\s*\d+)?$/i.test(l)) return false;
      if (/^\d+\s*\/\s*\d+$/.test(l)) return false;
      return true;
    });

  let dataAbertura = '';
  let dataLimiteCredenciamento = '';
  let vigenciaTexto = '';
  let objetoLinha = '';

  for (const line of rawLines) {
    const norm = stripAccents(line).toLowerCase();

    // Faixa de datas: "de DD/MM/AAAA a/até DD/MM/AAAA"
    const rangeMatch = line.match(
      /(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})\s*(?:a|at[ée]|-|–)\s*(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})/i
    );
    if (
      rangeMatch &&
      /(credenciamento|vigenc|vigente|edital|inscric|recebimento|prazo|periodo|validade)/i.test(
        norm
      )
    ) {
      const startParsed = parseBrDateMatch(rangeMatch[1], rangeMatch[2], rangeMatch[3]);
      const endParsed = parseBrDateMatch(rangeMatch[4], rangeMatch[5], rangeMatch[6]);
      if (startParsed && !dataAbertura) {
        dataAbertura = startParsed.isoDateTime;
      }
      if (endParsed && !dataLimiteCredenciamento) {
        dataLimiteCredenciamento = endParsed.isoDate;
      }
      if (!vigenciaTexto && /(vigenc|vigente|prazo|credenciamento|periodo)/i.test(norm)) {
        vigenciaTexto = line.slice(0, 160);
      }
    }

    // Data de abertura do edital / credenciamento / sessão
    if (
      !dataAbertura &&
      /(abertura|inicio\s+d[oa]\s+(?:credenciamento|edital|recebimento|inscric|sessao)|data\s+d[oa]\s+(?:sessao|abertura|credenciamento|certame|disputa)|sessao\s+publica|a\s+partir\s+de)/i.test(
        norm
      )
    ) {
      const found = extractDateFromLine(line);
      if (found) {
        dataAbertura = found.isoDateTime;
      }
    }

    // Data limite / encerramento / vigência até
    if (
      !dataLimiteCredenciamento &&
      /(data\s+limite|prazo\s+limite|limite\s+(?:para\s+)?(?:credenciamento|inscric|entrega|envio)|encerramento|termino|vigente\s+ate|valido\s+ate|fim\s+d[oa]\s+(?:credenciamento|vigenc|prazo)|recebimento\s+ate|ate\s+(?:o\s+dia\s+)?\d{1,2}\/)/i.test(
        norm
      )
    ) {
      const found = extractDateFromLine(line);
      if (found) {
        dataLimiteCredenciamento = found.hasTime ? found.isoDateTime : found.isoDate;
      }
    }

    // Texto de vigência (ex.: "Vigência: 12 meses" ou "Prazo de vigência...")
    if (
      !vigenciaTexto &&
      /(vigenc|vigente|prazo\s+de\s+(?:vigencia|execucao|contrato|credenciamento)|validade\s+do\s+(?:edital|credenciamento))/i.test(
        norm
      ) &&
      line.length >= 10
    ) {
      vigenciaTexto = line.slice(0, 160);
    }

    // Linha de objeto
    if (
      !objetoLinha &&
      /^(?:\d+[.)\-]\s*)?(?:objeto|resumo\s+do\s+objeto|finalidade)\s*[:\-–—]/i.test(norm)
    ) {
      const cleanedObj = line
        .replace(/^(?:\d+[.)\-]\s*)?(?:objeto|resumo\s+do\s+objeto|finalidade)\s*[:\-–—]\s*/i, '')
        .trim();
      if (cleanedObj.length >= 12) {
        objetoLinha = cleanedObj.slice(0, 260);
      }
    }
  }

  const especialidadesValores = extractEspecialidadesFromResumoLines(rawLines);

  // Monta resumo objetivo preservando a clareza do PDF de 1-2 páginas
  const resumoObjetivo = rawLines.join('\n').slice(0, 2800).trim();

  // Seleciona destaques curtos e objetivos para a mensagem do WhatsApp
  const destaquesWhatsapp: string[] = [];
  if (objetoLinha) {
    destaquesWhatsapp.push(`Objeto: ${objetoLinha}`);
  } else {
    // Pega as primeiras linhas descritivas (evitando títulos soltos muito curtos)
    const descriptive = rawLines.filter(
      (l) =>
        l.length >= 25 &&
        !/R\$\s*\d/.test(l) &&
        !/(abertura|data\s+limite|prazo\s+limite|encerramento)/i.test(stripAccents(l))
    );
    if (descriptive.length > 0) {
      destaquesWhatsapp.push(descriptive.slice(0, 2).join(' ').slice(0, 240));
    }
  }

  if (vigenciaTexto) {
    destaquesWhatsapp.push(vigenciaTexto);
  }

  return {
    pageCount,
    rawText,
    resumoObjetivo,
    destaquesWhatsapp,
    dataAbertura,
    dataLimiteCredenciamento,
    vigenciaTexto,
    especialidadesValores,
  };
}

export async function extractResumoPdfClientData(
  pdfBlobOrFile: Blob
): Promise<ResumoPdfClientExtraction> {
  const { text, pageCount } = await extractTextFromPdfBlob(pdfBlobOrFile, 6);
  return parseResumoPdfTextForClient(text, pageCount);
}

