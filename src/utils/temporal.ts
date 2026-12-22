import {
  ContratoStatusNivel,
  ContratoUnidade,
  DashboardDatabase,
  DerivedTemporal,
  FilterState,
  ProjetoFase,
  ProjetoTipo,
  ProjetoVigenciaModelo,
  Sazonalidade,
  Semestre,
  StatusMeta,
  TemporalFields,
} from '../types/dashboard';

export const MESES_PT: { value: number; label: string; short: string }[] = [
  { value: 1, label: 'Janeiro', short: 'Jan' },
  { value: 2, label: 'Fevereiro', short: 'Fev' },
  { value: 3, label: 'Março', short: 'Mar' },
  { value: 4, label: 'Abril', short: 'Abr' },
  { value: 5, label: 'Maio', short: 'Mai' },
  { value: 6, label: 'Junho', short: 'Jun' },
  { value: 7, label: 'Julho', short: 'Jul' },
  { value: 8, label: 'Agosto', short: 'Ago' },
  { value: 9, label: 'Setembro', short: 'Set' },
  { value: 10, label: 'Outubro', short: 'Out' },
  { value: 11, label: 'Novembro', short: 'Nov' },
  { value: 12, label: 'Dezembro', short: 'Dez' },
];

export function getMonthLabel(mes: number, short = false): string {
  const found = MESES_PT.find((m) => m.value === mes);
  if (!found) return `Mês ${mes}`;
  return short ? found.short : found.label;
}

export function deriveTemporalFields(dataReferencia: string): DerivedTemporal {
  const clean = (dataReferencia || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) {
    const now = new Date();
    const ano = now.getFullYear();
    const mes = now.getMonth() + 1;
    const dia = now.getDate();
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      data_referencia: `${ano}-${pad(mes)}-${pad(dia)}`,
      ano,
      semestre: mes <= 6 ? 1 : 2,
      mes,
      dia,
    };
  }
  const ano = Number(match[1]);
  const mes = Math.min(12, Math.max(1, Number(match[2])));
  const dia = Math.min(31, Math.max(1, Number(match[3])));
  const semestre: Semestre = mes <= 6 ? 1 : 2;
  return {
    data_referencia: clean,
    ano,
    semestre,
    mes,
    dia,
  };
}

export function isDateInRange(dateStr: string, startStr: string, endStr: string): boolean {
  if (!dateStr || !startStr || !endStr) return false;
  return dateStr >= startStr && dateStr <= endStr;
}

export function getRecordSeasonality(
  record: TemporalFields,
  sazonalidades: Sazonalidade[]
): Sazonalidade | null {
  return (
    sazonalidades.find((s) =>
      isDateInRange(record.data_referencia, s.data_inicio, s.data_fim)
    ) ?? null
  );
}

export function getRecordSeasonalityMatches(
  dataReferencia: string,
  sazonalidades: Sazonalidade[]
): Sazonalidade[] {
  return sazonalidades.filter((s) =>
    isDateInRange(dataReferencia, s.data_inicio, s.data_fim)
  );
}

export function matchesFilters<T extends TemporalFields>(
  record: T,
  filters: FilterState,
  sazonalidades: Sazonalidade[]
): boolean {
  const temp = deriveTemporalFields(record.data_referencia);
  if (filters.ano !== 'todos' && temp.ano !== filters.ano) return false;
  if (filters.semestre !== 'todos' && temp.semestre !== filters.semestre) return false;
  if (filters.mes !== 'todos' && temp.mes !== filters.mes) return false;
  if (filters.dia !== 'todos' && temp.dia !== filters.dia) return false;
  if (filters.sazonalidade_id !== 'todas') {
    const targetSeason = sazonalidades.find((s) => s.id === filters.sazonalidade_id);
    if (!targetSeason) return false;
    return isDateInRange(
      record.data_referencia,
      targetSeason.data_inicio,
      targetSeason.data_fim
    );
  }
  return true;
}

export function calculateAchievement(
  realizado: number,
  meta: number,
  menorMelhor = false
): {
  atingimento_pct: number;
  diferenca: number;
  status: StatusMeta;
} {
  const diferenca = Number((realizado - meta).toFixed(1));
  if (meta <= 0) {
    return {
      atingimento_pct: realizado > 0 ? 100 : 0,
      diferenca,
      status: 'acima_da_meta',
    };
  }
  const pct = Number(((realizado / meta) * 100).toFixed(1));
  if (menorMelhor) {
    let status: StatusMeta = 'acima_da_meta';
    if (realizado > meta) {
      status = 'critico';
    } else if (realizado > meta * 0.8) {
      status = 'atencao';
    }
    return { atingimento_pct: pct, diferenca, status };
  }
  let status: StatusMeta = 'critico';
  if (pct >= 100) {
    status = 'acima_da_meta';
  } else if (pct >= 80) {
    status = 'atencao';
  }
  return { atingimento_pct: pct, diferenca, status };
}

