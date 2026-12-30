import React, { Suspense, lazy, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  GitBranch,
  Info,
  MessageSquare,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { canUserAccessActivityReports } from '../services/rbac';
import {
  ChartType,
  ContratoUnidade,
  DashboardDatabase,
  FilterState,
  Institution,
  PortalUser,
  PublicTopicId,
  Sazonalidade,
  TemporalFields,
  UnitPermissionFlags,
} from '../types/dashboard';
import {
  calculateAchievement,
  calculateAgendaMetrics,
  calculateOuvidoriaMetrics,
  contractMatchesFilters,
  deriveTemporalFields,
  evaluateContractStatus,
  evaluateProjetoVigencia,
  formatCurrencyBR,
  formatDateBR,
  formatDiffBR,
  formatFileSizeBR,
  formatNumberBR,
  getMonthLabel,
  getRecordSeasonality,
  getSupersededContractIds,
  isClosedHistoricalContract,
  matchesFilters,
} from '../utils/temporal';
import {
  buildContractsPdfPayload,
  ContractPdfScope,
  describeActiveFilters,
  generateContractsPdfReport,
  getContractPdfScopeLabel,
  PdfReportKpi,
  PdfReportPayload,
} from '../utils/pdfReport';
import { downloadContractFile } from '../services/contractFiles';
import { DEFAULT_UNIT_ID } from '../services/storage';
import { ChartDataPoint, DynamicChart } from './DynamicChart';

const ActivityReportsView = lazy(() =>
  import('./ActivityReportsView').then((m) => ({ default: m.ActivityReportsView }))
);

const UnitDocumentsView = lazy(() =>
  import('./UnitDocumentsView').then((m) => ({ default: m.UnitDocumentsView }))
);

export interface PublicTopicMeta {
  id: PublicTopicId;
  label: string;
  shortLabel: string;
  subtitle: string;
}

export const PUBLIC_TOPICS: PublicTopicMeta[] = [
  {
    id: 'resumo_executivo',
    label: 'Resumo Executivo',
    shortLabel: 'Resumo',
    subtitle: 'Síntese gerencial calculada em tempo real a partir das variáveis primárias.',
  },
  {
    id: 'visao_mensal',
    label: 'Visão Geral e Mensal',
    shortLabel: 'Visão Mensal',
    subtitle: 'Evolução temporal dos registros por ano, semestre, mês, dia e sazonalidade.',
  },
  {
    id: 'producao_assistencial',
    label: 'Produção Assistencial',
    shortLabel: 'Assistencial',
    subtitle: 'Atendimentos assistenciais realizados comparados às metas pactuadas.',
  },
  {
    id: 'servicos_agenda',
    label: 'Serviços Especializados e Agenda',
    shortLabel: 'Especialidades',
    subtitle: 'Vagas ofertadas, agendamentos, realizações, absenteísmo calculado e diagnóstico eletivo.',
  },
  {
    id: 'producao_medica',
    label: 'Produção Médica',
    shortLabel: 'Prod. Médica',
    subtitle: 'Produtividade por profissional e especialidade com comparativo de meta.',
  },
  {
    id: 'ouvidoria',
    label: 'Ouvidoria e Satisfação',
    shortLabel: 'Ouvidoria',
    subtitle: 'Contagens brutas de avaliações e cálculo dinâmico do índice de satisfação.',
  },
  {
    id: 'educacao_permanente',
    label: 'Educação Permanente',
    shortLabel: 'Educação',
    subtitle: 'Atividades educativas realizadas frente às metas mensais.',
  },
  {
    id: 'alertas_encaminhamentos',
    label: 'Alertas Críticos e Encaminhamentos',
    shortLabel: 'Alertas',
    subtitle: 'Desvios críticos identificados, responsáveis e encaminhamentos de gestão.',
  },
  {
    id: 'contratos',
    label: 'Contratos e Vigências',
    shortLabel: 'Contratos',
    subtitle:
      'Controle de contratos terceirizados, marcadores automáticos de vencimento (20d/10d), anexos e histórico de renovação.',
  },
  {
    id: 'oficios_protocolos',
    label: 'Ofícios e Protocolos',
    shortLabel: 'Ofícios',
    subtitle:
      'Ofícios, propostas, orçamentos e protocolos vinculados da unidade com visualização rápida e arquivos no Google Drive.',
  },
  {
    id: 'relatorio_atividades',
    label: 'Relatório de Atividades',
    shortLabel: 'Rel. Atividades',
    subtitle:
      'Relatório mensal de atividades da Hêmera Gestão integrado ao financeiro, comprovantes e exportação em PDF.',
  },
];

interface PublicDashboardProps {
  db: DashboardDatabase;
  activeTopic: PublicTopicId;
  filters: FilterState;
  onRegisterPdfBuilder: (builder: () => PdfReportPayload) => void;
  canDownload?: boolean;
  onAuditDownload?: (targetEntity: string, targetId: string, summary: string) => void;
  onSaveChartPreference?: (
    topic: Exclude<
      PublicTopicId,
      'alertas_encaminhamentos' | 'contratos' | 'oficios_protocolos' | 'relatorio_atividades'
    >,
    chartType: ChartType
  ) => void;
  portalUser?: PortalUser | null;
  unitPermissions?: UnitPermissionFlags;
  onToast?: (msg: string) => void;
  linkedPartners?: Institution[];
  onOpenPartner?: (partner: Institution) => void;
}

function StatusText({ status }: { status: 'acima_da_meta' | 'atencao' | 'critico' }) {
  if (status === 'acima_da_meta') {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-teal-700">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Acima da meta
      </span>
    );
  }
  if (status === 'atencao') {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-amber-700">
        <Clock className="h-3.5 w-3.5" />
        Atenção
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-medium text-red-700">
      <AlertTriangle className="h-3.5 w-3.5" />
      Crítico
    </span>
  );
}

function SeasonInlineMarker({
  record,
  sazonalidades,
}: {
  record: TemporalFields;
  sazonalidades: Sazonalidade[];
}) {
  const saz = getRecordSeasonality(record, sazonalidades);
  if (!saz) return <span className="text-slate-400">Regular</span>;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
      <span
        className="h-2 w-2 shrink-0 rounded-xs"
        style={{ backgroundColor: saz.cor_destaque }}
      />
      <span>{saz.nome}</span>
    </span>
  );
}

