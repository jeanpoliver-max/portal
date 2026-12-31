import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Carrega configuração pública do Firebase para validação do ID Token via Identity Toolkit
interface FirebaseAppletConfig {
  apiKey?: string;
  projectId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw) as FirebaseAppletConfig;
  } catch {
    return {};
  }
}

const firebaseConfig = loadFirebaseConfig();

// Cliente Gemini compartilhado no servidor (chave nunca exposta ao navegador)
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Rate limit simples em memória por usuário autenticado (15 req / 5 min)
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const rateLimitMap = new Map<string, number[]>();

function checkRateLimit(uid: string): boolean {
  const now = Date.now();
  const timestamps = (rateLimitMap.get(uid) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitMap.set(uid, timestamps);
    return false;
  }
  timestamps.push(now);
  rateLimitMap.set(uid, timestamps);
  return true;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser | null> {
  if (!idToken || idToken.length > 8192 || !firebaseConfig.apiKey) {
    return null;
  }
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        disabled?: boolean;
      }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user.email || user.disabled) return null;
    return {
      uid: user.localId,
      email: user.email,
      emailVerified: Boolean(user.emailVerified),
    };
  } catch {
    return null;
  }
}

const VALID_UFS = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

const VALID_MODALIDADES = [
  'Pregão Eletrônico',
  'Concorrência',
  'Dispensa',
  'Credenciamento',
  'Chamamento Público / Credenciamento',
  'Outro',
] as const;

type ModalidadeLicitacao = (typeof VALID_MODALIDADES)[number];

const LICITACAO_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    numero_edital: {
      type: 'string',
      description:
        'Número/ano do edital ou processo licitatório (ex.: PE 014/2026 ou Processo 120/2026). Retorne string vazia se não constar no documento.',
    },
    orgao: {
      type: 'string',
      description:
        'Nome completo do órgão contratante, prefeitura, secretaria ou fundo municipal. Retorne string vazia se não constar.',
    },
    estado: {
      type: 'string',
      description:
        'Sigla da Unidade Federativa brasileira com 2 letras maiúsculas (ex.: SP, SC, PR, MG). Retorne string vazia se não constar.',
    },
    municipio: {
      type: 'string',
      description: 'Nome do município. Retorne string vazia se não constar.',
    },
    modalidade: {
      type: 'string',
      enum: [
        'Pregão Eletrônico',
        'Concorrência',
        'Dispensa',
        'Credenciamento',
        'Chamamento Público / Credenciamento',
        'Outro',
      ],
      description: 'Modalidade licitatória classificada exatamente dentre as opções permitidas.',
    },
    data_sessao: {
      type: 'string',
      description:
        'Data e hora da abertura ou sessão pública no formato YYYY-MM-DDTHH:mm (se houver apenas data, use YYYY-MM-DDT09:00; se não constar no documento, retorne string vazia).',
    },
    valor_estimado: {
      type: ['number', 'null'],
      description:
        'Valor global estimado como número decimal puro (ex.: 450000.00), sem símbolo R$ ou pontos de milhar. Retorne null se não constar no documento.',
    },
    resumo: {
      type: 'string',
      description:
        'Resumo executivo objetivo em português contendo: (1) objeto principal, (2) principais exigências de habilitação/atestados técnicos identificados e (3) prazo ou local de execução.',
    },
  },
  required: [
    'numero_edital',
    'orgao',
    'estado',
    'municipio',
    'modalidade',
    'data_sessao',
    'valor_estimado',
    'resumo',
  ],
};

const SYSTEM_INSTRUCTION =
  'Você é um especialista sênior em análise de editais de licitações públicas brasileiras (Lei 14.133/2021, Lei 8.666/1993, Chamamentos Públicos e Terceiro Setor/Saúde). ' +
  'Extraia informações estritamente presentes no conteúdo fornecido. ' +
  'NUNCA invente, suponha ou chute números, datas, valores ou nomes de órgãos. ' +
  'Quando um campo não constar no documento, retorne "" (string vazia) ou null (para valor_estimado). ' +
  'Responda exclusivamente em JSON válido conforme o schema solicitado, em Português do Brasil (pt-BR).';