export function calculateAgendaMetrics(
  vagasOfertadas: number,
  agendados: number,
  realizados: number
): {
  faltas: number;
  absenteismo_pct: number;
  ocupacao_pct: number;
} {
  const faltas = agendados > 0 ? Math.max(0, agendados - realizados) : 0;
  const absenteismo_pct =
    agendados > 0 ? Number(((faltas / agendados) * 100).toFixed(1)) : 0;
  const ocupacao_pct =
    vagasOfertadas > 0 ? Number(((agendados / vagasOfertadas) * 100).toFixed(1)) : 0;
  return { faltas, absenteismo_pct, ocupacao_pct };
}

export function calculateOuvidoriaMetrics(
  muitoSatisfatorio: number,
  satisfatorio: number,
  regular: number,
  ruim: number,
  metaSatisfacaoPct: number
): {
  total_manifestacoes: number;
  positivos: number;
  satisfacao_pct: number;
  diferenca_meta_pp: number;
  status: StatusMeta;
} {
  const total_manifestacoes = muitoSatisfatorio + satisfatorio + regular + ruim;
  const positivos = muitoSatisfatorio + satisfatorio;
  const satisfacao_pct =
    total_manifestacoes > 0
      ? Number(((positivos / total_manifestacoes) * 100).toFixed(1))
      : 0;
  const diferenca_meta_pp = Number((satisfacao_pct - metaSatisfacaoPct).toFixed(1));
  let status: StatusMeta = 'critico';
  if (satisfacao_pct >= metaSatisfacaoPct) {
    status = 'acima_da_meta';
  } else if (satisfacao_pct >= metaSatisfacaoPct * 0.85) {
    status = 'atencao';
  }
  return {
    total_manifestacoes,
    positivos,
    satisfacao_pct,
    diferenca_meta_pp,
    status,
  };
}