export const PublicDashboard: React.FC<PublicDashboardProps> = ({
  db,
  activeTopic,
  filters,
  onRegisterPdfBuilder,
  canDownload = true,
  onAuditDownload,
  onSaveChartPreference,
  portalUser = null,
  unitPermissions,
  onToast,
  linkedPartners = [],
  onOpenPartner,
}) => {
  const chartSectionRef = useRef<HTMLDivElement | null>(null);
  const topicMeta = PUBLIC_TOPICS.find((t) => t.id === activeTopic) ?? PUBLIC_TOPICS[0];

  const [contractFilterMode, setContractFilterMode] = useState<
    'ativos' | 'verde' | 'amarelo' | 'vermelho' | 'historico' | 'todos'
  >('ativos');
  const [downloadingContractId, setDownloadingContractId] = useState<string | null>(null);
  const [contractFeedback, setContractFeedback] = useState<string | null>(null);
  const [isExportingContractsPdf, setIsExportingContractsPdf] = useState(false);
  const [chartOverrides, setChartOverrides] = useState<
    Partial<
      Record<
        Exclude<
          PublicTopicId,
          'alertas_encaminhamentos' | 'contratos' | 'oficios_protocolos' | 'relatorio_atividades'
        >,
        ChartType
      >
    >
  >({});

  const unitId = db.id || DEFAULT_UNIT_ID;

  const viewModel = useMemo(() => {
    const sazList = db.sazonalidades;
    const indicadores = db.indicadores_meta.filter((r) => matchesFilters(r, filters, sazList));
    const producaoEsp = db.producao_especialidades.filter((r) =>
      matchesFilters(r, filters, sazList)
    );
    const producaoMed = db.producao_medica.filter((r) => matchesFilters(r, filters, sazList));
    const ouvidoria = db.ouvidoria.filter((r) => matchesFilters(r, filters, sazList));
    const alertas = db.alertas_encaminhamentos.filter((r) =>
      matchesFilters(r, filters, sazList)
    );
    const allContratos = db.contratos || [];
    const contratosFiltered = allContratos.filter((c) =>
      contractMatchesFilters(c, filters, sazList)
    );
    const supersededContractIds = getSupersededContractIds(allContratos);

    const filterContextText = describeActiveFilters(filters, sazList).join(' | ');
    const countSeasonalMatches = (list: TemporalFields[]) =>
      list.filter((item) => getRecordSeasonality(item, sazList) !== null).length;

    let kpis: PdfReportKpi[] = [];
    let chartTitle = topicMeta.label;
    let chartSubtitle = '';
    let chartData: ChartDataPoint[] = [];
    let primaryLabel = 'Realizado';
    let targetLabel = 'Meta';
    let chartUnit = '';
    let tableTitle = 'Detalhamento dos Registros';
    let tableHeaders: string[] = [];
    let tableRows: (string | number)[][] = [];
    let autoSummary = '';

    if (activeTopic === 'resumo_executivo') {
      // Consolidar todos os indicadores primários do recorte (Atendimentos, Especialidades, Diagnóstico, Educação)
      const resumoInd = indicadores.filter((i) => i.modulo === 'resumo' || i.modulo === 'educacao');
      const assistRows = producaoEsp.filter((p) => p.tipo !== 'assistencial'); // Especialidades e Diagnóstico (evita duplicar Atendimentos UPA que já está em resumo)

      const unifiedItems = [
        ...resumoInd.map((i) => ({
          data_referencia: i.data_referencia,
          nome: i.nome,
          categoria: i.categoria,
          realizado: i.valor_realizado,
          meta: i.meta,
          unidade: i.unidade,
        })),
        ...assistRows.map((p) => ({
          data_referencia: p.data_referencia,
          nome: p.servico,
          categoria: p.tipo === 'especialidade' ? 'Especialidades' : 'Apoio Diagnóstico',
          realizado: p.realizados,
          meta: p.meta,
          unidade: p.tipo === 'especialidade' ? 'consultas' : 'exames',
        })),
      ];

      // Se não houver em indicadores_meta mas houver assistencial em producao_especialidades, incluir
      if (resumoInd.length === 0) {
        producaoEsp
          .filter((p) => p.tipo === 'assistencial')
          .forEach((p) => {
            unifiedItems.unshift({
              data_referencia: p.data_referencia,
              nome: p.servico,
              categoria: 'Urgência e Emergência',
              realizado: p.realizados,
              meta: p.meta,
              unidade: 'atendimentos',
            });
          });
      }

      // KPIs calculados dinamicamente
      const atendItems = unifiedItems.filter(
        (u) =>
          u.nome.toLowerCase().includes('atendimento') ||
          u.categoria.toLowerCase().includes('urgência')
      );
      const totalAtend = atendItems.reduce((acc, i) => acc + i.realizado, 0);
      const totalMetaAtend = atendItems.reduce((acc, i) => acc + i.meta, 0);
      const calcAtend = calculateAchievement(totalAtend, totalMetaAtend);

      const espRows = producaoEsp.filter((p) => p.tipo === 'especialidade');
      const totalEspReal = espRows.reduce((acc, p) => acc + p.realizados, 0);
      const totalEspMeta = espRows.reduce((acc, p) => acc + p.meta, 0);
      const totalAgendados = espRows.reduce((acc, p) => acc + p.agendados, 0);
      const espAgenda = calculateAgendaMetrics(
        espRows.reduce((acc, p) => acc + p.vagas_ofertadas, 0),
        totalAgendados,
        totalEspReal
      );

      const ouvSums = ouvidoria.reduce(
        (acc, o) => ({
          ms: acc.ms + o.muito_satisfatorio,
          s: acc.s + o.satisfatorio,
          reg: acc.reg + o.regular,
          ruim: acc.ruim + o.ruim,
        }),
        { ms: 0, s: 0, reg: 0, ruim: 0 }
      );
      const ouvCalc = calculateOuvidoriaMetrics(
        ouvSums.ms,
        ouvSums.s,
        ouvSums.reg,
        ouvSums.ruim,
        db.meta_ouvidoria_pct
      );

      const diagRows = producaoEsp.filter((p) => p.tipo === 'diagnostico');
      const diagReal = diagRows.reduce((acc, p) => acc + p.realizados, 0);
      const diagMeta = diagRows.reduce((acc, p) => acc + p.meta, 0);
      const diagCalc = calculateAchievement(diagReal, diagMeta);

      kpis = [
        {
          label: 'Atendimentos Assistenciais',
          value: formatNumberBR(totalAtend),
          detail:
            totalMetaAtend > 0
              ? `${calcAtend.atingimento_pct}% da meta (${formatDiffBR(calcAtend.diferenca)})`
              : `${atendItems.length} registro(s)`,
        },
        {
          label: 'Consultas Especialidades',
          value: formatNumberBR(totalEspReal),
          detail:
            totalEspMeta > 0
              ? `Meta ${formatNumberBR(totalEspMeta)} · Absenteísmo ${formatNumberBR(
                  espAgenda.absenteismo_pct,
                  1
                )}%`
              : 'Sem registros',
        },
        {
          label: 'Diagnóstico Eletivo (USG + RX)',
          value: formatNumberBR(diagReal),
          detail:
            diagMeta > 0
              ? `${diagCalc.atingimento_pct}% da meta (${formatNumberBR(diagMeta)})`
              : 'Sem registros',
        },
        {
          label: 'Satisfação Ouvidoria',
          value: `${formatNumberBR(ouvCalc.satisfacao_pct, 1)}%`,
          detail: `${formatNumberBR(ouvCalc.positivos)}/${formatNumberBR(
            ouvCalc.total_manifestacoes
          )} positivas (Meta ${db.meta_ouvidoria_pct}%)`,
        },
      ];

      // Agrupamento dinâmico para gráfico consolidado
      const grouped = new Map<
        string,
        { realizado: number; meta: number; unidade: string }
      >();
      unifiedItems.forEach((item) => {
        const cur = grouped.get(item.nome) ?? {
          realizado: 0,
          meta: 0,
          unidade: item.unidade,
        };
        cur.realizado += item.realizado;
        cur.meta += item.meta;
        grouped.set(item.nome, cur);
      });

      chartTitle = 'Realizado vs. Meta Pactuada (Painel Consolidado)';
      chartSubtitle = 'Todos os percentuais e desvios calculados dinamicamente no recorte';
      chartData = Array.from(grouped.entries()).map(([name, val]) => {
        const isEvasao = name.toLowerCase().includes('evasão');
        const calc = calculateAchievement(val.realizado, val.meta, isEvasao);
        return {
          name,
          realizado: val.realizado,
          meta: val.meta,
          unidade: val.unidade,
          status: calc.status,
        };
      });

      tableTitle = 'Quadro Resumo de Indicadores (Cálculo Dinâmico)';
      tableHeaders = [
        'Competência',
        'Indicador',
        'Categoria',
        'Realizado',
        'Meta',
        'Diferença',
        'Atingimento',
        'Status',
        'Sazonalidade',
      ];
      tableRows = unifiedItems.map((r) => {
        const temp = deriveTemporalFields(r.data_referencia);
        const isEvasao = r.nome.toLowerCase().includes('evasão');
        const calc = calculateAchievement(r.realizado, r.meta, isEvasao);
        const saz = getRecordSeasonality(r, sazList);
        return [
          `${getMonthLabel(temp.mes, true)}/${temp.ano}`,
          r.nome,
          r.categoria,
          `${formatNumberBR(r.realizado)} ${r.unidade}`,
          `${formatNumberBR(r.meta)} ${r.unidade}`,
          formatDiffBR(calc.diferenca),
          `${calc.atingimento_pct}%`,
          calc.status === 'acima_da_meta'
            ? isEvasao
              ? 'Acima da meta'
              : 'Acima da meta'
            : calc.status === 'atencao'
            ? 'Atenção'
            : 'Crítico',
          saz ? saz.nome : 'Regular',
        ];
      });

      const hasResumoRecords =
        unifiedItems.length > 0 ||
        espRows.length > 0 ||
        diagRows.length > 0 ||
        ouvCalc.total_manifestacoes > 0;
      if (hasResumoRecords) {
        const parts: string[] = [];
        if (atendItems.length > 0) {
          parts.push(
            `registraram-se ${formatNumberBR(totalAtend)} atendimentos frente à meta de ${formatNumberBR(
              totalMetaAtend
            )} (${calcAtend.atingimento_pct}%, diferença de ${formatDiffBR(calcAtend.diferenca)})`
          );
        }
        if (espRows.length > 0) {
          parts.push(
            `em especialidades efetivaram-se ${formatNumberBR(
              totalEspReal
            )} consultas de ${formatNumberBR(
              totalAgendados
            )} agendadas (absenteísmo calculado de ${formatNumberBR(
              espAgenda.absenteismo_pct,
              1
            )}%)`
          );
        }
        if (diagRows.length > 0) {
          parts.push(
            `o diagnóstico eletivo somou ${formatNumberBR(diagReal)} exames (meta ${formatNumberBR(
              diagMeta
            )})`
          );
        }
        if (ouvCalc.total_manifestacoes > 0) {
          parts.push(
            `na Ouvidoria o índice calculado foi de ${formatNumberBR(
              ouvCalc.satisfacao_pct,
              1
            )}% (${formatDiffBR(ouvCalc.diferenca_meta_pp, 'p.p.', 1)} frente à meta de ${
              db.meta_ouvidoria_pct
            }%)`
          );
        }
        if (parts.length > 0) {
          autoSummary = `No recorte selecionado (${filterContextText}), ${parts.join('; ')}.`;
        } else {
          autoSummary = `No recorte selecionado (${filterContextText}), foram consolidados ${formatNumberBR(
            unifiedItems.length
          )} registro(s) de indicadores.`;
        }
      }
    } else if (activeTopic === 'visao_mensal') {
      const mensalOnly = indicadores.filter((i) => i.modulo === 'mensal');
      const sourceMensal =
        mensalOnly.length > 0
          ? mensalOnly
          : indicadores.filter((i) => i.modulo === 'resumo');
      const mensalInd = [...sourceMensal].sort((a, b) =>
        a.data_referencia.localeCompare(b.data_referencia)
      );
      const totalReal = mensalInd.reduce((acc, i) => acc + i.valor_realizado, 0);
      const totalMeta = mensalInd.reduce((acc, i) => acc + i.meta, 0);
      const calcGlobal = calculateAchievement(totalReal, totalMeta);
      const pico = mensalInd.reduce(
        (max, cur) => (cur.valor_realizado > max.valor_realizado ? cur : max),
        mensalInd[0] ?? { valor_realizado: 0, data_referencia: '' }
      );

      kpis = [
        {
          label: 'Registros no Recorte',
          value: formatNumberBR(mensalInd.length),
          detail: `${countSeasonalMatches(mensalInd)} em período sazonal`,
        },
        {
          label: 'Total Realizado',
          value: formatNumberBR(totalReal),
          detail: `Meta acumulada: ${formatNumberBR(totalMeta)}`,
        },
        {
          label: 'Atingimento Global',
          value: `${calcGlobal.atingimento_pct}%`,
          detail: `Diferença: ${formatDiffBR(calcGlobal.diferenca)}`,
        },
        {
          label: 'Maior Registro',
          value: formatNumberBR(pico.valor_realizado),
          detail: pico.data_referencia ? formatDateBR(pico.data_referencia) : 'Sem registro',
        },
      ];

      chartTitle = 'Evolução Temporal dos Indicadores';
      chartSubtitle = 'Série ordenada por data com cálculo dinâmico de atingimento';
      chartData = mensalInd.map((item) => {
        const temp = deriveTemporalFields(item.data_referencia);
        const calc = calculateAchievement(item.valor_realizado, item.meta);
        const saz = getRecordSeasonality(item, sazList);
        return {
          name: `${getMonthLabel(temp.mes, true)}/${String(temp.ano).slice(2)} · ${item.nome}`,
          realizado: item.valor_realizado,
          meta: item.meta,
          unidade: item.unidade,
          status: calc.status,
          sazonalidade: saz?.nome ?? null,
        };
      });

      tableTitle = 'Série Temporal Completa';
      tableHeaders = [
        'Data',
        'Ano / Sem.',
        'Indicador',
        'Realizado',
        'Meta',
        'Diferença',
        'Atingimento',
        'Status',
        'Sazonalidade',
      ];
      tableRows = mensalInd.map((r) => {
        const temp = deriveTemporalFields(r.data_referencia);
        const calc = calculateAchievement(r.valor_realizado, r.meta);
        const saz = getRecordSeasonality(r, sazList);
        return [
          formatDateBR(r.data_referencia),
          `${temp.ano} · ${temp.semestre}ºS`,
          r.nome,
          `${formatNumberBR(r.valor_realizado)} ${r.unidade}`,
          `${formatNumberBR(r.meta)} ${r.unidade}`,
          formatDiffBR(calc.diferenca),
          `${calc.atingimento_pct}%`,
          calc.status === 'acima_da_meta'
            ? 'Acima da meta'
            : calc.status === 'atencao'
            ? 'Atenção'
            : 'Crítico',
          saz ? saz.nome : 'Regular',
        ];
      });

      if (mensalInd.length > 0) {
        autoSummary = `A visão temporal (${filterContextText}) consolida ${mensalInd.length} lançamentos, totalizando ${formatNumberBR(
          totalReal
        )} realizados frente à meta somada de ${formatNumberBR(
          totalMeta
        )} (${calcGlobal.atingimento_pct}%).`;
      }
    } else if (activeTopic === 'producao_assistencial') {
      const assist = producaoEsp.filter((p) => p.tipo === 'assistencial');
      const totalReal = assist.reduce((acc, a) => acc + a.realizados, 0);
      const totalMeta = assist.reduce((acc, a) => acc + a.meta, 0);
      const calc = calculateAchievement(totalReal, totalMeta);

      kpis = [
        {
          label: 'Atendimentos Realizados',
          value: formatNumberBR(totalReal),
          detail: `${assist.length} registro(s) no recorte`,
        },
        {
          label: 'Meta Pactuada',
          value: formatNumberBR(totalMeta),
          detail: `Diferença: ${formatDiffBR(calc.diferenca)}`,
        },
        {
          label: 'Atingimento Calculado',
          value: `${calc.atingimento_pct}%`,
          detail:
            calc.status === 'acima_da_meta'
              ? 'Acima da meta'
              : calc.status === 'atencao'
              ? 'Atenção moderada'
              : 'Desvio crítico',
        },
        {
          label: 'Ocorrências Sazonais',
          value: formatNumberBR(countSeasonalMatches(assist)),
          detail: 'Detectadas automaticamente pela data',
        },
      ];

      chartTitle = 'Produção Assistencial';
      chartSubtitle = 'Realizado vs. Meta com classificação semântica dinâmica';
      chartUnit = 'atend.';
      chartData = assist.map((a) => {
        const temp = deriveTemporalFields(a.data_referencia);
        const c = calculateAchievement(a.realizados, a.meta);
        const saz = getRecordSeasonality(a, sazList);
        return {
          name: `${a.servico} (${getMonthLabel(temp.mes, true)}/${temp.ano})`,
          realizado: a.realizados,
          meta: a.meta,
          unidade: 'atend.',
          status: c.status,
          sazonalidade: saz?.nome ?? null,
        };
      });

      tableTitle = 'Detalhamento da Produção Assistencial';
      tableHeaders = [
        'Data',
        'Serviço',
        'Realizado',
        'Meta',
        'Diferença',
        'Atingimento',
        'Status',
        'Sazonalidade',
      ];
      tableRows = assist.map((a) => {
        const c = calculateAchievement(a.realizados, a.meta);
        const saz = getRecordSeasonality(a, sazList);
        return [
          formatDateBR(a.data_referencia),
          a.servico,
          formatNumberBR(a.realizados),
          formatNumberBR(a.meta),
          formatDiffBR(c.diferenca),
          `${c.atingimento_pct}%`,
          c.status === 'acima_da_meta'
            ? 'Acima da meta'
            : c.status === 'atencao'
            ? 'Atenção'
            : 'Crítico',
          saz ? saz.nome : 'Regular',
        ];
      });

      if (assist.length > 0) {
        autoSummary = `A Produção Assistencial (${filterContextText}) somou ${formatNumberBR(
          totalReal
        )} atendimentos realizados contra a meta de ${formatNumberBR(
          totalMeta
        )}, representando ${calc.atingimento_pct}% de atingimento e diferença de ${formatDiffBR(
          calc.diferenca
        )} atendimentos.`;
      }
    } else if (activeTopic === 'servicos_agenda') {
      const espAndDiag = producaoEsp.filter(
        (p) => p.tipo === 'especialidade' || p.tipo === 'diagnostico'
      );
      const espOnly = espAndDiag.filter((p) => p.tipo === 'especialidade');
      const totalVagas = espOnly.reduce((acc, e) => acc + e.vagas_ofertadas, 0);
      const totalAgend = espOnly.reduce((acc, e) => acc + e.agendados, 0);
      const totalEspReal = espOnly.reduce((acc, e) => acc + e.realizados, 0);
      const agendaCalc = calculateAgendaMetrics(totalVagas, totalAgend, totalEspReal);

      const usgRows = espAndDiag.filter((e) =>
        e.servico.toLowerCase().includes('ultrassonografia')
      );
      const usgReal = usgRows.reduce((acc, e) => acc + e.realizados, 0);
      const usgMeta = usgRows.reduce((acc, e) => acc + e.meta, 0);
      const usgCalc = calculateAchievement(usgReal, usgMeta);

      const rxRows = espAndDiag.filter((e) => e.servico.toLowerCase().includes('raio-x'));
      const rxReal = rxRows.reduce((acc, e) => acc + e.realizados, 0);
      const rxMeta = rxRows.reduce((acc, e) => acc + e.meta, 0);
      const rxCalc = calculateAchievement(rxReal, rxMeta);

      kpis = [
        {
          label: 'Especialidades (Vagas / Agendados)',
          value: `${formatNumberBR(totalVagas)} / ${formatNumberBR(totalAgend)}`,
          detail: `Ocupação: ${formatNumberBR(agendaCalc.ocupacao_pct, 1)}%`,
        },
        {
          label: 'Consultas Realizadas / Faltas',
          value: `${formatNumberBR(totalEspReal)} / ${formatNumberBR(agendaCalc.faltas)}`,
          detail: `Absenteísmo calculado: ${formatNumberBR(agendaCalc.absenteismo_pct, 1)}%`,
        },
        {
          label: 'Ultrassonografia',
          value: `${formatNumberBR(usgReal)} / ${formatNumberBR(usgMeta)}`,
          detail: `${usgCalc.atingimento_pct}% (${formatDiffBR(usgCalc.diferenca)})`,
        },
        {
          label: 'Raio-X Eletivo',
          value: `${formatNumberBR(rxReal)} / ${formatNumberBR(rxMeta)}`,
          detail: `${rxCalc.atingimento_pct}% (${formatDiffBR(rxCalc.diferenca)})`,
        },
      ];

      chartTitle = 'Serviços Especializados e Diagnóstico Eletivo';
      chartSubtitle = 'Realizados comparados à meta pactuada (cálculo automático)';
      chartUnit = 'proc.';
      chartData = espAndDiag.map((e) => {
        const temp = deriveTemporalFields(e.data_referencia);
        const c = calculateAchievement(e.realizados, e.meta);
        return {
          name: `${e.servico} (${getMonthLabel(temp.mes, true)})`,
          realizado: e.realizados,
          meta: e.meta,
          unidade: 'proc.',
          status: c.status,
        };
      });

      tableTitle = 'Matriz de Agenda, Absenteísmo e Diagnóstico';
      tableHeaders = [
        'Competência',
        'Serviço / Especialidade',
        'Vagas',
        'Agendados',
        'Realizados',
        'Faltas (Calc.)',
        'Absenteísmo (Calc.)',
        'Meta',
        'Atingimento',
        'Status',
      ];
      tableRows = espAndDiag.map((e) => {
        const temp = deriveTemporalFields(e.data_referencia);
        const ag = calculateAgendaMetrics(e.vagas_ofertadas, e.agendados, e.realizados);
        const c = calculateAchievement(e.realizados, e.meta);
        return [
          `${getMonthLabel(temp.mes, true)}/${temp.ano}`,
          e.servico,
          e.vagas_ofertadas > 0 ? formatNumberBR(e.vagas_ofertadas) : '—',
          e.agendados > 0 ? formatNumberBR(e.agendados) : '—',
          formatNumberBR(e.realizados),
          e.agendados > 0 ? formatNumberBR(ag.faltas) : '—',
          e.agendados > 0 ? `${formatNumberBR(ag.absenteismo_pct, 1)}%` : '—',
          formatNumberBR(e.meta),
          `${c.atingimento_pct}%`,
          c.status === 'acima_da_meta'
            ? 'Acima da meta'
            : c.status === 'atencao'
            ? 'Atenção'
            : 'Crítico',
        ];
      });

      if (espAndDiag.length > 0) {
        autoSummary = `Nos Serviços Especializados (${filterContextText}), ofertaram-se ${formatNumberBR(
          totalVagas
        )} vagas com ${formatNumberBR(totalAgend)} agendamentos e ${formatNumberBR(
          totalEspReal
        )} consultas realizadas, resultando em ${formatNumberBR(
          agendaCalc.faltas
        )} faltas calculadas (${formatNumberBR(
          agendaCalc.absenteismo_pct,
          1
        )}% de absenteísmo). Em diagnóstico eletivo, realizaram-se ${formatNumberBR(
          usgReal
        )} ultrassonografias (meta ${formatNumberBR(usgMeta)}) e ${formatNumberBR(
          rxReal
        )} raios-X eletivos (meta ${formatNumberBR(rxMeta)}).`;
      }
    } else if (activeTopic === 'producao_medica') {
      const totalProd = producaoMed.reduce((acc, m) => acc + m.quantidade_realizada, 0);
      const totalMeta = producaoMed.reduce((acc, m) => acc + (m.meta_referencia || 0), 0);
      const calc = calculateAchievement(totalProd, totalMeta);
      const profissionaisUnicos = new Set(producaoMed.map((m) => m.nome_profissional)).size;

      kpis = [
        {
          label: 'Atendimentos / Exames Médicos',
          value: formatNumberBR(totalProd),
          detail:
            totalMeta > 0
              ? `${calc.atingimento_pct}% da referência (${formatNumberBR(totalMeta)})`
              : `${producaoMed.length} registros`,
        },
        {
          label: 'Equipes / Profissionais',
          value: formatNumberBR(profissionaisUnicos),
          detail: `${new Set(producaoMed.map((m) => m.especialidade)).size} frentes médicas`,
        },
        {
          label: 'Diferença vs. Referência',
          value: totalMeta > 0 ? formatDiffBR(calc.diferenca) : '—',
          detail: 'Saldo consolidado do recorte',
        },
        {
          label: 'Registros Sazonais',
          value: formatNumberBR(countSeasonalMatches(producaoMed)),
          detail: 'Detectados pela data',
        },
      ];

      chartTitle = 'Produção Médica por Profissional / Frente';
      chartSubtitle = 'Realizado frente à referência informada';
      chartUnit = 'atend.';
      chartData = producaoMed.map((m) => {
        const c =
          m.meta_referencia > 0
            ? calculateAchievement(m.quantidade_realizada, m.meta_referencia)
            : { status: 'acima_da_meta' as const };
        return {
          name: `${m.nome_profissional} (${m.especialidade})`,
          realizado: m.quantidade_realizada,
          meta: m.meta_referencia > 0 ? m.meta_referencia : undefined,
          unidade: 'atend.',
          status: c.status,
        };
      });

      tableTitle = 'Produção Detalhada por Profissional / Frente';
      tableHeaders = [
        'Data',
        'Profissional / Equipe',
        'Especialidade',
        'Realizado',
        'Referência',
        'Atingimento',
        'Sazonalidade',
      ];
      tableRows = producaoMed.map((m) => {
        const c =
          m.meta_referencia > 0
            ? calculateAchievement(m.quantidade_realizada, m.meta_referencia)
            : null;
        const saz = getRecordSeasonality(m, sazList);
        return [
          formatDateBR(m.data_referencia),
          m.nome_profissional,
          m.especialidade,
          formatNumberBR(m.quantidade_realizada),
          m.meta_referencia > 0 ? formatNumberBR(m.meta_referencia) : '—',
          c ? `${c.atingimento_pct}%` : '—',
          saz ? saz.nome : 'Regular',
        ];
      });

      if (producaoMed.length > 0) {
        autoSummary = `A Produção Médica (${filterContextText}) somou ${formatNumberBR(
          totalProd
        )} atendimentos e exames entre ${profissionaisUnicos} frentes/profissionais cadastrados${
          totalMeta > 0 ? ` (${calc.atingimento_pct}% da meta de referência de ${formatNumberBR(totalMeta)})` : ''
        }.`;
      }
    } else if (activeTopic === 'ouvidoria') {
      const sums = ouvidoria.reduce(
        (acc, o) => ({
          ms: acc.ms + o.muito_satisfatorio,
          s: acc.s + o.satisfatorio,
          reg: acc.reg + o.regular,
          ruim: acc.ruim + o.ruim,
        }),
        { ms: 0, s: 0, reg: 0, ruim: 0 }
      );
      const calc = calculateOuvidoriaMetrics(
        sums.ms,
        sums.s,
        sums.reg,
        sums.ruim,
        db.meta_ouvidoria_pct
      );

      kpis = [
        {
          label: 'Total de Manifestações',
          value: formatNumberBR(calc.total_manifestacoes),
          detail: `Soma automática das 4 faixas`,
        },
        {
          label: 'Satisfação Calculada',
          value: `${formatNumberBR(calc.satisfacao_pct, 1)}%`,
          detail: `Meta: ${db.meta_ouvidoria_pct}% (${formatDiffBR(
            calc.diferenca_meta_pp,
            'p.p.',
            1
          )})`,
        },
        {
          label: 'Avaliações Positivas',
          value: formatNumberBR(calc.positivos),
          detail: `${formatNumberBR(sums.ms)} Muito Sat. · ${formatNumberBR(sums.s)} Sat.`,
        },
        {
          label: 'Regular / Ruim',
          value: `${formatNumberBR(sums.reg)} / ${formatNumberBR(sums.ruim)}`,
          detail:
            calc.total_manifestacoes > 0
              ? `${formatNumberBR(
                  ((sums.reg + sums.ruim) / calc.total_manifestacoes) * 100,
                  1
                )}% do total`
              : 'Sem registros',
        },
      ];

      chartTitle = 'Distribuição das Manifestações da Ouvidoria';
      chartSubtitle = 'Proporção calculada a partir das contagens brutas registradas';
      primaryLabel = 'Manifestações';
      chartUnit = 'reg.';
      chartData =
        calc.total_manifestacoes > 0
          ? [
              { name: 'Muito Satisfatório', realizado: sums.ms, color: '#0D9488', unidade: 'reg.' },
              { name: 'Satisfatório', realizado: sums.s, color: '#0284C7', unidade: 'reg.' },
              { name: 'Regular', realizado: sums.reg, color: '#D97706', unidade: 'reg.' },
              { name: 'Ruim', realizado: sums.ruim, color: '#DC2626', unidade: 'reg.' },
            ]
          : [];

      tableTitle = 'Histórico da Ouvidoria (Totais e % Calculados)';
      tableHeaders = [
        'Competência',
        'Total (Calc.)',
        'Muito Sat.',
        'Satisfatório',
        'Regular',
        'Ruim',
        '% Satisfação',
        'Status',
      ];
      tableRows = ouvidoria.map((o) => {
        const temp = deriveTemporalFields(o.data_referencia);
        const oc = calculateOuvidoriaMetrics(
          o.muito_satisfatorio,
          o.satisfatorio,
          o.regular,
          o.ruim,
          db.meta_ouvidoria_pct
        );
        return [
          `${getMonthLabel(temp.mes, true)}/${temp.ano}`,
          formatNumberBR(oc.total_manifestacoes),
          formatNumberBR(o.muito_satisfatorio),
          formatNumberBR(o.satisfatorio),
          formatNumberBR(o.regular),
          formatNumberBR(o.ruim),
          `${formatNumberBR(oc.satisfacao_pct, 1)}%`,
          oc.status === 'acima_da_meta'
            ? 'Acima da meta'
            : oc.status === 'atencao'
            ? 'Atenção'
            : 'Crítico',
        ];
      });

      if (ouvidoria.length > 0 && calc.total_manifestacoes > 0) {
        autoSummary = `A Ouvidoria (${filterContextText}) apurou ${formatNumberBR(
          calc.total_manifestacoes
        )} manifestações (${sums.ms} Muito Satisfatório, ${sums.s} Satisfatório, ${sums.reg} Regular e ${sums.ruim} Ruim), totalizando ${formatNumberBR(
          calc.satisfacao_pct,
          1
        )}% de satisfação positiva frente à meta de ${db.meta_ouvidoria_pct}% (${formatDiffBR(
          calc.diferenca_meta_pp,
          'p.p.',
          1
        )}).`;
      }
    } else if (activeTopic === 'educacao_permanente') {
      const edu = indicadores.filter((i) => i.modulo === 'educacao');
      const totalReal = edu.reduce((acc, i) => acc + i.valor_realizado, 0);
      const totalMeta = edu.reduce((acc, i) => acc + i.meta, 0);
      const calc = calculateAchievement(totalReal, totalMeta);
      const concluidas = edu.filter(
        (i) => calculateAchievement(i.valor_realizado, i.meta).status === 'acima_da_meta'
      ).length;

      kpis = [
        {
          label: 'Atividades Realizadas',
          value: formatNumberBR(totalReal),
          detail: `Meta total: ${formatNumberBR(totalMeta)} (${formatDiffBR(calc.diferenca)})`,
        },
        {
          label: 'Atingimento Calculado',
          value: `${calc.atingimento_pct}%`,
          detail:
            calc.status === 'acima_da_meta'
              ? 'Acima da meta'
              : calc.status === 'atencao'
              ? 'Atenção'
              : 'Crítico',
        },
        {
          label: 'Programas na Meta',
          value: `${concluidas} / ${edu.length}`,
          detail: 'Registros com 100% ou mais',
        },
        {
          label: 'Vínculos Sazonais',
          value: formatNumberBR(countSeasonalMatches(edu)),
          detail: 'Detectados automaticamente',
        },
      ];

      chartTitle = 'Educação Permanente: Realizado vs. Meta';
      chartSubtitle = 'Ações educativas contabilizadas no recorte';
      chartData = edu.map((e) => {
        const temp = deriveTemporalFields(e.data_referencia);
        const c = calculateAchievement(e.valor_realizado, e.meta);
        return {
          name: `${e.nome} (${getMonthLabel(temp.mes, true)}/${temp.ano})`,
          realizado: e.valor_realizado,
          meta: e.meta,
          unidade: e.unidade,
          status: c.status,
        };
      });

      tableTitle = 'Registro de Ações de Educação Permanente';
      tableHeaders = [
        'Data',
        'Ação / Treinamento',
        'Realizado',
        'Meta',
        'Diferença',
        'Atingimento',
        'Status',
        'Detalhamento',
      ];
      tableRows = edu.map((e) => {
        const c = calculateAchievement(e.valor_realizado, e.meta);
        return [
          formatDateBR(e.data_referencia),
          e.nome,
          `${formatNumberBR(e.valor_realizado)} ${e.unidade}`,
          `${formatNumberBR(e.meta)} ${e.unidade}`,
          formatDiffBR(c.diferenca),
          `${c.atingimento_pct}%`,
          c.status === 'acima_da_meta'
            ? 'Acima da meta'
            : c.status === 'atencao'
            ? 'Atenção'
            : 'Crítico',
          e.observacao || e.categoria,
        ];
      });

      if (edu.length > 0) {
        autoSummary = `A Educação Permanente (${filterContextText}) executou ${formatNumberBR(
          totalReal
        )} atividade(s) frente à meta de ${formatNumberBR(
          totalMeta
        )}, resultando em ${calc.atingimento_pct}% de cumprimento (diferença de ${formatDiffBR(
          calc.diferenca
        )}).`;
      }
    } else if (activeTopic === 'alertas_encaminhamentos') {
      const criticos = alertas.filter((a) => a.prioridade === 'critica').length;
      const altas = alertas.filter((a) => a.prioridade === 'alta').length;
      const emAndamento = alertas.filter(
        (a) => a.status_deliberacao === 'em_andamento' || a.status_deliberacao === 'pendente'
      ).length;
      const resolvidos = alertas.filter(
        (a) => a.status_deliberacao === 'resolvido' || a.status_deliberacao === 'deliberado'
      ).length;

      kpis = [
        {
          label: 'Total de Alertas',
          value: formatNumberBR(alertas.length),
          detail: `${criticos} críticos · ${altas} alta prioridade`,
        },
        {
          label: 'Em Execução / Pendentes',
          value: formatNumberBR(emAndamento),
          detail: 'Planos de ação ativos',
        },
        {
          label: 'Deliberados / Resolvidos',
          value: formatNumberBR(resolvidos),
          detail: 'Encaminhamentos concluídos',
        },
        {
          label: 'Vínculos Sazonais',
          value: formatNumberBR(countSeasonalMatches(alertas)),
          detail: 'Detectados pela data',
        },
      ];

      tableTitle = 'Matriz de Alertas Críticos e Encaminhamentos';
      tableHeaders = [
        'Data',
        'Prioridade',
        'Título',
        'Responsável',
        'Status Deliberação',
        'Sazonalidade',
      ];
      tableRows = alertas.map((a) => {
        const saz = getRecordSeasonality(a, sazList);
        return [
          formatDateBR(a.data_referencia),
          a.prioridade.toUpperCase(),
          a.titulo,
          a.responsavel,
          a.status_deliberacao.replace('_', ' '),
          saz ? saz.nome : 'Regular',
        ];
      });

      if (alertas.length > 0) {
        autoSummary = `No módulo de Alertas Críticos e Encaminhamentos (${filterContextText}), constam ${alertas.length} registros, sendo ${criticos} de prioridade crítica e ${altas} de prioridade alta.`;
      }
    } else {
      const pdfScope: ContractPdfScope =
        contractFilterMode === 'historico' ? 'inativos' : contractFilterMode;
      const pdfBuilt = buildContractsPdfPayload({
        unidadeNome: db.unidade.nome,
        gestoraNome: db.unidade.gestora,
        municipio: db.unidade.municipio,
        contratos: contratosFiltered,
        filters,
        sazonalidades: sazList,
        scopeMode: pdfScope,
      });
      kpis = pdfBuilt.kpis;
      tableTitle = pdfBuilt.tableTitle;
      tableHeaders = pdfBuilt.tableHeaders;
      tableRows = pdfBuilt.tableRows;
      autoSummary = contratosFiltered.length > 0 ? pdfBuilt.autoSummary : '';
    }

    return {
      kpis,
      chartTitle,
      chartSubtitle,
      chartData,
      primaryLabel,
      targetLabel,
      chartUnit,
      tableTitle,
      tableHeaders,
      tableRows,
      autoSummary,
      ouvidoria,
      alertas,
      producaoEsp,
      contratosFiltered,
      supersededContractIds,
    };
  }, [db, activeTopic, filters, topicMeta.label, contractFilterMode]);

  const activeContractPdfScope: ContractPdfScope =
    contractFilterMode === 'historico' ? 'inativos' : contractFilterMode;
  const activeContractPdfScopeLabel = getContractPdfScopeLabel(activeContractPdfScope);

  const managementAnalysisText =
    activeTopic === 'contratos'
      ? 'Monitoramento automático de vencimento contratual: marcador verde acima de 20 dias, marcador amarelo entre 11 e 20 dias antes do término e marcador vermelho com 10 dias ou menos (ou vencido). Contratos renovados mantêm vínculo permanente ao contrato mãe original.'
      : activeTopic === 'relatorio_atividades' || activeTopic === 'oficios_protocolos'
      ? ''
      : db.analises_gestao[activeTopic] || '';

  React.useEffect(() => {
    const topicTitleForPdf =
      activeTopic === 'contratos'
        ? `Contratos e Vigências — ${activeContractPdfScopeLabel}`
        : topicMeta.label;
    onRegisterPdfBuilder(() => ({
      topicId: activeTopic,
      topicTitle: topicTitleForPdf,
      unidadeNome: db.unidade.nome,
      gestoraNome: db.unidade.gestora,
      municipio: db.unidade.municipio,
      filters,
      sazonalidades: db.sazonalidades,
      kpis: viewModel.kpis,
      autoSummary: viewModel.autoSummary,
      managementAnalysis: managementAnalysisText,
      tableHeaders: viewModel.tableHeaders,
      tableRows: viewModel.tableRows,
      tableTitle: viewModel.tableTitle,
      chartContainerEl: chartSectionRef.current,
      fileNameSuffix: activeTopic === 'contratos' ? activeContractPdfScope : undefined,
    }));
  }, [
    onRegisterPdfBuilder,
    activeTopic,
    activeContractPdfScope,
    activeContractPdfScopeLabel,
    topicMeta.label,
    db,
    filters,
    viewModel,
    managementAnalysisText,
  ]);

  const chartTopicKey =
    activeTopic !== 'alertas_encaminhamentos' &&
    activeTopic !== 'contratos' &&
    activeTopic !== 'oficios_protocolos' &&
    activeTopic !== 'relatorio_atividades'
      ? activeTopic
      : null;

  const defaultChartType: ChartType = chartTopicKey
    ? db.chart_preferences[chartTopicKey]
    : 'table';

  const activeChartType: ChartType = chartTopicKey
    ? chartOverrides[chartTopicKey] ?? defaultChartType
    : 'table';

  const contractCounts = useMemo(() => {
    const isHist = (c: ContratoUnidade) =>
      viewModel.supersededContractIds.has(c.id) || isClosedHistoricalContract(c);
    const activeList = viewModel.contratosFiltered.filter((c) => !isHist(c));
    const ativos = activeList.length;
    const inativos = viewModel.contratosFiltered.length - ativos;
    const activeValorTotal = activeList.reduce(
      (sum, c) => sum + (Number.isFinite(c.valor) && c.valor > 0 ? c.valor : 0),
      0
    );
    const demandaCount = activeList.filter((c) => !c.valor || c.valor <= 0).length;
    return {
      ativos,
      inativos,
      todos: viewModel.contratosFiltered.length,
      activeValorTotal,
      demandaCount,
    };
  }, [viewModel.contratosFiltered, viewModel.supersededContractIds]);

  const displayedContratos = useMemo(() => {
    const isHist = (c: ContratoUnidade) =>
      viewModel.supersededContractIds.has(c.id) || isClosedHistoricalContract(c);

    const sorted = [...viewModel.contratosFiltered].sort((a, b) => {
      const aHist = isHist(a);
      const bHist = isHist(b);
      if (aHist !== bHist) return aHist ? 1 : -1;
      if (Boolean(a.prazo_indeterminado) !== Boolean(b.prazo_indeterminado)) {
        return a.prazo_indeterminado ? 1 : -1;
      }
      return a.data_fim.localeCompare(b.data_fim);
    });

    return sorted.filter((c) => {
      const hist = isHist(c);
      if (contractFilterMode === 'todos') return true;
      if (contractFilterMode === 'historico') return hist;
      if (hist) return false;
      if (contractFilterMode === 'ativos') return true;
      return evaluateContractStatus(c).nivel === contractFilterMode;
    });
  }, [viewModel.contratosFiltered, viewModel.supersededContractIds, contractFilterMode]);

  const handleDownloadContrato = async (contrato: ContratoUnidade) => {
    if (!canDownload) {
      setContractFeedback('Seu perfil não possui permissão de download nesta unidade.');
      return;
    }
    setContractFeedback(null);
    setDownloadingContractId(contrato.id);
    try {
      await downloadContractFile(unitId, contrato);
      onAuditDownload?.(
        'contrato_anexo',
        contrato.id,
        `Download do arquivo "${contrato.arquivo_nome || 'anexo'}" do contrato ${contrato.nome_fantasia}.`
      );
    } catch (err) {
      setContractFeedback(
        err instanceof Error ? err.message : 'Não foi possível baixar o arquivo do contrato.'
      );
    } finally {
      setDownloadingContractId(null);
    }
  };

  const handleExportContractsPdf = async () => {
    if (!canDownload) {
      setContractFeedback('Seu perfil não possui permissão de download nesta unidade.');
      return;
    }
    setIsExportingContractsPdf(true);
    setContractFeedback(null);
    try {
      await generateContractsPdfReport({
        unidadeNome: db.unidade.nome,
        gestoraNome: db.unidade.gestora,
        municipio: db.unidade.municipio,
        contratos: viewModel.contratosFiltered,
        filters,
        sazonalidades: db.sazonalidades,
        scopeMode: activeContractPdfScope,
      });
      onAuditDownload?.(
        'relatorio_contratos_pdf',
        unitId,
        `Exportação do Relatório PDF de Contratos (${activeContractPdfScopeLabel}) da unidade ${db.unidade.nome}.`
      );
    } catch {
      setContractFeedback('Não foi possível gerar o relatório PDF de contratos.');
    } finally {
      setIsExportingContractsPdf(false);
    }
  };

  if (activeTopic === 'relatorio_atividades') {
    const canAccessReports = canUserAccessActivityReports(portalUser, db.id);
    if (!canAccessReports) {
      return (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="font-display text-base font-bold text-slate-900">
            Acesso restrito ao Relatório de Atividades
          </p>
          <p className="mt-1.5 text-sm text-slate-600">
            Este módulo só pode ser acessado por usuários com permissão para visualizar, criar e editar nesta unidade.
          </p>
        </div>
      );
    }
    const resolvedUnitPerms: UnitPermissionFlags = unitPermissions ?? {
      can_view: true,
      can_create_edit_goals: true,
      can_manage_contracts: false,
      can_download: canDownload,
      can_upload: false,
      can_delete: false,
    };
    return (
      <Suspense
        fallback={
          <div className="flex min-h-[260px] items-center justify-center rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-600">
            Carregando Relatório de Atividades...
          </div>
        }
      >
        <ActivityReportsView
          db={db}
          portalUser={portalUser}
          unitPermissions={resolvedUnitPerms}
          onToast={onToast}
        />
      </Suspense>
    );
  }

  if (activeTopic === 'oficios_protocolos') {
    const resolvedUnitPerms: UnitPermissionFlags = unitPermissions ?? {
      can_view: true,
      can_create_edit_goals: false,
      can_manage_contracts: false,
      can_download: canDownload,
      can_upload: false,
      can_delete: false,
    };
    return (
      <Suspense
        fallback={
          <div className="flex min-h-[260px] items-center justify-center rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-600">
            Carregando Ofícios e Protocolos...
          </div>
        }
      >
        <UnitDocumentsView
          db={db}
          portalUser={portalUser ?? null}
          unitPermissions={resolvedUnitPerms}
          onToast={onToast}
        />
      </Suspense>
    );
  }

  return (
    <div className="space-y-6">
      {/* Module Heading */}
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 sm:text-2xl [text-wrap:balance]">
            {topicMeta.label}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{topicMeta.subtitle}</p>
        </div>
        <div className="text-xs text-slate-500 whitespace-nowrap">
          <span>{db.unidade.nome}</span>
          <span className="mx-1.5" aria-hidden="true">
            ·
          </span>
          <span>{db.unidade.gestora}</span>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {viewModel.kpis.map((kpi, idx) => (
          <div
            key={`${kpi.label}-${idx}`}
            className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
          >
            <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {kpi.value}
            </p>
            {kpi.detail && (
              <p className="mt-1.5 text-xs text-slate-600 tabular-nums">{kpi.detail}</p>
            )}
          </div>
        ))}
      </div>

      {/* Primary Visualization */}
      {chartTopicKey && (
        <div ref={chartSectionRef} className="space-y-6">
          <DynamicChart
            title={viewModel.chartTitle}
            subtitle={viewModel.chartSubtitle}
            chartType={activeChartType}
            onChartTypeChange={(next) =>
              setChartOverrides((prev) => ({ ...prev, [chartTopicKey]: next }))
            }
            isModifiedFromDefault={activeChartType !== defaultChartType}
            onSaveDefaultChartType={
              onSaveChartPreference
                ? () => {
                    onSaveChartPreference(chartTopicKey, activeChartType);
                    setChartOverrides((prev) => {
                      const next = { ...prev };
                      delete next[chartTopicKey];
                      return next;
                    });
                  }
                : undefined
            }
            data={viewModel.chartData}
            primaryLabel={viewModel.primaryLabel}
            targetLabel={viewModel.targetLabel}
            unit={viewModel.chartUnit}
          />
        </div>
      )}

      {/* Auto Summary & Registered Management Reading */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          viewModel.autoSummary ? 'lg:grid-cols-2' : ''
        }`}
      >
        {viewModel.autoSummary && (
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-teal-800">
              <TrendingUp className="h-4 w-4" />
              <span>Síntese Automática do Recorte Filtrado</span>
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-700">
              {viewModel.autoSummary}
            </p>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#00609e]">
            <Info className="h-4 w-4" />
            <span>Leitura de Gestão ({topicMeta.shortLabel})</span>
          </div>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-700">
            {managementAnalysisText || 'Nenhuma nota gerencial registrada para este tópico.'}
          </p>
        </div>
      </div>

      {/* Ouvidoria Qualitative Insights */}
      {activeTopic === 'ouvidoria' && viewModel.ouvidoria.length > 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-teal-800">
              <CheckCircle2 className="h-4 w-4" />
              <span>Pontos Mais Elogiados pelos Usuários</span>
            </div>
            <ul className="mt-3 space-y-2 text-sm text-slate-700">
              {Array.from(
                new Set(viewModel.ouvidoria.flatMap((o) => o.pontos_elogiados))
              ).map((item, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2.5 border-b border-slate-100 pb-2 last:border-b-0 last:pb-0"
                >
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-600" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-800">
              <MessageSquare className="h-4 w-4" />
              <span>Críticas Recorrentes e Pontos de Melhoria</span>
            </div>
            <ul className="mt-3 space-y-2 text-sm text-slate-700">
              {Array.from(
                new Set(viewModel.ouvidoria.flatMap((o) => o.criticas_recorrentes))
              ).map((item, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2.5 border-b border-slate-100 pb-2 last:border-b-0 last:pb-0"
                >
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Alerts Detail Cards */}
      {activeTopic === 'alertas_encaminhamentos' && (
        <div className="space-y-3">
          {viewModel.alertas.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Nenhum alerta ou encaminhamento encontrado para os filtros aplicados.
            </div>
          ) : (
            viewModel.alertas.map((alerta) => {
              const prioColor =
                alerta.prioridade === 'critica'
                  ? 'text-red-700'
                  : alerta.prioridade === 'alta'
                  ? 'text-amber-700'
                  : alerta.prioridade === 'moderada'
                  ? 'text-sky-700'
                  : 'text-slate-600';
              const prioLabel =
                alerta.prioridade === 'critica'
                  ? 'Prioridade Crítica'
                  : alerta.prioridade === 'alta'
                  ? 'Alta Prioridade'
                  : alerta.prioridade === 'moderada'
                  ? 'Prioridade Moderada'
                  : 'Informativo';
              const statusLabel =
                alerta.status_deliberacao === 'resolvido'
                  ? 'Resolvido'
                  : alerta.status_deliberacao === 'deliberado'
                  ? 'Deliberado'
                  : alerta.status_deliberacao === 'em_andamento'
                  ? 'Em andamento'
                  : 'Pendente';

              return (
                <div
                  key={alerta.id}
                  className="rounded-xl border border-slate-200 bg-white p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`font-semibold ${prioColor}`}>{prioLabel}</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-mono text-slate-500">
                        {formatDateBR(alerta.data_referencia)}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <SeasonInlineMarker record={alerta} sazonalidades={db.sazonalidades} />
                    </div>
                    <span className="font-medium text-slate-700">
                      Status: {statusLabel}
                    </span>
                  </div>
                  <h3 className="mt-2 font-display text-base font-semibold text-slate-900">
                    {alerta.titulo}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                    {alerta.descricao}
                  </p>
                  <p className="mt-2.5 text-xs text-slate-500">
                    Responsável:{' '}
                    <span className="font-medium text-slate-700">{alerta.responsavel}</span>
                  </p>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Contracts Management View */}
      {activeTopic === 'contratos' && (
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900">
                Relação de Contratos, Vigências e Anexos
              </h3>
              <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
                  Verde: &gt; 20 dias
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                  Amarelo: 11 a 20 dias
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-red-600" />
                  Vermelho: ≤ 10 dias ou vencido
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
                <span className="font-semibold text-slate-900">
                  Valor total dos contratos ativos:{' '}
                  <span className="font-mono text-[#0F4C5C]">
                    {formatCurrencyBR(contractCounts.activeValorTotal)}
                  </span>
                </span>
                {contractCounts.demandaCount > 0 && (
                  <span className="text-slate-500">
                    ({contractCounts.demandaCount} por demanda)
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
                {(
                  [
                    { id: 'ativos', label: `Ativos (${contractCounts.ativos})` },
                    { id: 'verde', label: 'Verde' },
                    { id: 'amarelo', label: 'Amarelo (20d)' },
                    { id: 'vermelho', label: 'Vermelho (10d)' },
                    { id: 'historico', label: `Inativos / Encerrados (${contractCounts.inativos})` },
                    { id: 'todos', label: `Todos (${contractCounts.todos})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setContractFilterMode(item.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      contractFilterMode === item.id
                        ? 'bg-[#0F4C5C] text-white'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {canDownload && (
                <button
                  type="button"
                  disabled={isExportingContractsPdf || displayedContratos.length === 0}
                  onClick={() => void handleExportContractsPdf()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-3 text-xs font-semibold text-white hover:bg-[#0B3A47] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {isExportingContractsPdf
                    ? 'Gerando PDF...'
                    : `PDF (${
                        contractFilterMode === 'ativos'
                          ? 'Ativos'
                          : contractFilterMode === 'historico'
                          ? 'Inativos'
                          : contractFilterMode === 'todos'
                          ? 'Todos'
                          : contractFilterMode === 'verde'
                          ? 'Verde'
                          : contractFilterMode === 'amarelo'
                          ? 'Amarelo'
                          : 'Vermelho'
                      })`}
                </button>
              )}
            </div>
          </div>

          {(() => {
            const vig = evaluateProjetoVigencia(db.unidade);
            if (!vig.configured) return null;
            const projectEnd =
              db.unidade.vigencia_fim && /^\d{4}-\d{2}-\d{2}$/.test(db.unidade.vigencia_fim)
                ? db.unidade.vigencia_fim
                : null;
            const exceedingCount = projectEnd
              ? (db.contratos || []).filter(
                  (c) =>
                    !c.prazo_indeterminado &&
                    !viewModel.supersededContractIds.has(c.id) &&
                    !isClosedHistoricalContract(c) &&
                    c.data_fim > projectEnd
                ).length
              : 0;
            const bannerClass =
              vig.level === 'vermelho'
                ? 'border-red-100 bg-red-50/70 text-red-900'
                : vig.level === 'amarelo'
                ? 'border-amber-100 bg-amber-50/70 text-amber-900'
                : 'border-emerald-100 bg-emerald-50/60 text-emerald-950';
            const dotClass =
              vig.level === 'vermelho'
                ? 'bg-red-500'
                : vig.level === 'amarelo'
                ? 'bg-amber-500'
                : vig.level === 'verde'
                ? 'bg-emerald-500'
                : 'bg-slate-400';

            return (
              <div className={`flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5 text-xs ${bannerClass}`}>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                    Vigência do Projeto: {vig.label}
                  </span>
                  <span className="opacity-80">
                    {vig.modeloLabel} · {vig.hint}
                  </span>
                  {db.unidade.vigencia_proximo_reajuste && (
                    <span className="opacity-90">
                      · Próx. reajuste/renovação: <strong>{formatDateBR(db.unidade.vigencia_proximo_reajuste)}</strong>
                    </span>
                  )}
                </div>
                {exceedingCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-100/80 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    {exceedingCount} contrato(s) ativo(s) ultrapassam a vigência do projeto
                  </span>
                )}
              </div>
            );
          })()}

          {linkedPartners.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/60 px-5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                  <Briefcase className="h-3.5 w-3.5 text-[#0F4C5C]" />
                  Clientes e Parceiros vinculados:
                </span>
                {linkedPartners.map((partner) =>
                  onOpenPartner ? (
                    <button
                      key={partner.id}
                      type="button"
                      onClick={() => onOpenPartner(partner)}
                      className="rounded border border-[#0F4C5C]/25 bg-white px-2 py-0.5 font-medium text-[#0F4C5C] hover:bg-[#0F4C5C]/5 cursor-pointer"
                    >
                      {partner.nome_fantasia}
                    </button>
                  ) : (
                    <span
                      key={partner.id}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700"
                    >
                      {partner.nome_fantasia}
                    </span>
                  )
                )}
              </div>
            </div>
          )}

          {contractFeedback && (
            <div className="border-b border-red-100 bg-red-50 px-5 py-2.5 text-xs font-medium text-red-700">
              {contractFeedback}
            </div>
          )}

          {displayedContratos.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-500">
              Nenhum contrato encontrado para o filtro selecionado nesta unidade.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="px-4 py-3">Marcador / Vigência</th>
                    <th className="px-4 py-3">Contrato / Nome Fantasia</th>
                    <th className="px-4 py-3 whitespace-nowrap">CNPJ</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Valor</th>
                    <th className="px-4 py-3 whitespace-nowrap">Período de Vigência</th>
                    <th className="px-4 py-3">Vínculo Contrato Mãe</th>
                    <th className="px-4 py-3 text-right">Documento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {displayedContratos.map((c) => {
                    const isSuperseded = viewModel.supersededContractIds.has(c.id);
                    const isClosed = isClosedHistoricalContract(c);
                    const isHistorical = isSuperseded || isClosed;
                    const exp = evaluateContractStatus(c);
                    const dotClass = isHistorical
                      ? 'bg-slate-400'
                      : exp.nivel === 'verde'
                      ? 'bg-emerald-600'
                      : exp.nivel === 'amarelo'
                      ? 'bg-amber-500'
                      : 'bg-red-600';
                    const textClass = isHistorical
                      ? 'text-slate-500'
                      : exp.nivel === 'verde'
                      ? 'text-emerald-800'
                      : exp.nivel === 'amarelo'
                      ? 'text-amber-800'
                      : 'text-red-700';

                    return (
                      <tr
                        key={c.id}
                        className={isHistorical ? 'bg-slate-50/50 text-slate-500' : 'hover:bg-slate-50/80'}
                      >
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-2 text-xs font-semibold ${textClass}`}>
                            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} />
                            <span>{isSuperseded ? 'Histórico (Renovado)' : exp.rotulo}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {(c.numero_contrato || c.categoria) && (
                            <p className="text-[11px] font-mono font-medium text-[#0F4C5C]">
                              {[c.numero_contrato, c.categoria].filter(Boolean).join(' · ')}
                            </p>
                          )}
                          <p className="font-semibold text-slate-900">{c.nome_fantasia}</p>
                          {c.partner_nome && (
                            <p className="mt-0.5 text-[11px] font-medium text-[#0F4C5C]">
                              Parceiro vinculado: {c.partner_nome}
                            </p>
                          )}
                          {c.objeto && (
                            <p className="mt-0.5 text-xs text-slate-500">{c.objeto}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs whitespace-nowrap text-slate-700">
                          {c.cnpj}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {c.valor > 0 ? formatCurrencyBR(c.valor) : 'Por demanda'}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs whitespace-nowrap text-slate-700">
                          <div>
                            {c.prazo_indeterminado
                              ? `Desde ${formatDateBR(c.data_inicio)} · Indet.`
                              : `${formatDateBR(c.data_inicio)} a ${formatDateBR(c.data_fim)}`}
                          </div>
                          {!isHistorical &&
                            !c.prazo_indeterminado &&
                            db.unidade.vigencia_fim &&
                            /^\d{4}-\d{2}-\d{2}$/.test(db.unidade.vigencia_fim) &&
                            c.data_fim > db.unidade.vigencia_fim && (
                              <p className="mt-0.5 font-sans text-[10px] font-semibold text-amber-800">
                                Além da vigência do projeto ({formatDateBR(db.unidade.vigencia_fim)})
                              </p>
                            )}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {c.contrato_mae_id ? (
                            <div className="flex items-start gap-1.5 text-slate-700">
                              <GitBranch className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F4C5C]" />
                              <div>
                                <p className="font-semibold text-[#0F4C5C]">
                                  Renovação #{c.ordem_renovacao}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  Mãe: {c.contrato_mae_rotulo || c.contrato_mae_id}
                                </p>
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-600 font-medium">
                              Contrato Mãe (1º Original)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {c.arquivo_nome ? (
                            canDownload ? (
                              <button
                                type="button"
                                disabled={downloadingContractId === c.id}
                                onClick={() => void handleDownloadContrato(c)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#0F4C5C] hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                                title={`${c.arquivo_nome} (${formatFileSizeBR(c.arquivo_tamanho)})`}
                              >
                                <Download className="h-3.5 w-3.5" />
                                {downloadingContractId === c.id ? 'Baixando...' : 'Baixar'}
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">Download restrito</span>
                            )
                          ) : (
                            <span className="text-xs text-slate-400">Sem anexo</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Detailed Data Table (for non-contract modules) */}
      {activeTopic !== 'contratos' && (
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
            <h3 className="font-display text-base font-semibold text-slate-900">
              {viewModel.tableTitle}
            </h3>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {viewModel.tableRows.length} registro(s)
            </span>
          </div>

          {viewModel.tableRows.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-500">
              Nenhum registro encontrado para os filtros aplicados.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    {viewModel.tableHeaders.map((head) => (
                      <th key={head} className="px-4 py-3 whitespace-nowrap">
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {viewModel.tableRows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-50/80">
                      {row.map((cell, cIdx) => {
                        const str = String(cell);
                        const isStatus =
                          str === 'Acima da meta' || str === 'Atenção' || str === 'Crítico';
                        return (
                          <td
                            key={cIdx}
                            className={`px-4 py-3 text-slate-700 ${
                              cIdx === 0 ? 'font-mono text-xs whitespace-nowrap' : ''
                            }`}
                          >
                            {isStatus ? (
                              <StatusText
                                status={
                                  str === 'Acima da meta'
                                    ? 'acima_da_meta'
                                    : str === 'Atenção'
                                    ? 'atencao'
                                    : 'critico'
                                }
                              />
                            ) : str.includes('%') || /^[+\-]?\d/.test(str) ? (
                              <span className="font-mono text-slate-900">{str}</span>
                            ) : (
                              str
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTopic === 'servicos_agenda' && viewModel.producaoEsp.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <TrendingDown className="h-3.5 w-3.5 text-amber-700" />
          <span>
            Faltas e % de absenteísmo são calculados automaticamente a partir das variáveis primárias (Agendados − Realizados).
          </span>
        </div>
      )}
    </div>
  );
};