const EXTRACTION_PROMPT =
  'Analise o edital ou trecho de edital abaixo e extraia os seguintes campos em JSON:\n' +
  '- numero_edital: número/ano do edital ou processo\n' +
  '- orgao: nome do órgão/prefeitura/fundo municipal\n' +
  '- estado: sigla da UF (ex.: SP, SC, PR, MG)\n' +
  '- municipio: nome do município\n' +
  '- modalidade: classificar exatamente entre ("Pregão Eletrônico", "Concorrência", "Dispensa", "Credenciamento", "Chamamento Público / Credenciamento", "Outro")\n' +
  '- data_sessao: data e hora da abertura/sessão no formato YYYY-MM-DDTHH:mm (se houver; caso contrário, "")\n' +
  '- valor_estimado: número decimal puro (ex.: 450000.00), sem "R$" ou pontos de milhar (ou null se não informado)\n' +
  '- resumo: resumo executivo objetivo contendo (1) objeto principal, (2) principais exigências de habilitação/atestados técnicos identificados e (3) prazo ou local de execução.\n\n' +
  'Se algum dado não existir no documento, retorne null ou "", NUNCA invente números ou datas.';

function sanitizeString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\u0000/g, '').trim().slice(0, maxLen);
}

function normalizeUf(val: unknown): string {
  const s = sanitizeString(val, 10).toUpperCase().replace(/[^A-Z]/g, '');
  if (s.length === 2 && VALID_UFS.has(s)) return s;
  return '';
}

function normalizeModalidade(val: unknown): ModalidadeLicitacao {
  const s = sanitizeString(val, 80);
  if ((VALID_MODALIDADES as readonly string[]).includes(s)) {
    return s as ModalidadeLicitacao;
  }
  const lower = s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (lower.includes('pregao')) return 'Pregão Eletrônico';
  if (lower.includes('concorrencia')) return 'Concorrência';
  if (lower.includes('dispensa') || lower.includes('inexigib')) return 'Dispensa';
  if (lower.includes('credenciament') && !lower.includes('chamamento')) {
    return 'Credenciamento';
  }
  if (lower.includes('chamamento') || lower.includes('credenciament')) {
    return 'Chamamento Público / Credenciamento';
  }
  return 'Outro';
}

function normalizeDataSessao(val: unknown): string {
  const s = sanitizeString(val, 32);
  if (!s) return '';
  // Aceita YYYY-MM-DDTHH:mm ou YYYY-MM-DD HH:mm
  const match = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  if (match) return `${match[1]}T${match[2]}`;
  const dateOnly = s.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (dateOnly) return `${dateOnly[1]}T09:00`;
  return '';
}

function normalizeValorEstimado(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) && val >= 0 && val <= 1e13 ? Math.round(val * 100) / 100 : null;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/R\$/gi, '').replace(/\s+/g, '');
    if (!cleaned) return null;
    const normalized =
      cleaned.includes(',') && cleaned.includes('.')
        ? cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
          ? cleaned.replace(/\./g, '').replace(',', '.')
          : cleaned.replace(/,/g, '')
        : cleaned.includes(',')
        ? cleaned.replace(',', '.')
        : cleaned;
    const n = Number(normalized.replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) && n >= 0 && n <= 1e13 ? Math.round(n * 100) / 100 : null;
  }
  return null;
}

function parseJsonFromModelText(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const parsed = JSON.parse(candidate) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVALID_JSON_OBJECT');
  }
  return parsed as Record<string, unknown>;
}

async function runWithRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('ECONNRESET') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('fetch failed');
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError;
}