export function formatDateBR(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatNumberBR(value: number, decimals = 0): string {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatDiffBR(diff: number, unit = '', decimals = 0): string {
  const sign = diff > 0 ? '+' : '';
  return `${sign}${formatNumberBR(diff, decimals)}${unit ? ` ${unit}` : ''}`;
}

export function generateId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function escapeCSVField(value: unknown): string {
  const str = String(value ?? '');
  if (str.includes(';') || str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function parseCSV(text: string): Record<string, string>[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return [];

  const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';

  const splitRow = (row: string): string[] => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < row.length; i++) {
      const char = row[i];
      if (char === '"') {
        if (inQuotes && row[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === delimiter && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  };

  const headers = splitRow(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = splitRow(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}

export function formatCNPJInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 14);
  return digits
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2');
}

export function formatCurrencyBR(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(value) ? value : 0);
}

export function formatFileSizeBR(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function calculateContractExpiry(
  dataFimIso: string,
  referenceDateIso?: string,
  options?: { prazo_indeterminado?: boolean; situacao_contratual?: ContratoUnidade['situacao_contratual'] }
): {
  dias_restantes: number;
  nivel: ContratoStatusNivel;
  rotulo: string;
} {
  if (options?.situacao_contratual === 'distratado') {
    return {
      dias_restantes: 0,
      nivel: 'verde',
      rotulo: 'Distratado / Encerrado',
    };
  }

  if (options?.situacao_contratual === 'substituido') {
    return {
      dias_restantes: 0,
      nivel: 'verde',
      rotulo: 'Substituído (Histórico)',
    };
  }

  if (options?.prazo_indeterminado) {
    return {
      dias_restantes: 9999,
      nivel: 'verde',
      rotulo: 'Vigente (Prazo Indeterminado)',
    };
  }

  const parseLocalDay = (iso: string): number => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || '').trim());
    if (!m) {
      const now = new Date();
      return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    }
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };

  const todayMs = referenceDateIso
    ? parseLocalDay(referenceDateIso)
    : (() => {
        const now = new Date();
        return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      })();
  const endMs = parseLocalDay(dataFimIso);
  const dias_restantes = Math.round((endMs - todayMs) / (1000 * 60 * 60 * 24));

  if (dias_restantes <= 10) {
    const rotulo =
      dias_restantes < 0
        ? `Vencido há ${Math.abs(dias_restantes)} dia${Math.abs(dias_restantes) === 1 ? '' : 's'}`
        : dias_restantes === 0
        ? 'Vence hoje'
        : `Vence em ${dias_restantes} dia${dias_restantes === 1 ? '' : 's'}`;
    return { dias_restantes, nivel: 'vermelho', rotulo };
  }

  if (dias_restantes <= 20) {
    return {
      dias_restantes,
      nivel: 'amarelo',
      rotulo: `Faltam ${dias_restantes} dias`,
    };
  }

  return {
    dias_restantes,
    nivel: 'verde',
    rotulo: `Vigente (${dias_restantes} dias)`,
  };
}

export function evaluateContractStatus(
  contrato: Pick<ContratoUnidade, 'data_fim' | 'prazo_indeterminado' | 'situacao_contratual'>,
  referenceDateIso?: string
) {
  return calculateContractExpiry(contrato.data_fim, referenceDateIso, {
    prazo_indeterminado: contrato.prazo_indeterminado,
    situacao_contratual: contrato.situacao_contratual,
  });
}

export function isClosedHistoricalContract(
  contrato: Pick<ContratoUnidade, 'situacao_contratual'>
): boolean {
  return (
    contrato.situacao_contratual === 'distratado' ||
    contrato.situacao_contratual === 'substituido'
  );
}

export function getSupersededContractIds(contratos: ContratoUnidade[]): Set<string> {
  const superseded = new Set<string>();
  const byMother = new Map<string, ContratoUnidade[]>();

  contratos.forEach((c) => {
    const rootId = c.contrato_mae_id || c.id;
    const list = byMother.get(rootId) || [];
    list.push(c);
    byMother.set(rootId, list);
  });

  byMother.forEach((group) => {
    if (group.length <= 1) return;
    const sorted = [...group].sort((a, b) => {
      if (b.ordem_renovacao !== a.ordem_renovacao) {
        return b.ordem_renovacao - a.ordem_renovacao;
      }
      return b.data_fim.localeCompare(a.data_fim);
    });
    // Todos exceto a versão mais recente ficam marcados como renovados (histórico)
    sorted.slice(1).forEach((oldContract) => superseded.add(oldContract.id));
  });

  return superseded;
}

export function contractMatchesFilters(
  contrato: ContratoUnidade,
  filters: FilterState,
  sazonalidades: Sazonalidade[]
): boolean {
  if (
    filters.ano === 'todos' &&
    filters.semestre === 'todos' &&
    filters.mes === 'todos' &&
    filters.dia === 'todos' &&
    filters.sazonalidade_id === 'todas'
  ) {
    return true;
  }

  const effectiveEnd = contrato.prazo_indeterminado ? '9999-12-31' : contrato.data_fim;

  if (filters.sazonalidade_id !== 'todas') {
    const saz = sazonalidades.find((s) => s.id === filters.sazonalidade_id);
    if (!saz) return false;
    return contrato.data_inicio <= saz.data_fim && effectiveEnd >= saz.data_inicio;
  }

  const start = deriveTemporalFields(contrato.data_inicio);
  const end = deriveTemporalFields(contrato.prazo_indeterminado ? '2099-12-31' : contrato.data_fim);

  if (filters.ano !== 'todos') {
    if (filters.ano < start.ano || (!contrato.prazo_indeterminado && filters.ano > end.ano)) {
      return false;
    }
  }

  if (filters.semestre !== 'todos') {
    const targetYear =
      filters.ano !== 'todos'
        ? filters.ano
        : contrato.prazo_indeterminado
        ? new Date().getFullYear()
        : end.ano;
    const semStart = filters.semestre === 1 ? `${targetYear}-01-01` : `${targetYear}-07-01`;
    const semEnd = filters.semestre === 1 ? `${targetYear}-06-30` : `${targetYear}-12-31`;
    if (contrato.data_inicio > semEnd || effectiveEnd < semStart) return false;
  }

  if (filters.mes !== 'todos') {
    const targetYear =
      filters.ano !== 'todos'
        ? filters.ano
        : contrato.prazo_indeterminado
        ? new Date().getFullYear()
        : end.ano;
    const mm = String(filters.mes).padStart(2, '0');
    const monthStart = `${targetYear}-${mm}-01`;
    const monthEnd = `${targetYear}-${mm}-31`;
    if (contrato.data_inicio > monthEnd || effectiveEnd < monthStart) return false;
  }

  if (filters.dia !== 'todos') {
    const targetYear =
      filters.ano !== 'todos'
        ? filters.ano
        : contrato.prazo_indeterminado
        ? new Date().getFullYear()
        : end.ano;
    const mm = String(
      filters.mes !== 'todos'
        ? filters.mes
        : contrato.prazo_indeterminado
        ? new Date().getMonth() + 1
        : end.mes
    ).padStart(2, '0');
    const dd = String(filters.dia).padStart(2, '0');
    const dayStr = `${targetYear}-${mm}-${dd}`;
    if (contrato.data_inicio > dayStr || effectiveEnd < dayStr) return false;
  }

  return true;
}

// --- Vigência do Projeto / Contrato de Gestão da Unidade ---

export const PROJETO_VIGENCIA_MODELOS: {
  id: ProjetoVigenciaModelo;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: 'prazo_determinado',
    label: 'Prazo determinado (ex.: 6 meses, 12 meses)',
    shortLabel: 'Prazo determinado',
    description: 'Encerra ou depende de renovação/aditivo ao término do período atual.',
  },
  {
    id: '5_anos_renovavel_anual',
    label: '5 anos, renovável ano a ano',
    shortLabel: '5 anos (renovável anual)',
    description: 'Horizonte máximo de 5 anos com prorrogação/avaliação anual.',
  },
  {
    id: '5_anos_direto_reajuste_anual',
    label: '5 anos direto, com reajuste anual',
    shortLabel: '5 anos (reajuste anual)',
    description: 'Vigência contínua de 5 anos prevendo reajuste econômico-financeiro anual.',
  },
  {
    id: 'outro',
    label: 'Outro / Personalizado',
    shortLabel: 'Personalizado',
    description: 'Regime de vigência customizado conforme edital ou termo de colaboração.',
  },
];

export function getProjetoVigenciaModeloLabel(
  modelo?: ProjetoVigenciaModelo,
  short = true,
  mesesCiclo?: number
): string {
  if (!modelo) return short ? 'Vigência do projeto' : 'Não definido';
  const found = PROJETO_VIGENCIA_MODELOS.find((m) => m.id === modelo);
  if (!found) return 'Personalizado';
  if (modelo === 'prazo_determinado' && typeof mesesCiclo === 'number' && mesesCiclo > 0) {
    return short ? `Prazo ${mesesCiclo} ${mesesCiclo === 1 ? 'mês' : 'meses'}` : `${found.shortLabel} (${mesesCiclo} ${mesesCiclo === 1 ? 'mês' : 'meses'})`;
  }
  return short ? found.shortLabel : found.label;
}

export const PROJETO_FASES: {
  id: ProjetoFase;
  label: string;
  shortLabel: string;
}[] = [
  { id: 'em_operacao', label: 'Em Operação (Contrato Ativo)', shortLabel: 'Em Operação' },
  { id: 'prospect', label: 'Prospect / Em Negociação (Proposta enviada)', shortLabel: 'Prospect' },
  { id: 'implantacao', label: 'Em Implantação (Pré-início)', shortLabel: 'Implantação' },
  { id: 'encerrado', label: 'Encerrado / Arquivado', shortLabel: 'Encerrado' },
];

export const PROJETO_TIPOS: {
  id: ProjetoTipo;
  label: string;
  shortLabel: string;
}[] = [
  { id: 'gestao_unidade', label: 'Gestão de Unidade de Saúde', shortLabel: 'Gestão de Unidade' },
  { id: 'verba_parlamentar', label: 'Projeto de Verba Parlamentar / Emenda', shortLabel: 'Verba Parlamentar' },
  { id: 'contrato_privado', label: 'Projeto Cliente / Parceiro Privado', shortLabel: 'Cliente / Parceiro' },
  { id: 'convenio_especial', label: 'Convênio / Projeto Especial', shortLabel: 'Convênio Especial' },
];

export function getProjetoFaseLabel(fase?: ProjetoFase, short = false): string {
  const resolved = fase || 'em_operacao';
  const found = PROJETO_FASES.find((f) => f.id === resolved);
  if (!found) return 'Em Operação';
  return short ? found.shortLabel : found.label;
}

export function getProjetoTipoLabel(tipo?: ProjetoTipo, short = false): string {
  const resolved = tipo || 'gestao_unidade';
  const found = PROJETO_TIPOS.find((t) => t.id === resolved);
  if (!found) return 'Gestão de Unidade';
  return short ? found.shortLabel : found.label;
}

export function addMonthsIso(dateIso: string, months: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateIso || '').trim());
  if (!match || !Number.isFinite(months) || months <= 0) return '';
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  const target = new Date(Date.UTC(y, m + Math.round(months), 1));
  const lastDayOfMonth = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfMonth);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(clampedDay)}`;
}

export function getTodaySaoPauloIsoDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export interface ProjetoVigenciaEvaluation {
  configured: boolean;
  status: 'vigente' | 'atencao' | 'vencido' | 'encerrado' | 'sem_data';
  level: ContratoStatusNivel | 'neutro';
  label: string;
  hint: string;
  daysRemaining: number | null;
  reajusteDaysRemaining: number | null;
  reajusteAlert: boolean;
  modeloLabel: string;
}

export function evaluateProjetoVigencia(
  unidade: DashboardDatabase['unidade'],
  referenceDateIso?: string
): ProjetoVigenciaEvaluation {
  const modeloLabel = getProjetoVigenciaModeloLabel(
    unidade.vigencia_modelo,
    true,
    unidade.vigencia_meses_ciclo
  );
  const alertWindow = Math.max(
    0,
    Math.min(365, typeof unidade.vigencia_alerta_dias === 'number' ? unidade.vigencia_alerta_dias : 60)
  );
  const todayIso =
    referenceDateIso && /^\d{4}-\d{2}-\d{2}$/.test(referenceDateIso)
      ? referenceDateIso
      : getTodaySaoPauloIsoDate();

  const parseUtcDay = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const todayMs = parseUtcDay(todayIso);

  const hasValidReajuste =
    Boolean(unidade.vigencia_proximo_reajuste) &&
    /^\d{4}-\d{2}-\d{2}$/.test(unidade.vigencia_proximo_reajuste || '');
  const reajusteDaysRemaining = hasValidReajuste
    ? Math.round((parseUtcDay(unidade.vigencia_proximo_reajuste!) - todayMs) / (1000 * 60 * 60 * 24))
    : null;
  const reajusteAlert =
    reajusteDaysRemaining !== null && reajusteDaysRemaining <= 45;

  if (unidade.vigencia_status === 'encerrado') {
    return {
      configured: true,
      status: 'encerrado',
      level: 'vermelho',
      label: 'Projeto Encerrado',
      hint: unidade.vigencia_fim ? `Encerrado (prev. ${formatDateBR(unidade.vigencia_fim)})` : 'Encerrado manualmente',
      daysRemaining: null,
      reajusteDaysRemaining,
      reajusteAlert: false,
      modeloLabel,
    };
  }

  const hasValidEnd =
    Boolean(unidade.vigencia_fim) && /^\d{4}-\d{2}-\d{2}$/.test(unidade.vigencia_fim || '');
  if (!hasValidEnd) {
    return {
      configured: Boolean(unidade.vigencia_modelo || unidade.vigencia_inicio),
      status: 'sem_data',
      level: 'neutro',
      label: 'Vigência não definida',
      hint: unidade.vigencia_inicio
        ? `Início em ${formatDateBR(unidade.vigencia_inicio)}`
        : 'Informe a data final no cadastro da unidade',
      daysRemaining: null,
      reajusteDaysRemaining,
      reajusteAlert,
      modeloLabel,
    };
  }

  const daysRemaining = Math.round(
    (parseUtcDay(unidade.vigencia_fim!) - todayMs) / (1000 * 60 * 60 * 24)
  );
  const fimBr = formatDateBR(unidade.vigencia_fim!);

  if (daysRemaining < 0) {
    return {
      configured: true,
      status: 'vencido',
      level: 'vermelho',
      label: `Vigência vencida (${fimBr})`,
      hint: `Encerrada há ${Math.abs(daysRemaining)} dia${Math.abs(daysRemaining) === 1 ? '' : 's'} — renovar ou encerrar`,
      daysRemaining,
      reajusteDaysRemaining,
      reajusteAlert,
      modeloLabel,
    };
  }

  if (daysRemaining <= alertWindow) {
    return {
      configured: true,
      status: 'atencao',
      level: 'amarelo',
      label: `Projeto até ${fimBr}`,
      hint:
        daysRemaining === 0
          ? 'Termina hoje — avaliar renovação'
          : `Faltam ${daysRemaining} dia${daysRemaining === 1 ? '' : 's'} — avaliar renovação`,
      daysRemaining,
      reajusteDaysRemaining,
      reajusteAlert,
      modeloLabel,
    };
  }

  return {
    configured: true,
    status: 'vigente',
    level: 'verde',
    label:
      unidade.vigencia_status === 'renovado'
        ? `Renovado até ${fimBr}`
        : `Projeto até ${fimBr}`,
    hint: `${daysRemaining} dia${daysRemaining === 1 ? '' : 's'} restantes`,
    daysRemaining,
    reajusteDaysRemaining,
    reajusteAlert,
    modeloLabel,
  };
}