const MAX_PDF_BASE64_CHARS = 16 * 1024 * 1024; // ~12 MB arquivo PDF bruto
const MAX_TEXT_CHARS = 120_000;

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = new Set<string>(['https://portal.hemeragestao.com.br']);
  if (process.env.APP_URL) {
    try {
      allowedOrigins.add(new URL(process.env.APP_URL).origin);
    } catch {
      // ignora APP_URL malformado
    }
  }

  app.use('/api', (req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/licitacoes/analisar-edital', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const verifiedUser = await verifyFirebaseIdToken(token);
      if (!verifiedUser || !verifiedUser.emailVerified) {
        res.status(401).json({
          error: 'Sessão não autenticada ou e-mail não verificado. Faça login novamente no portal.',
        });
        return;
      }

      if (!checkRateLimit(verifiedUser.uid)) {
        res.status(429).json({
          error:
            'Limite temporário de análises com IA atingido. Aguarde alguns minutos e tente novamente.',
        });
        return;
      }

      const body = req.body as {
        mode?: unknown;
        pdfBase64?: unknown;
        text?: unknown;
        fileName?: unknown;
      };

      const mode = body?.mode;
      if (mode !== 'pdf' && mode !== 'text') {
        res.status(400).json({
          error: 'Modo de análise inválido. Selecione envio de PDF ou colagem de texto.',
        });
        return;
      }

      let interactionInput:
        | string
        | Array<
            | { type: 'document'; mime_type: 'application/pdf'; data: string }
            | { type: 'text'; text: string }
          >;

      if (mode === 'pdf') {
        if (typeof body.pdfBase64 !== 'string' || !body.pdfBase64.trim()) {
          res.status(400).json({
            error: 'Nenhum arquivo PDF válido foi enviado.',
            suggestTextMode: true,
          });
          return;
        }
        const stripped = body.pdfBase64
          .trim()
          .replace(/^data:application\/pdf;base64,/i, '')
          .replace(/\s+/g, '');

        if (stripped.length > MAX_PDF_BASE64_CHARS) {
          res.status(413).json({
            error:
              'O PDF excede o limite recomendado de 12 MB para leitura direta. Use a aba "Colar Texto / Primeira Página" com o preâmbulo e o objeto do edital.',
            suggestTextMode: true,
          });
          return;
        }

        // Verifica assinatura mágica %PDF- (em Base64 começa com JVBERi0)
        if (!stripped.startsWith('JVBERi0')) {
          res.status(400).json({
            error:
              'O arquivo enviado não parece ser um PDF válido. Verifique o arquivo ou cole o texto na aba "Colar Texto / Primeira Página".',
            suggestTextMode: true,
          });
          return;
        }

        interactionInput = [
          {
            type: 'document',
            mime_type: 'application/pdf',
            data: stripped,
          },
          {
            type: 'text',
            text: EXTRACTION_PROMPT,
          },
        ];
      } else {
        if (typeof body.text !== 'string') {
          res.status(400).json({ error: 'Cole o texto do edital antes de analisar.' });
          return;
        }
        const trimmedText = body.text.trim();
        if (trimmedText.length < 20) {
          res.status(400).json({
            error:
              'O texto colado é muito curto. Cole ao menos o cabeçalho, objeto ou preâmbulo do edital.',
          });
          return;
        }
        if (trimmedText.length > MAX_TEXT_CHARS) {
          res.status(413).json({
            error:
              'O texto colado excede o limite de 120.000 caracteres. Cole apenas o preâmbulo, objeto, exigências de habilitação e dados da sessão.',
          });
          return;
        }
        interactionInput = `${EXTRACTION_PROMPT}\n\n--- TEXTO DO EDITAL ---\n${trimmedText}`;
      }

      const ai = getGeminiClient();
      const interaction = await runWithRetry(() =>
        ai.interactions.create({
          model: 'gemini-2.5-flash',
          input: interactionInput,
          system_instruction: SYSTEM_INSTRUCTION,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: LICITACAO_RESPONSE_SCHEMA,
          },
        })
      );

      const rawOutput = interaction.output_text?.trim() || '';
      if (!rawOutput) {
        res.status(422).json({
          error:
            mode === 'pdf'
              ? 'A IA não conseguiu extrair texto legível deste PDF (ele pode estar protegido ou digitalizado com baixa resolução). Tente usar a aba "Colar Texto / Primeira Página".'
              : 'A IA não retornou dados estruturados para o texto informado. Revise o trecho colado e tente novamente.',
          suggestTextMode: mode === 'pdf',
        });
        return;
      }

      const parsed = parseJsonFromModelText(rawOutput);
      const extracted = {
        numero_edital: sanitizeString(parsed.numero_edital, 120),
        orgao: sanitizeString(parsed.orgao, 240),
        estado: normalizeUf(parsed.estado),
        municipio: sanitizeString(parsed.municipio, 160),
        modalidade: normalizeModalidade(parsed.modalidade),
        data_sessao: normalizeDataSessao(parsed.data_sessao),
        valor_estimado: normalizeValorEstimado(parsed.valor_estimado),
        resumo: sanitizeString(parsed.resumo, 6000),
      };

      const hasAnyUsefulField = Boolean(
        extracted.numero_edital ||
          extracted.orgao ||
          extracted.municipio ||
          extracted.resumo ||
          extracted.valor_estimado !== null
      );

      if (!hasAnyUsefulField) {
        res.status(422).json({
          error:
            mode === 'pdf'
              ? 'Não foi possível identificar informações de edital neste PDF (documento possivelmente ilegível ou sem camada de texto). Use a aba "Colar Texto / Primeira Página".'
              : 'Não foi possível identificar dados de edital no texto fornecido. Cole o preâmbulo ou a primeira página do edital.',
          suggestTextMode: mode === 'pdf',
        });
        return;
      }

      res.json({ ok: true, data: extracted });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[analisar-edital] Erro:', message);

      if (message === 'GEMINI_API_KEY_MISSING') {
        res.status(503).json({
          error:
            'A chave da API do Gemini não está configurada no servidor. Verifique as configurações em Settings > Secrets.',
          suggestTextMode: false,
        });
        return;
      }

      const lower = message.toLowerCase();
      if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
        res.status(403).json({
          error:
            'Chave da API do Gemini inválida ou sem permissão. Verifique em Settings > Secrets.',
          suggestTextMode: false,
        });
        return;
      }
      if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
        res.status(429).json({
          error:
            'Cota da API do Gemini temporariamente excedida. Aguarde alguns instantes ou verifique o faturamento em Settings > Secrets.',
          suggestTextMode: false,
        });
        return;
      }
      if (
        lower.includes('too large') ||
        lower.includes('payload') ||
        lower.includes('token') ||
        lower.includes('pages') ||
        lower.includes('invalid_argument')
      ) {
        res.status(422).json({
          error:
            'O PDF é muito extenso ou possui formato incompatível para leitura direta. Use a aba "Colar Texto / Primeira Página" colando o preâmbulo e o objeto do edital.',
          suggestTextMode: true,
        });
        return;
      }

      res.status(500).json({
        error:
          'Não foi possível concluir a análise automática do edital no momento. Tente novamente ou use a aba "Colar Texto / Primeira Página".',
        suggestTextMode: true,
      });
    }
  });

  // Trata erro de payload muito grande ou qualquer erro em rotas /api como JSON
  app.use((err: unknown, req: Request, res: Response, next: (e?: unknown) => void) => {
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.too.large'
    ) {
      res.status(413).json({
        error:
          'O arquivo PDF selecionado é muito grande para envio direto. Use a aba "Colar Texto / Primeira Página" com o texto do objeto e preâmbulo do edital.',
        suggestTextMode: true,
      });
      return;
    }
    if (req.path.startsWith('/api/')) {
      const msg = err instanceof Error ? err.message : 'Erro interno ao processar requisição.';
      console.error('[api-error]', req.path, msg);
      res.status(400).json({
        error: 'Não foi possível processar o envio para análise com IA. Tente novamente ou use a aba "Colar Texto / Primeira Página".',
        suggestTextMode: true,
      });
      return;
    }
    next(err);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hêmera Gestão server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
