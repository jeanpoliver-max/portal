import React, { useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Building2,
  CalendarRange,
  Cloud,
  CloudUpload,
  Database,
  Download,
  Edit3,
  Eraser,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Lock,
  Paperclip,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { FIREBASE_PROJECT_ID } from '../firebase';
import { CONTRATOS_MASTER_UPA_JETEL } from '../data/contractsSeed';
import {
  ContractsExcelParseResult,
  downloadContractsExcelTemplate,
  exportContractsToExcel,
  parseContractsExcelFile,
} from '../utils/contractsExcel';
import {
  AdminSectionId,
  AlertaEncaminhamento,
  AnalisesGestao,
  AuditEventType,
  ChartType,
  ContratoSituacao,
  ContratoUnidade,
  DashboardDatabase,
  DashboardUnitDatabase,
  IndicadorCatalogoItem,
  IndicadorMeta,
  Institution,
  OuvidoriaRegistro,
  PortalUser,
  PrioridadeAlerta,
  ProducaoEspecialidade,
  ProducaoMedica,
  ProjetoFase,
  ProjetoTipo,
  ProjetoVigenciaModelo,
  ProjetoVigenciaStatus,
  PublicTopicId,
  Sazonalidade,
  StatusDeliberacao,
  UnitPermissionFlags,
} from '../types/dashboard';
import {
  PROJETO_FASES,
  PROJETO_TIPOS,
  PROJETO_VIGENCIA_MODELOS,
  addMonthsIso,
  calculateAchievement,
  calculateAgendaMetrics,
  calculateOuvidoriaMetrics,
  deriveTemporalFields,
  escapeCSVField,
  evaluateContractStatus,
  evaluateProjetoVigencia,
  formatCNPJInput,
  formatCurrencyBR,
  formatDateBR,
  formatDiffBR,
  formatFileSizeBR,
  formatNumberBR,
  generateId,
  getProjetoFaseLabel,
  getProjetoTipoLabel,
  getRecordSeasonality,
  getSupersededContractIds,
  isClosedHistoricalContract,
  parseCSV,
} from '../utils/temporal';
import { generateContractsPdfReport } from '../utils/pdfReport';
import {
  deleteLocalContractFile,
  downloadContractFile,
  MAX_CONTRACT_FILE_BYTES,
  PreparedContractFile,
  prepareContractFileUpload,
  saveLocalContractFile,
} from '../services/contractFiles';
import {
  clearDatabaseToEmpty,
  createNewUnitDatabase,
  resetDatabaseToSeed,
  slugifyUnitId,
} from '../services/storage';
import { listAuthorizedInstitutions } from '../services/institutions';

interface AdminPanelProps {
  db: DashboardUnitDatabase;
  units: DashboardUnitDatabase[];
  initialTab?: AdminSectionId;
  initialEditUnitId?: string | null;
  onClearInitialEditUnitId?: () => void;
  onSelectAdminUnit: (unitId: string) => void;
  onCreateUnit: (newUnit: DashboardUnitDatabase) => Promise<{ ok: boolean; error?: string }>;
  onDeleteUnit: (unitId: string) => Promise<void>;
  onUpdateDb: (nextDb: DashboardDatabase, toastMsg?: string) => void;
  onLockAdmin: () => void;
  userEmail?: string | null;
  cloudInitialized: boolean;
  isSyncingCloud: boolean;
  onPublishCurrentToCloud: () => Promise<void>;
  onReloadFromCloud: () => Promise<void>;
  portalUser: PortalUser;
  unitPermissions: UnitPermissionFlags;
  onAuditAction?: (
    eventType: AuditEventType,
    targetEntity: string,
    targetId: string,
    actionSummary: string,
    metadata?: Record<string, string | number | boolean | null>
  ) => void;
}

const ADMIN_TABS: { id: AdminSectionId; label: string }[] = [
  { id: 'unidades', label: '0. Unidades' },
  { id: 'indicadores_meta', label: '1. Metas e Indicadores' },
  { id: 'producao_especialidades', label: '2. Assistencial e Agenda' },
  { id: 'producao_medica', label: '3. Produção Médica' },
  { id: 'ouvidoria', label: '4. Ouvidoria' },
  { id: 'alertas_encaminhamentos', label: '5. Alertas e Ações' },
  { id: 'contratos', label: '6. Contratos' },
  { id: 'sazonalidades', label: 'Sazonalidades' },
  { id: 'graficos_analises', label: 'Gráficos e Análises' },
  { id: 'dados_seguranca', label: 'CSV / JSON e Nuvem' },
];

const CHART_OPTIONS: { value: ChartType; label: string }[] = [
  { value: 'bar_vertical', label: 'Barras Verticais' },
  { value: 'bar_horizontal', label: 'Barras Horizontais' },
  { value: 'line_target', label: 'Linha de Tendência + Meta' },
  { value: 'area', label: 'Área Contínua' },
  { value: 'pie_donut', label: 'Pizza / Rosca' },
  { value: 'kpi_progress', label: 'Cartões KPI + Barra de Progresso' },
  { value: 'table', label: 'Tabela Estruturada' },
];

const MODULE_LABELS: Record<
  Exclude<
    PublicTopicId,
    'alertas_encaminhamentos' | 'contratos' | 'oficios_protocolos' | 'relatorio_atividades'
  >,
  string
> = {
  resumo_executivo: 'Resumo Executivo',
  visao_mensal: 'Visão Geral e Mensal',
  producao_assistencial: 'Produção Assistencial',
  servicos_agenda: 'Serviços Especializados e Agenda',
  producao_medica: 'Produção Médica',
  ouvidoria: 'Ouvidoria e Satisfação',
  educacao_permanente: 'Educação Permanente',
};

function TemporalAutoBadge({
  dataRef,
  sazonalidades,
}: {
  dataRef: string;
  sazonalidades: Sazonalidade[];
}) {
  const t = deriveTemporalFields(dataRef);
  const saz = getRecordSeasonality({ data_referencia: t.data_referencia }, sazonalidades);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 tabular-nums">
      <span className="font-mono">
        Ano {t.ano} · {t.semestre}º Sem · Mês {String(t.mes).padStart(2, '0')} · Dia{' '}
        {String(t.dia).padStart(2, '0')}
      </span>
      <span aria-hidden="true" className="text-slate-300">
        |
      </span>
      {saz ? (
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
          <span
            className="h-2 w-2 rounded-xs"
            style={{ backgroundColor: saz.cor_destaque }}
          />
          Sazonalidade detectada: {saz.nome}
        </span>
      ) : (
        <span className="text-slate-500">Sazonalidade: Período regular</span>
      )}
    </div>
  );
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  db,
  units,
  initialTab,
  initialEditUnitId,
  onClearInitialEditUnitId,
  onSelectAdminUnit,
  onCreateUnit,
  onDeleteUnit,
  onUpdateDb,
  onLockAdmin,
  userEmail,
  cloudInitialized,
  isSyncingCloud,
  onPublishCurrentToCloud,
  onReloadFromCloud,
  portalUser,
  unitPermissions,
  onAuditAction,
}) => {
  const isMaster = portalUser.role === 'master_admin';
  const canGoals = unitPermissions.can_create_edit_goals;
  const canContracts = unitPermissions.can_manage_contracts;
  const canDownload = unitPermissions.can_download;
  const canUpload = unitPermissions.can_upload;
  const canDelete = unitPermissions.can_delete;

  const visibleTabs = useMemo(
    () =>
      ADMIN_TABS.filter((tab) => {
        if (tab.id === 'unidades') return isMaster || canGoals;
        if (tab.id === 'contratos') return canContracts;
        if (tab.id === 'dados_seguranca') {
          return isMaster || canDownload || canUpload || canDelete;
        }
        return canGoals;
      }),
    [isMaster, canGoals, canContracts, canDownload, canUpload, canDelete]
  );

  const [activeTab, setActiveTab] = useState<AdminSectionId>(() => {
    if (initialTab && visibleTabs.some((t) => t.id === initialTab)) {
      return initialTab;
    }
    return visibleTabs[0]?.id || 'indicadores_meta';
  });

  React.useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === activeTab)) {
      setActiveTab(visibleTabs[0].id);
    }
  }, [activeTab, visibleTabs]);

  const [confirmZeroOpen, setConfirmZeroOpen] = useState(false);

  // --- Form 0: Unidades ---
  const [unitEditId, setUnitEditId] = useState<string | null>(null);
  const [unitNome, setUnitNome] = useState('');
  const [unitGestora, setUnitGestora] = useState('Hemera Gestão');
  const [unitInstitutionId, setUnitInstitutionId] = useState('');
  const [unitPartnerId, setUnitPartnerId] = useState('');
  const [unitPartnerNome, setUnitPartnerNome] = useState('');
  const [unitProjetoFase, setUnitProjetoFase] = useState<ProjetoFase>('em_operacao');
  const [unitProjetoTipo, setUnitProjetoTipo] = useState<ProjetoTipo>('gestao_unidade');
  const [unitOrigemRecurso, setUnitOrigemRecurso] = useState('');
  const [unitValorEstimado, setUnitValorEstimado] = useState('');
  const [unitDataPrevistaAssinatura, setUnitDataPrevistaAssinatura] = useState('');
  const [registeredInstitutions, setRegisteredInstitutions] = useState<Institution[]>([]);
  const [registeredPartners, setRegisteredPartners] = useState<Institution[]>([]);
  const [unitMunicipio, setUnitMunicipio] = useState('');
  const [unitCompetencia, setUnitCompetencia] = useState('Dezembro / 2026');
  const [unitMetaOuvidoria, setUnitMetaOuvidoria] = useState('80');
  const [unitVigenciaModelo, setUnitVigenciaModelo] = useState<ProjetoVigenciaModelo | ''>('');
  const [unitVigenciaInicio, setUnitVigenciaInicio] = useState('');
  const [unitVigenciaFim, setUnitVigenciaFim] = useState('');
  const [unitVigenciaMesesCiclo, setUnitVigenciaMesesCiclo] = useState('');
  const [unitVigenciaReajusteAnual, setUnitVigenciaReajusteAnual] = useState(false);
  const [unitVigenciaProximoReajuste, setUnitVigenciaProximoReajuste] = useState('');
  const [unitVigenciaAlertaDias, setUnitVigenciaAlertaDias] = useState('60');
  const [unitVigenciaStatus, setUnitVigenciaStatus] = useState<ProjetoVigenciaStatus>('ativo');
  const [unitVigenciaObs, setUnitVigenciaObs] = useState('');
  const [unitSaving, setUnitSaving] = useState(false);
  const [unitSaveError, setUnitSaveError] = useState<string | null>(null);
  const [confirmDeleteUnitId, setConfirmDeleteUnitId] = useState<string | null>(null);

  const institutionsLoadedRef = useRef(false);
  const onClearInitialEditUnitIdRef = useRef(onClearInitialEditUnitId);
  onClearInitialEditUnitIdRef.current = onClearInitialEditUnitId;

  React.useEffect(() => {
    if (activeTab !== 'unidades' && activeTab !== 'contratos') return;
    if (institutionsLoadedRef.current) return;
    let cancelled = false;
    listAuthorizedInstitutions(portalUser)
      .then((list) => {
        if (!cancelled) {
          institutionsLoadedRef.current = true;
          setRegisteredInstitutions(list.filter((i) => i.entity_type !== 'parceiro'));
          setRegisteredPartners(list.filter((i) => i.entity_type === 'parceiro'));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRegisteredInstitutions([]);
          setRegisteredPartners([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, portalUser]);

  React.useEffect(() => {
    if (!initialEditUnitId) return;
    const target = units.find((u) => u.id === initialEditUnitId);
    if (!target) return;
    setUnitEditId(target.id);
    setUnitNome(target.unidade.nome);
    setUnitGestora(target.unidade.gestora);
    setUnitInstitutionId(target.unidade.institution_id || '');
    setUnitPartnerId(target.unidade.partner_id || '');
    setUnitPartnerNome(target.unidade.partner_nome || '');
    setUnitProjetoFase(target.unidade.projeto_fase || 'em_operacao');
    setUnitProjetoTipo(target.unidade.projeto_tipo || 'gestao_unidade');
    setUnitOrigemRecurso(target.unidade.origem_recurso || '');
    setUnitValorEstimado(
      target.unidade.valor_estimado_projeto != null
        ? String(target.unidade.valor_estimado_projeto)
        : ''
    );
    setUnitDataPrevistaAssinatura(target.unidade.data_prevista_assinatura || '');
    setUnitMunicipio(target.unidade.municipio);
    setUnitCompetencia(target.unidade.competencia_destaque);
    setUnitMetaOuvidoria(String(target.meta_ouvidoria_pct));
    setUnitVigenciaModelo(target.unidade.vigencia_modelo || '');
    setUnitVigenciaInicio(target.unidade.vigencia_inicio || '');
    setUnitVigenciaFim(target.unidade.vigencia_fim || '');
    setUnitVigenciaMesesCiclo(
      target.unidade.vigencia_meses_ciclo != null
        ? String(target.unidade.vigencia_meses_ciclo)
        : ''
    );
    setUnitVigenciaReajusteAnual(Boolean(target.unidade.vigencia_reajuste_anual));
    setUnitVigenciaProximoReajuste(target.unidade.vigencia_proximo_reajuste || '');
    setUnitVigenciaAlertaDias(
      target.unidade.vigencia_alerta_dias != null
        ? String(target.unidade.vigencia_alerta_dias)
        : '60'
    );
    setUnitVigenciaStatus(target.unidade.vigencia_status || 'ativo');
    setUnitVigenciaObs(target.unidade.vigencia_observacao || '');
    onClearInitialEditUnitIdRef.current?.();
  }, [initialEditUnitId, units]);

  // --- Form 1: Indicadores de Meta (apenas variáveis primárias) ---
  const [indEditId, setIndEditId] = useState<string | null>(null);
  const [indDataRef, setIndDataRef] = useState('2026-10-31');
  const [indModulo, setIndModulo] = useState<IndicadorMeta['modulo']>('resumo');
  const [indNome, setIndNome] = useState('');
  const [indCategoria, setIndCategoria] = useState('Assistencial');
  const [indRealizado, setIndRealizado] = useState('0');
  const [indMeta, setIndMeta] = useState('0');
  const [indUnidade, setIndUnidade] = useState('atendimentos');
  const [indObs, setIndObs] = useState('');
  const [indNomeCustomMode, setIndNomeCustomMode] = useState(false);
  const [indUnidadeCustomMode, setIndUnidadeCustomMode] = useState(false);
  const [showIndCatalogManager, setShowIndCatalogManager] = useState(false);
  const [catEditId, setCatEditId] = useState<string | null>(null);
  const [catNome, setCatNome] = useState('');
  const [catUnidade, setCatUnidade] = useState('atendimentos');
  const [catModulo, setCatModulo] = useState<IndicadorMeta['modulo']>('resumo');
  const [catCategoria, setCatCategoria] = useState('Assistencial');
  const [catMetaPadrao, setCatMetaPadrao] = useState('');
  const [catNewUnitMeasure, setCatNewUnitMeasure] = useState('');

  // --- Form 2: Produção Assistencial e Especialidades (apenas variáveis primárias) ---
  const [espEditId, setEspEditId] = useState<string | null>(null);
  const [espDataRef, setEspDataRef] = useState('2026-10-31');
  const [espTipo, setEspTipo] = useState<ProducaoEspecialidade['tipo']>('especialidade');
  const [espServico, setEspServico] = useState('');
  const [espRealizados, setEspRealizados] = useState('0');
  const [espMeta, setEspMeta] = useState('0');
  const [espVagas, setEspVagas] = useState('0');
  const [espAgendados, setEspAgendados] = useState('0');
  const [espObs, setEspObs] = useState('');

  // --- Form 3: Produção Médica (apenas variáveis primárias) ---
  const [medEditId, setMedEditId] = useState<string | null>(null);
  const [medDataRef, setMedDataRef] = useState('2026-10-31');
  const [medEspecialidade, setMedEspecialidade] = useState('Clínica Médica');
  const [medProfissional, setMedProfissional] = useState('');
  const [medQtd, setMedQtd] = useState('0');
  const [medMeta, setMedMeta] = useState('0');
  const [medDetalhe, setMedDetalhe] = useState('');

  // --- Form 4: Ouvidoria (apenas contagens brutas, sem total ou %) ---
  const [ouvEditId, setOuvEditId] = useState<string | null>(null);
  const [ouvDataRef, setOuvDataRef] = useState('2026-10-31');
  const [ouvMuitoSat, setOuvMuitoSat] = useState('0');
  const [ouvSat, setOuvSat] = useState('0');
  const [ouvReg, setOuvReg] = useState('0');
  const [ouvRuim, setOuvRuim] = useState('0');
  const [ouvCriticas, setOuvCriticas] = useState('');
  const [ouvElogios, setOuvElogios] = useState('');
  const [ouvAnalise, setOuvAnalise] = useState('');

  // --- Form 5: Alertas e Encaminhamentos ---
  const [alEditId, setAlEditId] = useState<string | null>(null);
  const [alDataRef, setAlDataRef] = useState('2026-10-31');
  const [alPrioridade, setAlPrioridade] = useState<PrioridadeAlerta>('alta');
  const [alTitulo, setAlTitulo] = useState('');
  const [alDescricao, setAlDescricao] = useState('');
  const [alResponsavel, setAlResponsavel] = useState('');
  const [alStatus, setAlStatus] = useState<StatusDeliberacao>('em_andamento');

  // --- Form 6: Contratos ---
  const conFormRef = useRef<HTMLFormElement | null>(null);
  const [conEditId, setConEditId] = useState<string | null>(null);
  const [conViewFilter, setConViewFilter] = useState<'ativos' | 'inativos' | 'todos'>('ativos');
  const [conNumeroContrato, setConNumeroContrato] = useState('');
  const [conCategoria, setConCategoria] = useState('');
  const [conNomeFantasia, setConNomeFantasia] = useState('');
  const [conCnpj, setConCnpj] = useState('');
  const [conCnpjNaoInformado, setConCnpjNaoInformado] = useState(false);
  const [conValor, setConValor] = useState('');
  const [conDataInicio, setConDataInicio] = useState(() => new Date().toISOString().slice(0, 10));
  const [conDataFim, setConDataFim] = useState('');
  const [conPrazoIndeterminado, setConPrazoIndeterminado] = useState(false);
  const [conSituacao, setConSituacao] = useState<ContratoSituacao>('ativo');
  const [conObjeto, setConObjeto] = useState('');
  const [conObs, setConObs] = useState('');
  const [conPartnerId, setConPartnerId] = useState('');
  const [conPartnerNome, setConPartnerNome] = useState('');
  const [conMotherId, setConMotherId] = useState('');
  const [conOrdemRenovacao, setConOrdemRenovacao] = useState<number>(1);
  const [conPreparedFile, setConPreparedFile] = useState<PreparedContractFile | null>(null);
  const [conExistingFileMeta, setConExistingFileMeta] = useState<{
    nome?: string;
    tipo?: string;
    tamanho?: number;
    partes?: number;
  }>({});
  const [conFileError, setConFileError] = useState<string | null>(null);
  const [conDownloadingId, setConDownloadingId] = useState<string | null>(null);
  const [conExportingPdf, setConExportingPdf] = useState(false);
  const [conExcelPreview, setConExcelPreview] = useState<ContractsExcelParseResult | null>(null);
  const [conExcelError, setConExcelError] = useState<string | null>(null);
  const [conExcelLoading, setConExcelLoading] = useState(false);
  const [conExcelUpdateExisting, setConExcelUpdateExisting] = useState(true);

  // --- Form 7: Sazonalidades ---
  const [sazEditId, setSazEditId] = useState<string | null>(null);
  const [sazNome, setSazNome] = useState('');
  const [sazInicio, setSazInicio] = useState('2026-12-20');
  const [sazFim, setSazFim] = useState('2027-01-10');
  const [sazDesc, setSazDesc] = useState('');
  const [sazCor, setSazCor] = useState('#0D9488');

  // --- Dados & Segurança ---
  const [csvTarget, setCsvTarget] = useState<
    | 'indicadores_meta'
    | 'producao_especialidades'
    | 'producao_medica'
    | 'ouvidoria'
    | 'alertas_encaminhamentos'
  >('indicadores_meta');
  const [confirmReset, setConfirmReset] = useState(false);

  // Real-time Calculated Previews
  const indCalcPreview = useMemo(
    () => calculateAchievement(Number(indRealizado) || 0, Number(indMeta) || 0),
    [indRealizado, indMeta]
  );

  const espAchievePreview = useMemo(
    () => calculateAchievement(Number(espRealizados) || 0, Number(espMeta) || 0),
    [espRealizados, espMeta]
  );
  const espAgendaPreview = useMemo(
    () =>
      calculateAgendaMetrics(
        Number(espVagas) || 0,
        Number(espAgendados) || 0,
        Number(espRealizados) || 0
      ),
    [espVagas, espAgendados, espRealizados]
  );

  const medCalcPreview = useMemo(
    () => calculateAchievement(Number(medQtd) || 0, Number(medMeta) || 0),
    [medQtd, medMeta]
  );

  const ouvPreview = useMemo(
    () =>
      calculateOuvidoriaMetrics(
        Number(ouvMuitoSat) || 0,
        Number(ouvSat) || 0,
        Number(ouvReg) || 0,
        Number(ouvRuim) || 0,
        db.meta_ouvidoria_pct
      ),
    [ouvMuitoSat, ouvSat, ouvReg, ouvRuim, db.meta_ouvidoria_pct]
  );

  // --- Combos pré-cadastrados por unidade (Indicadores e Unidades de Medida) ---
  const NEW_COMBO_OPTION = '__novo__';
  const DEFAULT_MEASUREMENT_UNITS = [
    'atendimentos',
    'consultas',
    'exames',
    'procedimentos',
    'atividades',
    'ações',
    'treinamentos',
    'horas',
    '%',
    'pontos',
  ];

  const unitCatalogoIndicadores = useMemo(
    () => db.catalogo_indicadores ?? [],
    [db.catalogo_indicadores]
  );

  const unitCatalogoUnidadesMedida = useMemo(
    () => db.catalogo_unidades_medida ?? [],
    [db.catalogo_unidades_medida]
  );

  const indicadorComboOptions = useMemo(() => {
    const byKey = new Map<string, IndicadorCatalogoItem & { persisted: boolean }>();
    unitCatalogoIndicadores.forEach((item) => {
      const cleanName = item.nome.trim();
      if (!cleanName) return;
      byKey.set(cleanName.toLowerCase(), { ...item, nome: cleanName, persisted: true });
    });
    db.indicadores_meta.forEach((item) => {
      const cleanName = item.nome.trim();
      if (!cleanName) return;
      const key = cleanName.toLowerCase();
      if (!byKey.has(key)) {
        byKey.set(key, {
          id: `auto_${key}`,
          nome: cleanName,
          unidade: item.unidade?.trim() || 'atendimentos',
          modulo: item.modulo,
          categoria: item.categoria,
          meta_padrao: item.meta > 0 ? item.meta : undefined,
          persisted: false,
        });
      }
    });
    return Array.from(byKey.values()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [unitCatalogoIndicadores, db.indicadores_meta]);

  const unpersistedIndicadoresCount = useMemo(
    () => indicadorComboOptions.filter((o) => !o.persisted).length,
    [indicadorComboOptions]
  );

  const unidadeMedidaComboOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    const pushUnit = (raw?: string) => {
      const clean = (raw ?? '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!byKey.has(key)) byKey.set(key, clean);
    };
    unitCatalogoUnidadesMedida.forEach(pushUnit);
    unitCatalogoIndicadores.forEach((i) => pushUnit(i.unidade));
    db.indicadores_meta.forEach((i) => pushUnit(i.unidade));
    if (unitCatalogoUnidadesMedida.length === 0) {
      DEFAULT_MEASUREMENT_UNITS.forEach(pushUnit);
    }
    if (indUnidade.trim()) pushUnit(indUnidade);
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [unitCatalogoUnidadesMedida, unitCatalogoIndicadores, db.indicadores_meta, indUnidade]);

  // --- Handlers: Form 1 ---
  const resetIndForm = () => {
    setIndEditId(null);
    setIndNome('');
    setIndRealizado('0');
    setIndMeta('0');
    setIndObs('');
    setIndNomeCustomMode(false);
    setIndUnidadeCustomMode(false);
  };

  const resetCatForm = () => {
    setCatEditId(null);
    setCatNome('');
    setCatUnidade(unidadeMedidaComboOptions[0] || 'atendimentos');
    setCatModulo('resumo');
    setCatCategoria('Assistencial');
    setCatMetaPadrao('');
  };

  const handleSelectIndicadorCombo = (selectedVal: string) => {
    if (selectedVal === NEW_COMBO_OPTION) {
      setIndNome('');
      setIndNomeCustomMode(true);
      return;
    }
    setIndNome(selectedVal);
    setIndNomeCustomMode(false);
    const matched = indicadorComboOptions.find(
      (opt) => opt.nome.toLowerCase() === selectedVal.trim().toLowerCase()
    );
    if (matched) {
      if (matched.unidade) {
        setIndUnidade(matched.unidade);
        setIndUnidadeCustomMode(false);
      }
      if (matched.modulo) setIndModulo(matched.modulo);
      if (matched.categoria) setIndCategoria(matched.categoria);
      if (!indEditId && (!indMeta || indMeta === '0') && matched.meta_padrao && matched.meta_padrao > 0) {
        setIndMeta(String(matched.meta_padrao));
      }
    }
  };

  const handleSelectUnidadeCombo = (selectedVal: string) => {
    if (selectedVal === NEW_COMBO_OPTION) {
      setIndUnidade('');
      setIndUnidadeCustomMode(true);
      return;
    }
    setIndUnidade(selectedVal);
    setIndUnidadeCustomMode(false);
  };

  const handleSaveIndicador = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals || !indNome.trim()) return;
    const temp = deriveTemporalFields(indDataRef);
    const isEdit = Boolean(indEditId);
    const cleanNome = indNome.trim();
    const cleanUnidade = indUnidade.trim() || 'atendimentos';
    const cleanCategoria = indCategoria.trim() || 'Geral';
    const cleanMeta = Number(indMeta) || 0;

    const record: IndicadorMeta = {
      id: indEditId || generateId('ind'),
      data_referencia: temp.data_referencia,
      modulo: indModulo,
      nome: cleanNome,
      categoria: cleanCategoria,
      valor_realizado: Number(indRealizado) || 0,
      meta: cleanMeta,
      unidade: cleanUnidade,
      observacao: indObs.trim() || undefined,
    };
    const nextList = indEditId
      ? db.indicadores_meta.map((item) => (item.id === indEditId ? record : item))
      : [record, ...db.indicadores_meta];

    // Registra automaticamente no combo da unidade quando for um item/unidade novo
    let nextCatalogo = unitCatalogoIndicadores;
    const existsInCatalogo = unitCatalogoIndicadores.some(
      (c) => c.nome.trim().toLowerCase() === cleanNome.toLowerCase()
    );
    if (!existsInCatalogo) {
      nextCatalogo = [
        ...unitCatalogoIndicadores,
        {
          id: generateId('cat'),
          nome: cleanNome,
          unidade: cleanUnidade,
          modulo: indModulo,
          categoria: cleanCategoria,
          meta_padrao: cleanMeta > 0 ? cleanMeta : undefined,
        },
      ];
    }

    let nextUnidadesMedida = unitCatalogoUnidadesMedida;
    const existsInUnidades = unitCatalogoUnidadesMedida.some(
      (u) => u.trim().toLowerCase() === cleanUnidade.toLowerCase()
    );
    if (!existsInUnidades) {
      nextUnidadesMedida = [...unitCatalogoUnidadesMedida, cleanUnidade];
    }

    onUpdateDb(
      {
        ...db,
        indicadores_meta: nextList,
        catalogo_indicadores: nextCatalogo,
        catalogo_unidades_medida: nextUnidadesMedida,
      },
      isEdit ? 'Indicador atualizado com sucesso.' : 'Novo indicador salvo na base.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'indicador_meta',
      record.id,
      `${isEdit ? 'Atualização' : 'Inclusão'} do indicador "${record.nome}" (${record.data_referencia}).`
    );
    resetIndForm();
  };

  const handleSaveCatalogItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals || !catNome.trim()) return;
    const cleanNome = catNome.trim();
    const cleanUnidade = catUnidade.trim() || 'atendimentos';
    const cleanCategoria = catCategoria.trim() || 'Geral';
    const parsedMeta = Number(catMetaPadrao);
    const metaPadrao = Number.isFinite(parsedMeta) && parsedMeta > 0 ? parsedMeta : undefined;
    const isEdit = Boolean(catEditId);

    const newItem: IndicadorCatalogoItem = {
      id: catEditId || generateId('cat'),
      nome: cleanNome,
      unidade: cleanUnidade,
      modulo: catModulo,
      categoria: cleanCategoria,
      meta_padrao: metaPadrao,
    };

    const nextCatalogo = isEdit
      ? unitCatalogoIndicadores.map((c) => (c.id === catEditId ? newItem : c))
      : [
          ...unitCatalogoIndicadores.filter(
            (c) => c.nome.trim().toLowerCase() !== cleanNome.toLowerCase()
          ),
          newItem,
        ];

    const nextUnidadesMedida = unitCatalogoUnidadesMedida.some(
      (u) => u.trim().toLowerCase() === cleanUnidade.toLowerCase()
    )
      ? unitCatalogoUnidadesMedida
      : [...unitCatalogoUnidadesMedida, cleanUnidade];

    onUpdateDb(
      {
        ...db,
        catalogo_indicadores: nextCatalogo,
        catalogo_unidades_medida: nextUnidadesMedida,
      },
      isEdit
        ? 'Indicador do combo atualizado.'
        : 'Indicador pré-cadastrado no combo da unidade.'
    );
    resetCatForm();
  };

  const handleRemoveCatalogItem = (id: string) => {
    if (!canGoals) return;
    onUpdateDb(
      {
        ...db,
        catalogo_indicadores: unitCatalogoIndicadores.filter((c) => c.id !== id),
      },
      'Indicador removido do combo da unidade.'
    );
    if (catEditId === id) resetCatForm();
  };

  const handleImportExistingIntoCatalog = () => {
    if (!canGoals) return;
    const toImport = indicadorComboOptions
      .filter((o) => !o.persisted)
      .map<IndicadorCatalogoItem>((o) => ({
        id: generateId('cat'),
        nome: o.nome,
        unidade: o.unidade,
        modulo: o.modulo,
        categoria: o.categoria,
        meta_padrao: o.meta_padrao,
      }));
    if (toImport.length === 0) return;

    const mergedUnits = new Set(unitCatalogoUnidadesMedida.map((u) => u.trim().toLowerCase()));
    const nextUnits = [...unitCatalogoUnidadesMedida];
    toImport.forEach((item) => {
      const key = item.unidade.trim().toLowerCase();
      if (key && !mergedUnits.has(key)) {
        mergedUnits.add(key);
        nextUnits.push(item.unidade.trim());
      }
    });

    onUpdateDb(
      {
        ...db,
        catalogo_indicadores: [...unitCatalogoIndicadores, ...toImport],
        catalogo_unidades_medida: nextUnits,
      },
      `${toImport.length} indicador(es) importado(s) para o combo desta unidade.`
    );
  };

  const handleAddUnitMeasure = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals || !catNewUnitMeasure.trim()) return;
    const clean = catNewUnitMeasure.trim();
    if (
      unitCatalogoUnidadesMedida.some((u) => u.trim().toLowerCase() === clean.toLowerCase())
    ) {
      setCatNewUnitMeasure('');
      return;
    }
    onUpdateDb(
      {
        ...db,
        catalogo_unidades_medida: [...unitCatalogoUnidadesMedida, clean],
      },
      `Unidade "${clean}" adicionada ao combo.`
    );
    setCatNewUnitMeasure('');
  };

  const handleRemoveUnitMeasure = (unitLabel: string) => {
    if (!canGoals) return;
    onUpdateDb(
      {
        ...db,
        catalogo_unidades_medida: unitCatalogoUnidadesMedida.filter(
          (u) => u.toLowerCase() !== unitLabel.toLowerCase()
        ),
      },
      `Unidade "${unitLabel}" removida do combo.`
    );
  };

  // --- Handlers: Form 2 ---
  const resetEspForm = () => {
    setEspEditId(null);
    setEspServico('');
    setEspRealizados('0');
    setEspMeta('0');
    setEspVagas('0');
    setEspAgendados('0');
    setEspObs('');
  };

  const handleSaveEsp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals || !espServico.trim()) return;
    const temp = deriveTemporalFields(espDataRef);
    const isEdit = Boolean(espEditId);
    const record: ProducaoEspecialidade = {
      id: espEditId || generateId('pe'),
      data_referencia: temp.data_referencia,
      tipo: espTipo,
      servico: espServico.trim(),
      realizados: Number(espRealizados) || 0,
      meta: Number(espMeta) || 0,
      vagas_ofertadas: espTipo === 'especialidade' ? Number(espVagas) || 0 : 0,
      agendados: espTipo === 'especialidade' ? Number(espAgendados) || 0 : 0,
      observacao: espObs.trim() || undefined,
    };
    const nextList = espEditId
      ? db.producao_especialidades.map((item) => (item.id === espEditId ? record : item))
      : [record, ...db.producao_especialidades];

    onUpdateDb(
      { ...db, producao_especialidades: nextList },
      isEdit ? 'Registro assistencial atualizado.' : 'Produção adicionada à base.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'producao_especialidade',
      record.id,
      `${isEdit ? 'Atualização' : 'Inclusão'} de produção "${record.servico}" (${record.data_referencia}).`
    );
    resetEspForm();
  };

  // --- Handlers: Form 3 ---
  const resetMedForm = () => {
    setMedEditId(null);
    setMedProfissional('');
    setMedQtd('0');
    setMedMeta('0');
    setMedDetalhe('');
  };

  const handleSaveMed = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals || !medProfissional.trim()) return;
    const temp = deriveTemporalFields(medDataRef);
    const isEdit = Boolean(medEditId);
    const record: ProducaoMedica = {
      id: medEditId || generateId('pm'),
      data_referencia: temp.data_referencia,
      especialidade: medEspecialidade.trim() || 'Clínica Médica',
      nome_profissional: medProfissional.trim(),
      quantidade_realizada: Number(medQtd) || 0,
      meta_referencia: Number(medMeta) || 0,
      detalhamento: medDetalhe.trim() || 'Escala regular',
    };
    const nextList = medEditId
      ? db.producao_medica.map((item) => (item.id === medEditId ? record : item))
      : [record, ...db.producao_medica];

    onUpdateDb(
      { ...db, producao_medica: nextList },
      isEdit ? 'Produção médica atualizada.' : 'Registro médico salvo.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'producao_medica',
      record.id,
      `${isEdit ? 'Atualização' : 'Inclusão'} de produção médica "${record.nome_profissional}" (${record.data_referencia}).`
    );
    resetMedForm();
  };

  // --- Handlers: Form 4 ---
  const resetOuvForm = () => {
    setOuvEditId(null);
    setOuvMuitoSat('0');
    setOuvSat('0');
    setOuvReg('0');
    setOuvRuim('0');
    setOuvCriticas('');
    setOuvElogios('');
    setOuvAnalise('');
  };

  const handleSaveOuv = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals) return;
    const temp = deriveTemporalFields(ouvDataRef);
    const isEdit = Boolean(ouvEditId);
    const record: OuvidoriaRegistro = {
      id: ouvEditId || generateId('ouv'),
      data_referencia: temp.data_referencia,
      muito_satisfatorio: Number(ouvMuitoSat) || 0,
      satisfatorio: Number(ouvSat) || 0,
      regular: Number(ouvReg) || 0,
      ruim: Number(ouvRuim) || 0,
      criticas_recorrentes: ouvCriticas
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
      pontos_elogiados: ouvElogios
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
      analise: ouvAnalise.trim() || undefined,
    };
    const nextList = ouvEditId
      ? db.ouvidoria.map((item) => (item.id === ouvEditId ? record : item))
      : [record, ...db.ouvidoria];

    onUpdateDb(
      { ...db, ouvidoria: nextList },
      isEdit ? 'Registro de ouvidoria atualizado.' : 'Ouvidoria adicionada.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'ouvidoria',
      record.id,
      `${isEdit ? 'Atualização' : 'Inclusão'} de registro de Ouvidoria (${record.data_referencia}).`
    );
    resetOuvForm();
  };

  // --- Handlers: Form 5 ---
  const resetAlForm = () => {
    setAlEditId(null);
    setAlTitulo('');
    setAlDescricao('');
    setAlResponsavel('');
    setAlPrioridade('alta');
    setAlStatus('em_andamento');
  };

  const handleSaveAlerta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals || !alTitulo.trim()) return;
    const temp = deriveTemporalFields(alDataRef);
    const isEdit = Boolean(alEditId);
    const record: AlertaEncaminhamento = {
      id: alEditId || generateId('al'),
      data_referencia: temp.data_referencia,
      prioridade: alPrioridade,
      titulo: alTitulo.trim(),
      descricao: alDescricao.trim(),
      responsavel: alResponsavel.trim() || 'Gerência UPA',
      status_deliberacao: alStatus,
    };
    const nextList = alEditId
      ? db.alertas_encaminhamentos.map((item) => (item.id === alEditId ? record : item))
      : [record, ...db.alertas_encaminhamentos];

    onUpdateDb(
      { ...db, alertas_encaminhamentos: nextList },
      isEdit ? 'Alerta atualizado.' : 'Alerta cadastrado.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'alerta_encaminhamento',
      record.id,
      `${isEdit ? 'Atualização' : 'Inclusão'} do alerta "${record.titulo}".`
    );
    resetAlForm();
  };

  // --- Handlers: Form 6 (Contratos) ---
  const contratosList = db.contratos || [];
  const supersededContractIds = useMemo(
    () => getSupersededContractIds(contratosList),
    [contratosList]
  );
  const contractFilterStats = useMemo(() => {
    const isInactive = (c: ContratoUnidade) =>
      supersededContractIds.has(c.id) || isClosedHistoricalContract(c);
    const ativos = contratosList.filter((c) => !isInactive(c)).length;
    const inativos = contratosList.length - ativos;
    return { ativos, inativos, todos: contratosList.length };
  }, [contratosList, supersededContractIds]);
  const filteredContratosList = useMemo(() => {
    const isInactive = (c: ContratoUnidade) =>
      supersededContractIds.has(c.id) || isClosedHistoricalContract(c);
    return [...contratosList]
      .filter((c) => {
        const inactive = isInactive(c);
        if (conViewFilter === 'ativos') return !inactive;
        if (conViewFilter === 'inativos') return inactive;
        return true;
      })
      .sort((a, b) => {
        const aHist = isInactive(a);
        const bHist = isInactive(b);
        if (aHist !== bHist) return aHist ? 1 : -1;
        if (Boolean(a.prazo_indeterminado) !== Boolean(b.prazo_indeterminado)) {
          return a.prazo_indeterminado ? 1 : -1;
        }
        return a.data_fim.localeCompare(b.data_fim);
      });
  }, [contratosList, supersededContractIds, conViewFilter]);
  const motherCandidates = useMemo(
    () => contratosList.filter((c) => !c.contrato_mae_id && c.id !== conEditId),
    [contratosList, conEditId]
  );
  const contractPreviewExpiry = useMemo(
    () =>
      conDataFim || conPrazoIndeterminado || conSituacao !== 'ativo'
        ? evaluateContractStatus({
            data_fim: conDataFim || conDataInicio,
            prazo_indeterminado: conPrazoIndeterminado,
            situacao_contratual: conSituacao,
          })
        : null,
    [conDataFim, conDataInicio, conPrazoIndeterminado, conSituacao]
  );

  const missingMasterCount = useMemo(() => {
    const existingIds = new Set(contratosList.map((c) => c.id));
    return CONTRATOS_MASTER_UPA_JETEL.filter((seed) => !existingIds.has(seed.id)).length;
  }, [contratosList]);

  const addOneDayIso = (isoDate: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
    if (!m) return new Date().toISOString().slice(0, 10);
    const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
    return dt.toISOString().slice(0, 10);
  };

  const resetContratoForm = () => {
    setConEditId(null);
    setConNumeroContrato('');
    setConCategoria('');
    setConNomeFantasia('');
    setConCnpj('');
    setConCnpjNaoInformado(false);
    setConValor('');
    setConDataInicio(new Date().toISOString().slice(0, 10));
    setConDataFim('');
    setConPrazoIndeterminado(false);
    setConSituacao('ativo');
    setConObjeto('');
    setConObs('');
    setConPartnerId('');
    setConPartnerNome('');
    setConMotherId('');
    setConOrdemRenovacao(1);
    setConPreparedFile(null);
    setConExistingFileMeta({});
    setConFileError(null);
  };

  const handleSelectContratoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canUpload) return;
    if (conEditId && conExistingFileMeta.nome && !canDelete) {
      setConFileError(
        'Para substituir um arquivo já anexado ao contrato, seu usuário precisa também da permissão de exclusão.'
      );
      return;
    }
    setConFileError(null);
    try {
      const prepared = await prepareContractFileUpload(file);
      setConPreparedFile(prepared);
    } catch (err) {
      setConFileError(
        err instanceof Error ? err.message : 'Erro ao preparar o arquivo do contrato.'
      );
    }
  };

  const handleStartRenewal = (target: ContratoUnidade) => {
    const rootMotherId = target.contrato_mae_id || target.id;
    const chainOrders = contratosList
      .filter((x) => (x.contrato_mae_id || x.id) === rootMotherId)
      .map((x) => x.ordem_renovacao || 1);
    const nextOrder = Math.max(1, ...chainOrders) + 1;

    setConEditId(null);
    setConNumeroContrato(target.numero_contrato || '');
    setConCategoria(target.categoria || '');
    setConNomeFantasia(target.nome_fantasia);
    const isUnknownCnpj = target.cnpj.toLowerCase().includes('não informado');
    setConCnpjNaoInformado(isUnknownCnpj);
    setConCnpj(isUnknownCnpj ? '' : target.cnpj);
    setConValor(String(target.valor));
    setConDataInicio(addOneDayIso(target.data_fim));
    setConDataFim('');
    setConPrazoIndeterminado(false);
    setConSituacao('ativo');
    setConObjeto(target.objeto || '');
    setConObs(target.observacao || '');
    setConPartnerId(target.partner_id || '');
    setConPartnerNome(target.partner_nome || '');
    setConMotherId(rootMotherId);
    setConOrdemRenovacao(nextOrder);
    setConPreparedFile(null);
    setConExistingFileMeta({});
    setConFileError(null);
    conFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleImportMasterContracts = () => {
    if (!canContracts) return;
    const existingIds = new Set(contratosList.map((c) => c.id));
    const toAdd = CONTRATOS_MASTER_UPA_JETEL.filter((seed) => !existingIds.has(seed.id));
    if (toAdd.length === 0) {
      onUpdateDb(db, 'Todos os 24 contratos da Planilha Master já estão cadastrados nesta unidade.');
      return;
    }
    onUpdateDb(
      { ...db, contratos: [...contratosList, ...toAdd] },
      `${toAdd.length} contrato(s) da Planilha Master importado(s) com sucesso. Agora anexe os PDFs ou use "Renovar" para atualizar os aditivos.`
    );
    onAuditAction?.(
      'RECORD_CREATED',
      'contratos_lote',
      db.id,
      `Importação em lote de ${toAdd.length} contrato(s) da Planilha Master.`
    );
  };

  const handleSelectContractsExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canContracts || !canUpload) return;
    setConExcelError(null);
    setConExcelPreview(null);
    setConExcelLoading(true);
    try {
      const parsed = await parseContractsExcelFile(file, contratosList);
      setConExcelPreview(parsed);
    } catch (err) {
      setConExcelError(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler a planilha. Verifique o formato (.xlsx, .xls ou .csv).'
      );
    } finally {
      setConExcelLoading(false);
    }
  };

  const handleConfirmExcelImport = () => {
    if (!conExcelPreview || !canContracts || !canUpload) return;

    const updatedMap = new Map(contratosList.map((c) => [c.id, c]));
    let createdCount = 0;
    let updatedCount = 0;

    for (const item of conExcelPreview.items) {
      if (item.action === 'update' && item.matchedId) {
        if (!conExcelUpdateExisting) continue;
        updatedMap.set(item.matchedId, {
          ...item.contract,
          id: item.matchedId,
        });
        updatedCount++;
      } else {
        updatedMap.set(item.contract.id, item.contract);
        createdCount++;
      }
    }

    if (createdCount === 0 && updatedCount === 0) {
      setConExcelError('Nenhum registro novo para importar com a opção atual selecionada.');
      return;
    }

    const merged = Array.from(updatedMap.values());
    onUpdateDb(
      { ...db, contratos: merged },
      `Planilha "${conExcelPreview.fileName}" importada: ${createdCount} novo(s) e ${updatedCount} atualizado(s).`
    );
    onAuditAction?.(
      createdCount > 0 ? 'RECORD_CREATED' : 'RECORD_UPDATED',
      'contratos_excel',
      db.id,
      `Importação Excel "${conExcelPreview.fileName}": ${createdCount} criado(s), ${updatedCount} atualizado(s).`
    );
    setConExcelPreview(null);
    setConExcelError(null);
  };

  const handleExportContractsExcel = () => {
    if (!canDownload) return;
    exportContractsToExcel(contratosList, db.unidade.nome);
    onAuditAction?.(
      'FILE_DOWNLOAD',
      'contratos_excel',
      db.id,
      `Exportação Excel de ${contratosList.length} contrato(s) da unidade.`
    );
  };

  const handleSaveContrato = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canContracts) return;
    const isEdit = Boolean(conEditId);
    const effectiveCnpj = conCnpjNaoInformado ? 'Não informado no doc' : formatCNPJInput(conCnpj);
    const effectiveDataFim = conDataFim || (conPrazoIndeterminado ? conDataInicio : '');
    if (!conNomeFantasia.trim() || !effectiveCnpj.trim() || !conDataInicio || !effectiveDataFim) {
      setConFileError('Preencha Nome Fantasia, CNPJ (ou marque não informado) e datas de vigência.');
      return;
    }
    if (!conCnpjNaoInformado && effectiveCnpj.replace(/\D/g, '').length < 11) {
      setConFileError('Informe um CNPJ/CPF válido ou marque "Não informado no doc".');
      return;
    }
    if (effectiveDataFim < conDataInicio) {
      setConFileError('A data de término da vigência deve ser igual ou posterior ao início.');
      return;
    }

    setConFileError(null);
    const contractId = conEditId || generateId('ctr');

    if (conPreparedFile) {
      await saveLocalContractFile(db.id, contractId, conPreparedFile, true);
    }

    const motherContract = conMotherId
      ? contratosList.find((x) => x.id === conMotherId)
      : undefined;
    const existingTarget = conEditId
      ? contratosList.find((x) => x.id === conEditId)
      : undefined;

    const motherLabel = conMotherId
      ? motherContract
        ? `${motherContract.numero_contrato ? `${motherContract.numero_contrato} · ` : ''}${
            motherContract.nome_fantasia
          } (${motherContract.cnpj}) · ${formatDateBR(motherContract.data_inicio)} a ${formatDateBR(
            motherContract.data_fim
          )}`
        : existingTarget?.contrato_mae_rotulo || conMotherId
      : undefined;

    const fileMeta = conPreparedFile
      ? {
          arquivo_nome: conPreparedFile.fileName,
          arquivo_tipo: conPreparedFile.mimeType,
          arquivo_tamanho: conPreparedFile.size,
          arquivo_partes: conPreparedFile.parts.length,
        }
      : conExistingFileMeta.nome
      ? {
          arquivo_nome: conExistingFileMeta.nome,
          arquivo_tipo: conExistingFileMeta.tipo,
          arquivo_tamanho: conExistingFileMeta.tamanho,
          arquivo_partes: conExistingFileMeta.partes,
        }
      : {};

    const parsedValor = Number(String(conValor).replace(',', '.')) || 0;

    const record: ContratoUnidade = {
      id: contractId,
      numero_contrato: conNumeroContrato.trim() || undefined,
      categoria: conCategoria.trim() || undefined,
      nome_fantasia: conNomeFantasia.trim(),
      cnpj: effectiveCnpj,
      valor: Math.max(0, parsedValor),
      data_inicio: conDataInicio,
      data_fim: effectiveDataFim,
      prazo_indeterminado: conPrazoIndeterminado,
      situacao_contratual: conSituacao,
      objeto: conObjeto.trim() || undefined,
      contrato_mae_id: conMotherId || undefined,
      contrato_mae_rotulo: motherLabel,
      ordem_renovacao: conMotherId ? Math.max(2, conOrdemRenovacao) : 1,
      ...fileMeta,
      observacao: conObs.trim() || undefined,
      partner_id: conPartnerId || undefined,
      partner_nome: conPartnerId ? conPartnerNome.trim() || undefined : undefined,
    };

    const nextList = conEditId
      ? contratosList.map((item) => (item.id === conEditId ? record : item))
      : [record, ...contratosList];

    onUpdateDb(
      { ...db, contratos: nextList },
      isEdit
        ? 'Contrato atualizado com sucesso.'
        : conMotherId
        ? 'Renovação de contrato cadastrada com referência ao contrato mãe.'
        : 'Novo contrato cadastrado na unidade.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'contrato',
      record.id,
      `${isEdit ? 'Atualização' : 'Cadastro'} do contrato "${record.nome_fantasia}" (${record.cnpj}).`
    );
    if (conPreparedFile) {
      onAuditAction?.(
        'FILE_UPLOAD',
        'contrato_anexo',
        record.id,
        `Upload do arquivo "${conPreparedFile.fileName}" (${formatFileSizeBR(conPreparedFile.size)}) no contrato "${record.nome_fantasia}".`
      );
    }
    resetContratoForm();
  };

  const handleDownloadAdminContrato = async (contrato: ContratoUnidade) => {
    if (!canDownload) return;
    setConFileError(null);
    setConDownloadingId(contrato.id);
    try {
      await downloadContractFile(db.id, contrato);
      onAuditAction?.(
        'FILE_DOWNLOAD',
        'contrato_anexo',
        contrato.id,
        `Download administrativo do arquivo "${contrato.arquivo_nome}" (${contrato.nome_fantasia}).`
      );
    } catch (err) {
      setConFileError(
        err instanceof Error ? err.message : 'Falha ao baixar arquivo do contrato.'
      );
    } finally {
      setConDownloadingId(null);
    }
  };

  const handleExportAdminContractsPdf = async () => {
    if (!canDownload) return;
    setConExportingPdf(true);
    setConFileError(null);
    const scopeLabel =
      conViewFilter === 'ativos'
        ? 'Ativos'
        : conViewFilter === 'inativos'
        ? 'Inativos / Encerrados'
        : 'Todos';
    try {
      await generateContractsPdfReport({
        unidadeNome: db.unidade.nome,
        gestoraNome: db.unidade.gestora,
        municipio: db.unidade.municipio,
        contratos: contratosList,
        sazonalidades: db.sazonalidades,
        scopeMode: conViewFilter,
      });
      onAuditAction?.(
        'FILE_DOWNLOAD',
        'relatorio_contratos_pdf',
        db.id,
        `Exportação administrativa do Relatório PDF de Contratos (${scopeLabel}) da unidade ${db.unidade.nome}.`
      );
    } catch {
      setConFileError('Erro ao gerar o relatório PDF de contratos.');
    } finally {
      setConExportingPdf(false);
    }
  };

  // --- Handlers: Sazonalidades ---
  const handleSaveSazonalidade = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canGoals || !sazNome.trim() || !sazInicio || !sazFim) return;
    const isEdit = Boolean(sazEditId);
    const record: Sazonalidade = {
      id: sazEditId || generateId('saz'),
      nome: sazNome.trim(),
      data_inicio: sazInicio,
      data_fim: sazFim,
      descricao: sazDesc.trim(),
      cor_destaque: sazCor || '#0D9488',
    };
    const nextList = sazEditId
      ? db.sazonalidades.map((s) => (s.id === sazEditId ? record : s))
      : [...db.sazonalidades, record];

    onUpdateDb(
      { ...db, sazonalidades: nextList },
      isEdit ? 'Sazonalidade atualizada.' : 'Período sazonal cadastrado.'
    );
    onAuditAction?.(
      isEdit ? 'RECORD_UPDATED' : 'RECORD_CREATED',
      'sazonalidade',
      record.id,
      `${isEdit ? 'Atualização' : 'Inclusão'} do período sazonal "${record.nome}".`
    );
    setSazEditId(null);
    setSazNome('');
    setSazDesc('');
  };

  // --- Handlers: Clear Base / Zero Data ---
  const handleClearBase = () => {
    if (!canDelete || (!isMaster && !canGoals)) return;
    const empty = clearDatabaseToEmpty(true, db);
    onUpdateDb(
      empty,
      'Base zerada com sucesso. Todos os registros foram removidos para novo preenchimento.'
    );
    onAuditAction?.(
      'RECORD_DELETED',
      'unidade_base_completa',
      db.id,
      `Limpeza/zeramento completo dos registros operacionais da unidade ${db.unidade.nome}.`
    );
    setConfirmZeroOpen(false);
  };

  // --- Export / Import ---
  const triggerDownload = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportJSON = () => {
    if (!canDownload) return;
    const filename = `upa-base-${db.id}-${new Date().toISOString().slice(0, 10)}.json`;
    triggerDownload(
      JSON.stringify(db, null, 2),
      filename,
      'application/json;charset=utf-8'
    );
    onAuditAction?.(
      'FILE_DOWNLOAD',
      'backup_json',
      db.id,
      `Exportação de backup JSON completo da unidade ${db.unidade.nome}.`,
      { filename }
    );
  };

  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canUpload || (!isMaster && (!canGoals || !canContracts))) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as DashboardDatabase;
        if (!Array.isArray(parsed.indicadores_meta) || !Array.isArray(parsed.sazonalidades)) {
          throw new Error('Estrutura JSON inválida.');
        }
        onUpdateDb({ ...parsed, id: db.id }, 'Base JSON importada e aplicada com sucesso.');
        onAuditAction?.(
          'FILE_UPLOAD',
          'backup_json',
          db.id,
          `Importação de backup JSON (${file.name}) na unidade ${db.unidade.nome}.`
        );
      } catch {
        onUpdateDb(db, 'Erro ao ler JSON: arquivo inválido.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // --- Handlers: Unidades ---
  const resetUnitForm = () => {
    setUnitEditId(null);
    setUnitNome('');
    setUnitGestora('Hemera Gestão');
    setUnitInstitutionId('');
    setUnitPartnerId('');
    setUnitPartnerNome('');
    setUnitProjetoFase('em_operacao');
    setUnitProjetoTipo('gestao_unidade');
    setUnitOrigemRecurso('');
    setUnitValorEstimado('');
    setUnitDataPrevistaAssinatura('');
    setUnitMunicipio('');
    setUnitCompetencia('Dezembro / 2026');
    setUnitMetaOuvidoria('80');
    setUnitVigenciaModelo('');
    setUnitVigenciaInicio('');
    setUnitVigenciaFim('');
    setUnitVigenciaMesesCiclo('');
    setUnitVigenciaReajusteAnual(false);
    setUnitVigenciaProximoReajuste('');
    setUnitVigenciaAlertaDias('60');
    setUnitVigenciaStatus('ativo');
    setUnitVigenciaObs('');
    setUnitSaveError(null);
  };

  const applyVigenciaPreset = (
    modelo: ProjetoVigenciaModelo,
    meses: number,
    reajusteAnual: boolean
  ) => {
    setUnitVigenciaModelo(modelo);
    setUnitVigenciaMesesCiclo(String(meses));
    setUnitVigenciaReajusteAnual(reajusteAnual);
    if (unitVigenciaInicio && /^\d{4}-\d{2}-\d{2}$/.test(unitVigenciaInicio)) {
      const calcFim = addMonthsIso(unitVigenciaInicio, meses);
      if (calcFim) setUnitVigenciaFim(calcFim);
      if (reajusteAnual) {
        const calcReaj = addMonthsIso(unitVigenciaInicio, 12);
        if (calcReaj) setUnitVigenciaProximoReajuste(calcReaj);
      } else {
        setUnitVigenciaProximoReajuste('');
      }
    }
  };

  const buildUnitVigenciaPayload = (): Partial<DashboardDatabase['unidade']> => {
    const out: Partial<DashboardDatabase['unidade']> = {
      projeto_fase: unitProjetoFase,
      projeto_tipo: unitProjetoTipo,
    };
    if (unitPartnerId.trim()) {
      out.partner_id = unitPartnerId.trim();
      if (unitPartnerNome.trim()) {
        out.partner_nome = unitPartnerNome.trim().slice(0, 200);
      }
    }
    if (unitOrigemRecurso.trim()) {
      out.origem_recurso = unitOrigemRecurso.trim().slice(0, 240);
    }
    const parsedValorEstimado = Number(String(unitValorEstimado).replace(',', '.'));
    if (unitValorEstimado.trim() && Number.isFinite(parsedValorEstimado) && parsedValorEstimado >= 0) {
      out.valor_estimado_projeto = parsedValorEstimado;
    }
    if (
      unitDataPrevistaAssinatura &&
      /^\d{4}-\d{2}-\d{2}$/.test(unitDataPrevistaAssinatura)
    ) {
      out.data_prevista_assinatura = unitDataPrevistaAssinatura;
    }
    if (unitVigenciaModelo) out.vigencia_modelo = unitVigenciaModelo;
    if (unitVigenciaInicio && /^\d{4}-\d{2}-\d{2}$/.test(unitVigenciaInicio)) {
      out.vigencia_inicio = unitVigenciaInicio;
    }
    if (unitVigenciaFim && /^\d{4}-\d{2}-\d{2}$/.test(unitVigenciaFim)) {
      out.vigencia_fim = unitVigenciaFim;
    }
    const parsedMeses = Number(unitVigenciaMesesCiclo);
    if (unitVigenciaMesesCiclo.trim() && Number.isFinite(parsedMeses) && parsedMeses >= 1) {
      out.vigencia_meses_ciclo = Math.min(240, Math.round(parsedMeses));
    }
    if (unitVigenciaReajusteAnual || unitVigenciaModelo === '5_anos_direto_reajuste_anual') {
      out.vigencia_reajuste_anual = unitVigenciaReajusteAnual;
    }
    if (
      unitVigenciaProximoReajuste &&
      /^\d{4}-\d{2}-\d{2}$/.test(unitVigenciaProximoReajuste)
    ) {
      out.vigencia_proximo_reajuste = unitVigenciaProximoReajuste;
    }
    const parsedAlerta = Number(unitVigenciaAlertaDias);
    if (
      unitVigenciaAlertaDias.trim() &&
      Number.isFinite(parsedAlerta) &&
      parsedAlerta >= 0
    ) {
      out.vigencia_alerta_dias = Math.min(365, Math.round(parsedAlerta));
    }
    if (unitVigenciaStatus !== 'ativo' || unitVigenciaFim || unitVigenciaModelo) {
      out.vigencia_status = unitVigenciaStatus;
    }
    if (unitVigenciaObs.trim()) {
      out.vigencia_observacao = unitVigenciaObs.trim().slice(0, 500);
    }
    return out;
  };

  const unitVigenciaPreview = useMemo(
    () =>
      evaluateProjetoVigencia({
        nome: unitNome || 'Unidade',
        gestora: unitGestora || 'Gestora',
        municipio: unitMunicipio || 'SC',
        competencia_destaque: unitCompetencia || 'Atual',
        ...buildUnitVigenciaPayload(),
      }),
    [
      unitNome,
      unitGestora,
      unitMunicipio,
      unitCompetencia,
      unitVigenciaModelo,
      unitVigenciaInicio,
      unitVigenciaFim,
      unitVigenciaMesesCiclo,
      unitVigenciaReajusteAnual,
      unitVigenciaProximoReajuste,
      unitVigenciaAlertaDias,
      unitVigenciaStatus,
      unitVigenciaObs,
    ]
  );

  const handleSaveUnitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unitSaving) return;
    if (!unitNome.trim()) return;
    if (!unitEditId && !isMaster) return;
    if (unitEditId && !isMaster && !canGoals) return;

    setUnitSaveError(null);
    setUnitSaving(true);

    try {
      const vigenciaPayload = buildUnitVigenciaPayload();

      if (unitEditId) {
        const targetUnit = units.find((u) => u.id === unitEditId);
        if (!targetUnit) return;
        const unidadePayload: DashboardUnitDatabase['unidade'] = {
          nome: unitNome.trim(),
          gestora: unitGestora.trim() || 'Hemera Gestão',
          municipio: unitMunicipio.trim() || 'SC',
          competencia_destaque: unitCompetencia.trim() || 'Competência Atual',
          ...vigenciaPayload,
        };
        if (unitInstitutionId.trim()) {
          unidadePayload.institution_id = unitInstitutionId.trim();
        }
        const result = await onCreateUnit({
          ...targetUnit,
          unidade: unidadePayload,
          meta_ouvidoria_pct: Math.min(
            100,
            Math.max(1, Number(unitMetaOuvidoria) || 80)
          ),
        });
        if (!result.ok) {
          setUnitSaveError(
            result.error ||
              'Não foi possível salvar as alterações da unidade na nuvem. Tente novamente.'
          );
          return;
        }
        onAuditAction?.(
          'RECORD_UPDATED',
          'unidade',
          targetUnit.id,
          `Dados cadastrais da unidade "${unitNome.trim()}" atualizados.`
        );
        resetUnitForm();
        return;
      }

      let baseId = slugifyUnitId(unitNome);
      if (units.some((u) => u.id === baseId)) {
        baseId = `${baseId}-${Date.now().toString().slice(-4)}`;
      }
      const created = createNewUnitDatabase({
        id: baseId,
        nome: unitNome,
        gestora: unitGestora,
        institution_id: unitInstitutionId || undefined,
        municipio: unitMunicipio,
        competencia_destaque: unitCompetencia,
        meta_ouvidoria_pct: Math.min(100, Math.max(1, Number(unitMetaOuvidoria) || 80)),
        vigencia: vigenciaPayload,
      });
      const result = await onCreateUnit(created);
      if (!result.ok) {
        setUnitSaveError(
          result.error ||
            'Não foi possível gravar a nova unidade na nuvem. Verifique sua conexão e tente novamente.'
        );
        return;
      }
      onAuditAction?.(
        'RECORD_CREATED',
        'unidade',
        created.id,
        `Nova unidade criada: "${created.unidade.nome}" (${created.unidade.municipio}).`
      );
      resetUnitForm();
    } finally {
      setUnitSaving(false);
    }
  };

  const handleExportCSV = () => {
    if (!canDownload) return;
    const rows = db[csvTarget];
    if (!rows || rows.length === 0) {
      onUpdateDb(db, 'A tabela selecionada não possui registros para exportar.');
      return;
    }
    const headers = Object.keys(rows[0]);
    const csvLines = [
      headers.join(';'),
      ...rows.map((row) =>
        headers
          .map((h) => {
            const val = (row as unknown as Record<string, unknown>)[h];
            return escapeCSVField(Array.isArray(val) ? val.join(' | ') : val);
          })
          .join(';')
      ),
    ];
    triggerDownload(
      '\uFEFF' + csvLines.join('\n'),
      `${csvTarget}-${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8'
    );
    onAuditAction?.(
      'FILE_DOWNLOAD',
      `csv_${csvTarget}`,
      db.id,
      `Exportação CSV da tabela ${csvTarget} (${rows.length} linhas) da unidade ${db.unidade.nome}.`
    );
  };

  const handleImportCSV = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canUpload || !canGoals) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCSV(String(reader.result));
      if (parsed.length === 0) {
        onUpdateDb(db, 'Arquivo CSV vazio ou sem cabeçalho válido.');
        return;
      }
      if (csvTarget === 'indicadores_meta') {
        const imported: IndicadorMeta[] = parsed.map((r) => ({
          id: r.id || generateId('ind'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          modulo: (['resumo', 'mensal', 'educacao'].includes(r.modulo)
            ? r.modulo
            : 'resumo') as IndicadorMeta['modulo'],
          nome: r.nome || 'Indicador Importado',
          categoria: r.categoria || 'Geral',
          valor_realizado: Number(r.valor_realizado) || 0,
          meta: Number(r.meta) || 0,
          unidade: r.unidade || 'atendimentos',
          observacao: r.observacao || undefined,
        }));
        onUpdateDb(
          { ...db, indicadores_meta: [...imported, ...db.indicadores_meta] },
          `${imported.length} indicador(es) importado(s) via CSV.`
        );
      } else if (csvTarget === 'producao_especialidades') {
        const imported: ProducaoEspecialidade[] = parsed.map((r) => ({
          id: r.id || generateId('pe'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          tipo: (['assistencial', 'especialidade', 'diagnostico'].includes(r.tipo)
            ? r.tipo
            : 'especialidade') as ProducaoEspecialidade['tipo'],
          servico: r.servico || 'Serviço Importado',
          realizados: Number(r.realizados || r.volume_total) || 0,
          meta: Number(r.meta || r.meta_mensal) || 0,
          vagas_ofertadas: Number(r.vagas_ofertadas) || 0,
          agendados: Number(r.agendados) || 0,
          observacao: r.observacao || undefined,
        }));
        onUpdateDb(
          { ...db, producao_especialidades: [...imported, ...db.producao_especialidades] },
          `${imported.length} registro(s) importado(s) via CSV.`
        );
      } else if (csvTarget === 'producao_medica') {
        const imported: ProducaoMedica[] = parsed.map((r) => ({
          id: r.id || generateId('pm'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          especialidade: r.especialidade || 'Clínica Médica',
          nome_profissional: r.nome_profissional || 'Profissional',
          quantidade_realizada: Number(r.quantidade_realizada) || 0,
          meta_referencia: Number(r.meta_referencia) || 0,
          detalhamento: r.detalhamento || 'Importado via CSV',
        }));
        onUpdateDb(
          { ...db, producao_medica: [...imported, ...db.producao_medica] },
          `${imported.length} registro(s) médicos importado(s) via CSV.`
        );
      } else if (csvTarget === 'ouvidoria') {
        const imported: OuvidoriaRegistro[] = parsed.map((r) => ({
          id: r.id || generateId('ouv'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          muito_satisfatorio: Number(r.muito_satisfatorio) || 0,
          satisfatorio: Number(r.satisfatorio) || 0,
          regular: Number(r.regular) || 0,
          ruim: Number(r.ruim) || 0,
          criticas_recorrentes: (r.criticas_recorrentes || '')
            .split('|')
            .map((x) => x.trim())
            .filter(Boolean),
          pontos_elogiados: (r.pontos_elogiados || '')
            .split('|')
            .map((x) => x.trim())
            .filter(Boolean),
          analise: r.analise || undefined,
        }));
        onUpdateDb(
          { ...db, ouvidoria: [...imported, ...db.ouvidoria] },
          `${imported.length} registro(s) de ouvidoria importado(s) via CSV.`
        );
      } else {
        const imported: AlertaEncaminhamento[] = parsed.map((r) => ({
          id: r.id || generateId('al'),
          data_referencia: deriveTemporalFields(r.data_referencia || '2026-10-31').data_referencia,
          prioridade: (['critica', 'alta', 'moderada', 'informativa'].includes(r.prioridade)
            ? r.prioridade
            : 'moderada') as PrioridadeAlerta,
          titulo: r.titulo || 'Alerta Importado',
          descricao: r.descricao || '',
          responsavel: r.responsavel || 'Gerência',
          status_deliberacao: (['pendente', 'em_andamento', 'deliberado', 'resolvido'].includes(
            r.status_deliberacao
          )
            ? r.status_deliberacao
            : 'pendente') as StatusDeliberacao,
        }));
        onUpdateDb(
          { ...db, alertas_encaminhamentos: [...imported, ...db.alertas_encaminhamentos] },
          `${imported.length} alerta(s) importado(s) via CSV.`
        );
      }
      onAuditAction?.(
        'FILE_UPLOAD',
        `csv_${csvTarget}`,
        db.id,
        `Importação CSV (${file.name}, ${parsed.length} linhas) em ${csvTarget} da unidade ${db.unidade.nome}.`
      );
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      {/* Header Banner with Cloud Sync, Clear Base & Lock Buttons */}
      <div className="rounded-xl border border-[#1e3a8a]/25 border-t-4 border-t-[#1e3a8a] bg-gradient-to-b from-[#eef2fb]/90 to-white p-5 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1e3a8a]">
              Módulo Operação e Lançamentos
            </p>
            <h2 className="mt-0.5 font-display text-xl font-bold text-slate-900">
              Administração da Base e Variáveis Primárias
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Informe apenas a data e os valores brutos. Todas as alterações autenticadas por{' '}
              <span className="font-mono font-semibold text-slate-800">
                {userEmail || 'administrador'}
              </span>{' '}
              são gravadas no Firebase Firestore.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canDelete && (isMaster || canGoals) && (
              <button
                type="button"
                onClick={() => setConfirmZeroOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Eraser className="h-3.5 w-3.5" />
                Limpar Base / Zerar Dados
              </button>
            )}
            <button
              type="button"
              onClick={onLockAdmin}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" />
              Voltar ao Painel de Consulta
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <label
              htmlFor="admin-active-unit-select"
              className="text-xs font-semibold text-slate-700"
            >
              Unidade em edição:
            </label>
            <select
              id="admin-active-unit-select"
              value={db.id}
              onChange={(e) => onSelectAdminUnit(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-900"
            >
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.unidade.nome} ({u.unidade.municipio})
                </option>
              ))}
            </select>
          </div>
          {(isMaster || canGoals) && (
            <button
              type="button"
              onClick={() => setActiveTab('unidades')}
              className="inline-flex h-8 items-center gap-1.5 self-start rounded-lg border border-[#1e3a8a]/25 bg-white px-3 text-xs font-semibold text-[#1e3a8a] hover:bg-[#eef2fb] cursor-pointer sm:self-auto"
            >
              <Building2 className="h-3.5 w-3.5" />
              {isMaster ? 'Gerenciar / Nova Unidade' : 'Dados da Unidade'}
            </button>
          )}
        </div>

        {!cloudInitialized && isMaster && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs">
            <div className="text-amber-900">
              <strong>Base inicial ainda não publicada na nuvem:</strong> os dados estão salvos apenas localmente no momento. Clique ao lado para gravar todas as unidades no Firebase Firestore e liberar para qualquer dispositivo.
            </div>
            <button
              type="button"
              disabled={isSyncingCloud}
              onClick={() => void onPublishCurrentToCloud()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-3.5 font-semibold text-white hover:bg-[#0B3A47] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              {isSyncingCloud ? 'Publicando...' : 'Publicar Base na Nuvem'}
            </button>
          </div>
        )}

        {confirmZeroOpen && canDelete && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50/70 px-4 py-3 text-xs">
            <span className="font-medium text-red-900">
              Confirmar exclusão de todos os registros atuais (indicadores, produção, médica, ouvidoria e alertas) para começar do zero?
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleClearBase}
                className="h-8 rounded-lg bg-red-600 px-3 font-semibold text-white hover:bg-red-700 cursor-pointer"
              >
                Sim, zerar tudo agora
              </button>
              <button
                type="button"
                onClick={() => setConfirmZeroOpen(false)}
                className="h-8 rounded-lg border border-slate-300 bg-white px-3 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Topic Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#1e3a8a]/20 bg-white p-2">
        {visibleTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'bg-[#1e3a8a] text-white'
                : 'text-slate-600 hover:bg-[#eef2fb] hover:text-[#1e3a8a]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 0: Unidades */}
      {activeTab === 'unidades' && (
        <div className="space-y-6">
          {(isMaster || unitEditId) ? (
            <form
              onSubmit={(e) => void handleSaveUnitForm(e)}
              className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-[#0F4C5C]" />
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    {unitEditId ? 'Editar Unidade Cadastrada' : 'Cadastrar Nova Unidade de Saúde'}
                  </h3>
                </div>
                <span className="text-xs text-slate-500">
                  Cada unidade mantém indicadores, gráficos e PDFs independentes.
                </span>
              </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Nome da Unidade
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex.: UPA 24h Norte / Policlínica"
                  value={unitNome}
                  onChange={(e) => setUnitNome(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Instituição Gestora / Contrato
                </label>
                {registeredInstitutions.length > 0 ? (
                  <div className="space-y-1.5">
                    <select
                      value={unitInstitutionId}
                      onChange={(e) => {
                        const selectedId = e.target.value;
                        setUnitInstitutionId(selectedId);
                        if (selectedId) {
                          const found = registeredInstitutions.find((i) => i.id === selectedId);
                          if (found) setUnitGestora(found.nome_fantasia);
                        }
                      }}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                    >
                      <option value="">Outra / não vinculada (texto livre)</option>
                      {registeredInstitutions.map((inst) => (
                        <option key={inst.id} value={inst.id}>
                          {inst.nome_fantasia} ({inst.cnpj})
                          {inst.status === 'inativo' ? ' — Inativa' : ''}
                        </option>
                      ))}
                    </select>
                    {!unitInstitutionId && (
                      <input
                        type="text"
                        required
                        placeholder="Informe o nome da entidade gestora"
                        value={unitGestora}
                        onChange={(e) => setUnitGestora(e.target.value)}
                        className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                      />
                    )}
                  </div>
                ) : (
                  <input
                    type="text"
                    required
                    value={unitGestora}
                    onChange={(e) => setUnitGestora(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Município / UF
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex.: Balneário Barra do Sul - SC"
                  value={unitMunicipio}
                  onChange={(e) => setUnitMunicipio(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">
                  Competência em Destaque
                </label>
                <input
                  type="text"
                  value={unitCompetencia}
                  onChange={(e) => setUnitCompetencia(e.target.value)}
                  placeholder="Ex.: Outubro / Novembro 2026"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Meta Satisfação Ouvidoria (%)
                </label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={unitMetaOuvidoria}
                  onChange={(e) => setUnitMetaOuvidoria(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900"
                />
              </div>
            </div>

            {/* Classificação do Projeto: Prospect / Em Operação / Verba Parlamentar / Parceiro */}
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3.5">
              <div>
                <h4 className="text-xs font-bold text-slate-900">
                  Classificação do Projeto / Estágio e Vínculo com Parceiro
                </h4>
                <p className="text-[11px] text-slate-500">
                  Permite cadastrar unidades em fase de Prospect (proposta enviada aguardando contrato) ou projetos de curto prazo como Verba Parlamentar / Emendas, mantendo métricas, metas e contratos independentes.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Fase / Estágio
                  </label>
                  <select
                    value={unitProjetoFase}
                    onChange={(e) => setUnitProjetoFase(e.target.value as ProjetoFase)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    {PROJETO_FASES.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Tipo de Projeto
                  </label>
                  <select
                    value={unitProjetoTipo}
                    onChange={(e) => {
                      const nextTipo = e.target.value as ProjetoTipo;
                      setUnitProjetoTipo(nextTipo);
                      if (nextTipo === 'verba_parlamentar' && !unitVigenciaModelo) {
                        setUnitVigenciaModelo('prazo_determinado');
                        if (!unitVigenciaMesesCiclo) setUnitVigenciaMesesCiclo('6');
                      }
                    }}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    {PROJETO_TIPOS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Cliente / Parceiro vinculado (opcional)
                  </label>
                  <select
                    value={unitPartnerId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setUnitPartnerId(nextId);
                      if (!nextId) {
                        setUnitPartnerNome('');
                        return;
                      }
                      const found = registeredPartners.find((p) => p.id === nextId);
                      if (found) setUnitPartnerNome(found.nome_fantasia);
                    }}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    <option value="">Sem vínculo direto com parceiro</option>
                    {registeredPartners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nome_fantasia}
                        {p.cnpj ? ` (${p.cnpj})` : ''}
                      </option>
                    ))}
                    {unitPartnerId &&
                      !registeredPartners.some((p) => p.id === unitPartnerId) && (
                        <option value={unitPartnerId}>
                          {unitPartnerNome || unitPartnerId} (vinculado)
                        </option>
                      )}
                  </select>
                </div>

                <div className="sm:col-span-2 lg:col-span-1">
                  <label className="block text-xs font-medium text-slate-700">
                    {unitProjetoTipo === 'verba_parlamentar'
                      ? 'Origem da Verba / Nº da Emenda (opcional)'
                      : 'Origem do Recurso / Referência (opcional)'}
                  </label>
                  <input
                    type="text"
                    maxLength={240}
                    placeholder={
                      unitProjetoTipo === 'verba_parlamentar'
                        ? 'Ex.: Emenda Dep. Fulano · Portaria MS nº 123/2026'
                        : 'Ex.: Chamamento Público 04/2026 ou Proposta Comercial'
                    }
                    value={unitOrigemRecurso}
                    onChange={(e) => setUnitOrigemRecurso(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    {unitProjetoTipo === 'verba_parlamentar'
                      ? 'Valor da Verba / Projeto (R$ · opcional)'
                      : 'Valor Previsto da Proposta / Projeto (R$ · opcional)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={unitValorEstimado}
                    onChange={(e) => setUnitValorEstimado(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    {unitProjetoFase === 'prospect'
                      ? 'Previsão de Assinatura / Retorno (opcional)'
                      : 'Previsão de Liberação / Início (opcional)'}
                  </label>
                  <input
                    type="date"
                    value={unitDataPrevistaAssinatura}
                    onChange={(e) => setUnitDataPrevistaAssinatura(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>
            </div>

            {/* Vigência do Projeto / Contrato de Gestão */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2">
                  <CalendarRange className="mt-0.5 h-4 w-4 shrink-0 text-[#0F4C5C]" />
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">
                      Vigência do Projeto / Contrato de Gestão
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Baliza todo o contexto da unidade (renovação anual, 5 anos, 6 meses e alerta de contratos que ultrapassem a data do projeto).
                    </p>
                  </div>
                </div>
                {unitVigenciaPreview.configured && (
                  <div
                    className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-[11px] font-semibold shrink-0 ${
                      unitVigenciaPreview.level === 'verde'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : unitVigenciaPreview.level === 'amarelo'
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : unitVigenciaPreview.level === 'vermelho'
                        ? 'border-red-200 bg-red-50 text-red-800'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        unitVigenciaPreview.level === 'verde'
                          ? 'bg-emerald-500'
                          : unitVigenciaPreview.level === 'amarelo'
                          ? 'bg-amber-500'
                          : unitVigenciaPreview.level === 'vermelho'
                          ? 'bg-red-500'
                          : 'bg-slate-400'
                      }`}
                    />
                    <span>{unitVigenciaPreview.label}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">
                  Atalhos rápidos:
                </span>
                <button
                  type="button"
                  onClick={() => applyVigenciaPreset('prazo_determinado', 3, false)}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F4C5C]/40 hover:text-[#0F4C5C] cursor-pointer"
                >
                  3 meses
                </button>
                <button
                  type="button"
                  onClick={() => applyVigenciaPreset('prazo_determinado', 6, false)}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F4C5C]/40 hover:text-[#0F4C5C] cursor-pointer"
                >
                  6 meses
                </button>
                <button
                  type="button"
                  onClick={() => applyVigenciaPreset('prazo_determinado', 12, false)}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F4C5C]/40 hover:text-[#0F4C5C] cursor-pointer"
                >
                  12 meses
                </button>
                <button
                  type="button"
                  onClick={() => applyVigenciaPreset('5_anos_renovavel_anual', 60, false)}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F4C5C]/40 hover:text-[#0F4C5C] cursor-pointer"
                >
                  5 anos renovável anual
                </button>
                <button
                  type="button"
                  onClick={() => applyVigenciaPreset('5_anos_direto_reajuste_anual', 60, true)}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0F4C5C]/40 hover:text-[#0F4C5C] cursor-pointer"
                >
                  5 anos direto c/ reajuste anual
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Modelo de Vigência
                  </label>
                  <select
                    value={unitVigenciaModelo}
                    onChange={(e) => {
                      const val = e.target.value as ProjetoVigenciaModelo | '';
                      setUnitVigenciaModelo(val);
                      if (val === '5_anos_direto_reajuste_anual') {
                        setUnitVigenciaReajusteAnual(true);
                        if (!unitVigenciaMesesCiclo) setUnitVigenciaMesesCiclo('60');
                      } else if (val === '5_anos_renovavel_anual') {
                        if (!unitVigenciaMesesCiclo) setUnitVigenciaMesesCiclo('60');
                      }
                    }}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    <option value="">Não definido</option>
                    {PROJETO_VIGENCIA_MODELOS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Duração / Horizonte (meses)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="240"
                    placeholder="Ex.: 6, 12, 60"
                    value={unitVigenciaMesesCiclo}
                    onChange={(e) => setUnitVigenciaMesesCiclo(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Situação do Projeto
                  </label>
                  <select
                    value={unitVigenciaStatus}
                    onChange={(e) => setUnitVigenciaStatus(e.target.value as ProjetoVigenciaStatus)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    <option value="ativo">Em vigência (semáforo automático)</option>
                    <option value="renovado">Renovado (em vigência)</option>
                    <option value="encerrado">Projeto encerrado</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Início do Projeto
                  </label>
                  <input
                    type="date"
                    value={unitVigenciaInicio}
                    onChange={(e) => setUnitVigenciaInicio(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Término da Vigência Atual
                  </label>
                  <input
                    type="date"
                    value={unitVigenciaFim}
                    onChange={(e) => setUnitVigenciaFim(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Alerta antes do fim (dias)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="365"
                    value={unitVigenciaAlertaDias}
                    onChange={(e) => setUnitVigenciaAlertaDias(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Próximo Reajuste / Renovação
                  </label>
                  <input
                    type="date"
                    value={unitVigenciaProximoReajuste}
                    onChange={(e) => setUnitVigenciaProximoReajuste(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-center">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={unitVigenciaReajusteAnual}
                    onChange={(e) => setUnitVigenciaReajusteAnual(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#0F4C5C]"
                  />
                  Prevê reajuste anual
                </label>
                <div className="sm:col-span-2">
                  <input
                    type="text"
                    maxLength={500}
                    placeholder="Observação contratual (opcional — ex.: Renovável por aditivo até 60 meses, índice IPCA)"
                    value={unitVigenciaObs}
                    onChange={(e) => setUnitVigenciaObs(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  />
                </div>
              </div>
            </div>

              {unitSaveError && (
                <div
                  role="alert"
                  className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <div>
                    <strong className="font-semibold">A unidade ainda não foi salva na nuvem: </strong>
                    <span>{unitSaveError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUnitSaveError(null)}
                    className="shrink-0 text-red-600 hover:text-red-900 cursor-pointer"
                    aria-label="Fechar aviso"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                {unitEditId && (
                  <button
                    type="button"
                    disabled={unitSaving || isSyncingCloud}
                    onClick={resetUnitForm}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                  >
                    Cancelar edição
                  </button>
                )}
                <button
                  type="submit"
                  disabled={unitSaving || isSyncingCloud}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] disabled:opacity-60 cursor-pointer"
                >
                  {unitSaving || isSyncingCloud ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      Salvando na nuvem...
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      {unitEditId ? 'Atualizar Unidade' : 'Criar Unidade e Selecionar'}
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-5 text-xs text-slate-600">
              A criação e exclusão de novas unidades é restrita ao Master Admin. Utilize os botões de edição abaixo para atualizar os dados cadastrais da unidade autorizada.
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-4 py-3">Unidade</th>
                  <th className="px-4 py-3">Gestora</th>
                  <th className="px-4 py-3">Município</th>
                  <th className="px-4 py-3">Vigência do Projeto</th>
                  <th className="px-4 py-3 text-right">Registros</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {units.map((u) => {
                  const total =
                    u.indicadores_meta.length +
                    u.producao_especialidades.length +
                    u.producao_medica.length +
                    u.ouvidoria.length;
                  const isSelected = u.id === db.id;
                  const vig = evaluateProjetoVigencia(u.unidade);
                  const vigDot =
                    vig.level === 'verde'
                      ? 'bg-emerald-500'
                      : vig.level === 'amarelo'
                      ? 'bg-amber-500'
                      : vig.level === 'vermelho'
                      ? 'bg-red-500'
                      : 'bg-slate-300';
                  const vigText =
                    vig.level === 'verde'
                      ? 'text-emerald-700'
                      : vig.level === 'amarelo'
                      ? 'text-amber-700'
                      : vig.level === 'vermelho'
                      ? 'text-red-700'
                      : 'text-slate-500';

                  return (
                    <tr
                      key={u.id}
                      className={isSelected ? 'bg-teal-50/40' : 'hover:bg-slate-50'}
                    >
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        <div>
                          {u.unidade.nome}
                          {isSelected && (
                            <span className="ml-2 text-[11px] font-medium text-[#0F4C5C]">
                              (Em edição)
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 font-normal">
                          {u.unidade.projeto_fase && u.unidade.projeto_fase !== 'em_operacao' && (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                u.unidade.projeto_fase === 'prospect'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : u.unidade.projeto_fase === 'implantacao'
                                  ? 'border-sky-200 bg-sky-50 text-[#00609e]'
                                  : 'border-slate-200 bg-slate-100 text-slate-600'
                              }`}
                            >
                              {getProjetoFaseLabel(u.unidade.projeto_fase, true)}
                            </span>
                          )}
                          {u.unidade.projeto_tipo && u.unidade.projeto_tipo !== 'gestao_unidade' && (
                            <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0F4C5C]">
                              {getProjetoTipoLabel(u.unidade.projeto_tipo, true)}
                            </span>
                          )}
                          {u.unidade.valor_estimado_projeto != null &&
                            u.unidade.valor_estimado_projeto > 0 && (
                              <span className="font-mono text-[10px] text-slate-500">
                                {formatCurrencyBR(u.unidade.valor_estimado_projeto)}
                              </span>
                            )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <div>{u.unidade.gestora}</div>
                        {u.unidade.institution_id && (
                          <div className="text-[10px] font-semibold text-emerald-700">
                            Instituição vinculada
                          </div>
                        )}
                        {u.unidade.partner_nome && (
                          <div className="text-[10px] font-semibold text-[#0F4C5C]">
                            Parceiro: {u.unidade.partner_nome}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{u.unidade.municipio}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {vig.configured ? (
                          <div>
                            <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${vigText}`}>
                              <span className={`h-2 w-2 rounded-full ${vigDot}`} />
                              {vig.label}
                            </span>
                            <div className="mt-0.5 text-[10px] text-slate-500">
                              {vig.modeloLabel}
                              {u.unidade.vigencia_proximo_reajuste
                                ? ` · Reaj./Renov.: ${formatDateBR(u.unidade.vigencia_proximo_reajuste)}`
                                : ''}
                            </div>
                          </div>
                        ) : u.unidade.data_prevista_assinatura ? (
                          <div className="text-[11px] text-amber-800 font-medium">
                            Prev.: {formatDateBR(u.unidade.data_prevista_assinatura)}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">Não definida</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        {formatNumberBR(total)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {!isSelected && (
                          <button
                            type="button"
                            onClick={() => onSelectAdminUnit(u.id)}
                            className="mr-3 font-semibold text-[#0F4C5C] hover:underline cursor-pointer"
                          >
                            Selecionar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setUnitEditId(u.id);
                            setUnitNome(u.unidade.nome);
                            setUnitGestora(u.unidade.gestora);
                            setUnitInstitutionId(u.unidade.institution_id || '');
                            setUnitPartnerId(u.unidade.partner_id || '');
                            setUnitPartnerNome(u.unidade.partner_nome || '');
                            setUnitProjetoFase(u.unidade.projeto_fase || 'em_operacao');
                            setUnitProjetoTipo(u.unidade.projeto_tipo || 'gestao_unidade');
                            setUnitOrigemRecurso(u.unidade.origem_recurso || '');
                            setUnitValorEstimado(
                              u.unidade.valor_estimado_projeto != null
                                ? String(u.unidade.valor_estimado_projeto)
                                : ''
                            );
                            setUnitDataPrevistaAssinatura(u.unidade.data_prevista_assinatura || '');
                            setUnitMunicipio(u.unidade.municipio);
                            setUnitCompetencia(u.unidade.competencia_destaque);
                            setUnitMetaOuvidoria(String(u.meta_ouvidoria_pct));
                            setUnitVigenciaModelo(u.unidade.vigencia_modelo || '');
                            setUnitVigenciaInicio(u.unidade.vigencia_inicio || '');
                            setUnitVigenciaFim(u.unidade.vigencia_fim || '');
                            setUnitVigenciaMesesCiclo(
                              u.unidade.vigencia_meses_ciclo != null
                                ? String(u.unidade.vigencia_meses_ciclo)
                                : ''
                            );
                            setUnitVigenciaReajusteAnual(Boolean(u.unidade.vigencia_reajuste_anual));
                            setUnitVigenciaProximoReajuste(u.unidade.vigencia_proximo_reajuste || '');
                            setUnitVigenciaAlertaDias(
                              u.unidade.vigencia_alerta_dias != null
                                ? String(u.unidade.vigencia_alerta_dias)
                                : '60'
                            );
                            setUnitVigenciaStatus(u.unidade.vigencia_status || 'ativo');
                            setUnitVigenciaObs(u.unidade.vigencia_observacao || '');
                          }}
                          className="mr-2 text-slate-500 hover:text-teal-700 cursor-pointer"
                          title="Editar dados e vigência da unidade"
                        >
                          <Edit3 className="inline h-3.5 w-3.5" />
                        </button>
                        {isMaster && units.length > 1 && (
                          confirmDeleteUnitId === u.id ? (
                            <span className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  void onDeleteUnit(u.id);
                                  onAuditAction?.(
                                    'RECORD_DELETED',
                                    'unidade',
                                    u.id,
                                    `Unidade "${u.unidade.nome}" excluída permanentemente.`
                                  );
                                  setConfirmDeleteUnitId(null);
                                }}
                                className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white cursor-pointer"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUnitId(null)}
                                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-700 cursor-pointer"
                              >
                                Cancelar
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUnitId(u.id)}
                              className="text-slate-500 hover:text-red-600 cursor-pointer"
                              title="Excluir unidade"
                            >
                              <Trash2 className="inline h-3.5 w-3.5" />
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 1: Indicadores de Meta (Somente Data + Números Brutos) */}
      {activeTab === 'indicadores_meta' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveIndicador}
            className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {indEditId ? 'Editar Indicador' : 'Novo Indicador (Variáveis Primárias)'}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {canGoals && (
                  <button
                    type="button"
                    onClick={() => setShowIndCatalogManager((prev) => !prev)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                      showIndCatalogManager
                        ? 'border-[#0F4C5C] bg-[#0F4C5C] text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                    Combos da Unidade ({unitCatalogoIndicadores.length})
                  </button>
                )}
                <TemporalAutoBadge dataRef={indDataRef} sazonalidades={db.sazonalidades} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Data</label>
                <input
                  type="date"
                  required
                  value={indDataRef}
                  onChange={(e) => setIndDataRef(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Módulo</label>
                <select
                  value={indModulo}
                  onChange={(e) => setIndModulo(e.target.value as IndicadorMeta['modulo'])}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                >
                  <option value="resumo">Resumo Executivo</option>
                  <option value="mensal">Visão Geral / Mensal</option>
                  <option value="educacao">Educação Permanente</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Categoria</label>
                <input
                  type="text"
                  value={indCategoria}
                  onChange={(e) => setIndCategoria(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div className="lg:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Nome do Indicador
                  </label>
                  {indNomeCustomMode && (
                    <button
                      type="button"
                      onClick={() => setIndNomeCustomMode(false)}
                      className="text-[11px] font-medium text-[#0F4C5C] hover:underline cursor-pointer"
                    >
                      Voltar ao combo
                    </button>
                  )}
                </div>
                {indNomeCustomMode ? (
                  <input
                    type="text"
                    required
                    placeholder="Ex.: Atendimentos UPA 24h (salva no combo)"
                    value={indNome}
                    onChange={(e) => setIndNome(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-[#0F4C5C] bg-teal-50/30 px-2.5 text-xs text-slate-900"
                  />
                ) : (
                  <select
                    required
                    value={indNome}
                    onChange={(e) => handleSelectIndicadorCombo(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    <option value="">Selecione o indicador da unidade...</option>
                    {indicadorComboOptions.map((opt) => (
                      <option key={opt.id} value={opt.nome}>
                        {opt.nome}
                      </option>
                    ))}
                    <option value={NEW_COMBO_OPTION}>
                      + Cadastrar novo indicador nesta unidade...
                    </option>
                  </select>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Realizado (bruto)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={indRealizado}
                  onChange={(e) => setIndRealizado(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Meta (bruto)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={indMeta}
                  onChange={(e) => setIndMeta(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">Unidade</label>
                  {indUnidadeCustomMode && (
                    <button
                      type="button"
                      onClick={() => setIndUnidadeCustomMode(false)}
                      className="text-[11px] font-medium text-[#0F4C5C] hover:underline cursor-pointer"
                    >
                      Combo
                    </button>
                  )}
                </div>
                {indUnidadeCustomMode ? (
                  <input
                    type="text"
                    required
                    value={indUnidade}
                    onChange={(e) => setIndUnidade(e.target.value)}
                    placeholder="Ex.: exames"
                    className="mt-1 h-9 w-full rounded-lg border border-[#0F4C5C] bg-teal-50/30 px-2.5 text-xs text-slate-900"
                  />
                ) : (
                  <select
                    required
                    value={indUnidade}
                    onChange={(e) => handleSelectUnidadeCombo(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  >
                    <option value="">Selecione...</option>
                    {unidadeMedidaComboOptions.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                    <option value={NEW_COMBO_OPTION}>+ Nova unidade...</option>
                  </select>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Observação</label>
              <input
                type="text"
                value={indObs}
                onChange={(e) => setIndObs(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <div className="text-xs text-slate-600 tabular-nums">
                Cálculo automático:{' '}
                <strong className="font-mono text-slate-900">
                  {indCalcPreview.atingimento_pct}%
                </strong>{' '}
                · Diferença:{' '}
                <strong className="font-mono text-slate-900">
                  {formatDiffBR(indCalcPreview.diferenca)}
                </strong>{' '}
                · Alerta:{' '}
                <strong
                  className={
                    indCalcPreview.status === 'acima_da_meta'
                      ? 'text-teal-700'
                      : indCalcPreview.status === 'atencao'
                      ? 'text-amber-700'
                      : 'text-red-700'
                  }
                >
                  {indCalcPreview.status === 'acima_da_meta'
                    ? 'Acima da meta'
                    : indCalcPreview.status === 'atencao'
                    ? 'Atenção'
                    : 'Crítico'}
                </strong>
              </div>
              <div className="flex items-center gap-2">
                {indEditId && (
                  <button
                    type="button"
                    onClick={resetIndForm}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar edição
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {indEditId ? 'Atualizar Indicador' : 'Adicionar Indicador'}
                </button>
              </div>
            </div>
          </form>

          {showIndCatalogManager && canGoals && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h4 className="font-display text-sm font-semibold text-slate-900">
                    Combos Pré-cadastrados — {db.unidade.nome}
                  </h4>
                  <p className="text-xs text-slate-500">
                    Ao escolher um indicador no combo acima, a unidade, o módulo e a categoria são preenchidos automaticamente.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {unpersistedIndicadoresCount > 0 && (
                    <button
                      type="button"
                      onClick={handleImportExistingIntoCatalog}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 text-xs font-medium text-teal-800 hover:bg-teal-100 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Importar dos lançamentos ({unpersistedIndicadoresCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowIndCatalogManager(false)}
                    className="inline-flex h-8 items-center rounded-lg border border-slate-200 px-2.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    Fechar
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <div className="lg:col-span-2 space-y-4">
                  <form
                    onSubmit={handleSaveCatalogItem}
                    className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-2 lg:grid-cols-6"
                  >
                    <div className="sm:col-span-2 lg:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-700">
                        Nome do Indicador
                      </label>
                      <input
                        type="text"
                        required
                        value={catNome}
                        onChange={(e) => setCatNome(e.target.value)}
                        placeholder="Ex.: Atendimentos UPA 24h"
                        className="mt-1 h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700">
                        Unidade
                      </label>
                      <input
                        type="text"
                        required
                        value={catUnidade}
                        onChange={(e) => setCatUnidade(e.target.value)}
                        placeholder="atendimentos"
                        className="mt-1 h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700">
                        Módulo padrão
                      </label>
                      <select
                        value={catModulo}
                        onChange={(e) => setCatModulo(e.target.value as IndicadorMeta['modulo'])}
                        className="mt-1 h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900"
                      >
                        <option value="resumo">Resumo</option>
                        <option value="mensal">Mensal</option>
                        <option value="educacao">Educação</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700">
                        Meta padrão
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={catMetaPadrao}
                        onChange={(e) => setCatMetaPadrao(e.target.value)}
                        placeholder="Opcional"
                        className="mt-1 h-8 w-full rounded-md border border-slate-300 bg-white px-2 font-mono text-xs text-slate-900"
                      />
                    </div>
                    <div className="flex items-end gap-1.5">
                      <button
                        type="submit"
                        className="inline-flex h-8 flex-1 items-center justify-center rounded-md bg-[#0F4C5C] px-3 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
                      >
                        {catEditId ? 'Salvar' : 'Adicionar'}
                      </button>
                      {catEditId && (
                        <button
                          type="button"
                          onClick={resetCatForm}
                          className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </form>

                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                          <th className="px-3 py-2">Indicador</th>
                          <th className="px-3 py-2">Unidade</th>
                          <th className="px-3 py-2">Módulo</th>
                          <th className="px-3 py-2 text-right">Meta Padrão</th>
                          <th className="px-3 py-2 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {unitCatalogoIndicadores.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-3 py-5 text-center text-slate-500">
                              Nenhum indicador fixo salvo ainda. Adicione acima ou importe dos lançamentos existentes.
                            </td>
                          </tr>
                        ) : (
                          unitCatalogoIndicadores.map((item) => (
                            <tr key={item.id} className="hover:bg-slate-50">
                              <td className="px-3 py-2 font-medium text-slate-900">{item.nome}</td>
                              <td className="px-3 py-2 text-slate-700">{item.unidade}</td>
                              <td className="px-3 py-2 capitalize text-slate-600">
                                {item.modulo || '—'}
                              </td>
                              <td className="px-3 py-2 text-right font-mono text-slate-700">
                                {item.meta_padrao ? formatNumberBR(item.meta_padrao) : '—'}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCatEditId(item.id);
                                    setCatNome(item.nome);
                                    setCatUnidade(item.unidade);
                                    setCatModulo(item.modulo || 'resumo');
                                    setCatCategoria(item.categoria || 'Assistencial');
                                    setCatMetaPadrao(
                                      item.meta_padrao ? String(item.meta_padrao) : ''
                                    );
                                  }}
                                  className="mr-2 text-slate-500 hover:text-teal-700 cursor-pointer"
                                  title="Editar no combo"
                                >
                                  <Edit3 className="inline h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveCatalogItem(item.id)}
                                  className="text-slate-500 hover:text-red-600 cursor-pointer"
                                  title="Remover do combo"
                                >
                                  <Trash2 className="inline h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                  <h5 className="text-xs font-semibold text-slate-900">
                    Unidades de Medida da Unidade
                  </h5>
                  <form onSubmit={handleAddUnitMeasure} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={catNewUnitMeasure}
                      onChange={(e) => setCatNewUnitMeasure(e.target.value)}
                      placeholder="Ex.: atendimentos, exames"
                      className="h-8 flex-1 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-8 items-center rounded-md bg-[#0F4C5C] px-3 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
                    >
                      +
                    </button>
                  </form>
                  <div className="flex flex-wrap gap-1.5">
                    {unitCatalogoUnidadesMedida.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Nenhuma unidade personalizada salva ainda (usando sugestões padrão e lançamentos).
                      </p>
                    ) : (
                      unitCatalogoUnidadesMedida.map((u) => (
                        <span
                          key={u}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                        >
                          {u}
                          <button
                            type="button"
                            onClick={() => handleRemoveUnitMeasure(u)}
                            className="text-slate-400 hover:text-red-600 cursor-pointer"
                            title={`Remover ${u}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Módulo</th>
                  <th className="px-4 py-3">Indicador</th>
                  <th className="px-4 py-3 text-right">Realizado</th>
                  <th className="px-4 py-3 text-right">Meta</th>
                  <th className="px-4 py-3 text-right">Ating. (Calc.)</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {db.indicadores_meta.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Nenhum indicador cadastrado. Use o formulário acima para inserir o primeiro registro.
                    </td>
                  </tr>
                ) : (
                  db.indicadores_meta.map((item) => {
                    const calc = calculateAchievement(item.valor_realizado, item.meta);
                    return (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                          {formatDateBR(item.data_referencia)}
                        </td>
                        <td className="px-4 py-2.5 capitalize">{item.modulo}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{item.nome}</td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {formatNumberBR(item.valor_realizado)} {item.unidade}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {formatNumberBR(item.meta)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold">
                          {calc.atingimento_pct}%
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setIndEditId(item.id);
                              setIndDataRef(item.data_referencia);
                              setIndModulo(item.modulo);
                              setIndNome(item.nome);
                              setIndCategoria(item.categoria);
                              setIndRealizado(String(item.valor_realizado));
                              setIndMeta(String(item.meta));
                              setIndUnidade(item.unidade);
                              setIndObs(item.observacao ?? '');
                              setIndNomeCustomMode(false);
                              setIndUnidadeCustomMode(false);
                            }}
                            className="mr-2 text-slate-500 hover:text-teal-700 cursor-pointer"
                            title="Editar"
                          >
                            <Edit3 className="inline h-3.5 w-3.5" />
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateDb(
                                  {
                                    ...db,
                                    indicadores_meta: db.indicadores_meta.filter(
                                      (x) => x.id !== item.id
                                    ),
                                  },
                                  'Indicador removido.'
                                );
                                onAuditAction?.(
                                  'RECORD_DELETED',
                                  'indicador_meta',
                                  item.id,
                                  `Exclusão do indicador "${item.nome}" (${item.data_referencia}).`
                                );
                              }}
                              className="text-slate-500 hover:text-red-600 cursor-pointer"
                              title="Excluir"
                            >
                              <Trash2 className="inline h-3.5 w-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Produção Assistencial e Especialidades (Somente variáveis primárias) */}
      {activeTab === 'producao_especialidades' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveEsp}
            className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {espEditId
                  ? 'Editar Produção / Agenda'
                  : 'Nova Produção Assistencial, Especialidade ou Diagnóstico'}
              </h3>
              <TemporalAutoBadge dataRef={espDataRef} sazonalidades={db.sazonalidades} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Data</label>
                <input
                  type="date"
                  required
                  value={espDataRef}
                  onChange={(e) => setEspDataRef(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Tipo</label>
                <select
                  value={espTipo}
                  onChange={(e) =>
                    setEspTipo(e.target.value as ProducaoEspecialidade['tipo'])
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                >
                  <option value="assistencial">Produção Assistencial (UPA 24h)</option>
                  <option value="especialidade">Consulta Especializada e Agenda</option>
                  <option value="diagnostico">Diagnóstico Eletivo (USG / Raio-X)</option>
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700">
                  Serviço / Especialidade
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex.: Consultas de Especialidades, Ultrassonografia, Raio-X Eletivo"
                  value={espServico}
                  onChange={(e) => setEspServico(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Realizado (bruto)
                </label>
                <input
                  type="number"
                  min="0"
                  required
                  value={espRealizados}
                  onChange={(e) => setEspRealizados(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Meta (bruto)</label>
                <input
                  type="number"
                  min="0"
                  required
                  value={espMeta}
                  onChange={(e) => setEspMeta(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              {espTipo === 'especialidade' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Vagas Ofertadas (bruto)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={espVagas}
                      onChange={(e) => setEspVagas(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Agendados (bruto)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={espAgendados}
                      onChange={(e) => setEspAgendados(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                    />
                  </div>
                </>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Observação</label>
              <input
                type="text"
                value={espObs}
                onChange={(e) => setEspObs(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums">
                <span>
                  Atingimento:{' '}
                  <strong className="font-mono text-slate-900">
                    {espAchievePreview.atingimento_pct}%
                  </strong>
                </span>
                <span>
                  Diferença:{' '}
                  <strong className="font-mono text-slate-900">
                    {formatDiffBR(espAchievePreview.diferenca)}
                  </strong>
                </span>
                {espTipo === 'especialidade' && (
                  <>
                    <span>
                      Faltas (calc.):{' '}
                      <strong className="font-mono text-slate-900">
                        {espAgendaPreview.faltas}
                      </strong>
                    </span>
                    <span>
                      Absenteísmo (calc.):{' '}
                      <strong className="font-mono text-amber-700">
                        {espAgendaPreview.absenteismo_pct}%
                      </strong>
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                {espEditId && (
                  <button
                    type="button"
                    onClick={resetEspForm}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {espEditId ? 'Atualizar Registro' : 'Salvar Produção'}
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Tipo</th>
                  <th className="px-4 py-3">Serviço</th>
                  <th className="px-4 py-3 text-right">Realizado</th>
                  <th className="px-4 py-3 text-right">Meta</th>
                  <th className="px-4 py-3 text-right">Faltas (Calc.)</th>
                  <th className="px-4 py-3 text-right">Absenteísmo (Calc.)</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {db.producao_especialidades.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      Nenhum registro encontrado.
                    </td>
                  </tr>
                ) : (
                  db.producao_especialidades.map((item) => {
                    const ag = calculateAgendaMetrics(
                      item.vagas_ofertadas,
                      item.agendados,
                      item.realizados
                    );
                    return (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                          {formatDateBR(item.data_referencia)}
                        </td>
                        <td className="px-4 py-2.5 capitalize">{item.tipo}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{item.servico}</td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {formatNumberBR(item.realizados)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {formatNumberBR(item.meta)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {item.agendados > 0 ? formatNumberBR(ag.faltas) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {item.agendados > 0 ? `${ag.absenteismo_pct}%` : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEspEditId(item.id);
                              setEspDataRef(item.data_referencia);
                              setEspTipo(item.tipo);
                              setEspServico(item.servico);
                              setEspRealizados(String(item.realizados));
                              setEspMeta(String(item.meta));
                              setEspVagas(String(item.vagas_ofertadas));
                              setEspAgendados(String(item.agendados));
                              setEspObs(item.observacao ?? '');
                            }}
                            className="mr-2 text-slate-500 hover:text-teal-700 cursor-pointer"
                          >
                            <Edit3 className="inline h-3.5 w-3.5" />
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateDb(
                                  {
                                    ...db,
                                    producao_especialidades: db.producao_especialidades.filter(
                                      (x) => x.id !== item.id
                                    ),
                                  },
                                  'Registro removido.'
                                );
                                onAuditAction?.(
                                  'RECORD_DELETED',
                                  'producao_especialidade',
                                  item.id,
                                  `Exclusão de produção "${item.servico}" (${item.data_referencia}).`
                                );
                              }}
                              className="text-slate-500 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="inline h-3.5 w-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Produção Médica */}
      {activeTab === 'producao_medica' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveMed}
            className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {medEditId ? 'Editar Produção Médica' : 'Lançar Produção Médica por Profissional'}
              </h3>
              <TemporalAutoBadge dataRef={medDataRef} sazonalidades={db.sazonalidades} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Data</label>
                <input
                  type="date"
                  required
                  value={medDataRef}
                  onChange={(e) => setMedDataRef(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Especialidade</label>
                <input
                  type="text"
                  required
                  value={medEspecialidade}
                  onChange={(e) => setMedEspecialidade(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Profissional / Equipe
                </label>
                <input
                  type="text"
                  required
                  placeholder="Dr(a). Nome Completo"
                  value={medProfissional}
                  onChange={(e) => setMedProfissional(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Realizado (bruto)
                </label>
                <input
                  type="number"
                  min="0"
                  required
                  value={medQtd}
                  onChange={(e) => setMedQtd(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Meta Referência (bruto)
                </label>
                <input
                  type="number"
                  min="0"
                  value={medMeta}
                  onChange={(e) => setMedMeta(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">
                  Detalhamento / Escala
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Plantões de 24h · Escala regular"
                  value={medDetalhe}
                  onChange={(e) => setMedDetalhe(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <div className="text-xs text-slate-600 tabular-nums">
                {Number(medMeta) > 0 ? (
                  <>
                    Atingimento calculado:{' '}
                    <strong className="font-mono text-slate-900">
                      {medCalcPreview.atingimento_pct}%
                    </strong>{' '}
                    · Diferença:{' '}
                    <strong className="font-mono text-slate-900">
                      {formatDiffBR(medCalcPreview.diferenca)}
                    </strong>
                  </>
                ) : (
                  <span>Informe uma meta de referência para visualizar o % de atingimento.</span>
                )}
              </div>
              <div className="flex gap-2">
                {medEditId && (
                  <button
                    type="button"
                    onClick={resetMedForm}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {medEditId ? 'Atualizar Produção' : 'Adicionar Produção Médica'}
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Profissional</th>
                  <th className="px-4 py-3">Especialidade</th>
                  <th className="px-4 py-3 text-right">Realizado</th>
                  <th className="px-4 py-3 text-right">Referência</th>
                  <th className="px-4 py-3">Detalhamento</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {db.producao_medica.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Nenhum registro médico lançado.
                    </td>
                  </tr>
                ) : (
                  db.producao_medica.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                        {formatDateBR(item.data_referencia)}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {item.nome_profissional}
                      </td>
                      <td className="px-4 py-2.5">{item.especialidade}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold">
                        {formatNumberBR(item.quantidade_realizada)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        {item.meta_referencia > 0 ? formatNumberBR(item.meta_referencia) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{item.detalhamento}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setMedEditId(item.id);
                            setMedDataRef(item.data_referencia);
                            setMedEspecialidade(item.especialidade);
                            setMedProfissional(item.nome_profissional);
                            setMedQtd(String(item.quantidade_realizada));
                            setMedMeta(String(item.meta_referencia ?? 0));
                            setMedDetalhe(item.detalhamento);
                          }}
                          className="mr-2 text-slate-500 hover:text-teal-700 cursor-pointer"
                        >
                          <Edit3 className="inline h-3.5 w-3.5" />
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateDb(
                                {
                                  ...db,
                                  producao_medica: db.producao_medica.filter(
                                    (x) => x.id !== item.id
                                  ),
                                },
                                'Registro médico excluído.'
                              );
                              onAuditAction?.(
                                'RECORD_DELETED',
                                'producao_medica',
                                item.id,
                                `Exclusão de produção médica "${item.nome_profissional}" (${item.data_referencia}).`
                              );
                            }}
                            className="text-slate-500 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="inline h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Ouvidoria (Somente contagens brutas) */}
      {activeTab === 'ouvidoria' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveOuv}
            className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {ouvEditId
                  ? 'Editar Registro de Ouvidoria'
                  : 'Novo Lançamento de Ouvidoria (Contagens Brutas)'}
              </h3>
              <TemporalAutoBadge dataRef={ouvDataRef} sazonalidades={db.sazonalidades} />
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
              <div>
                <label className="block text-xs font-medium text-slate-700">Data</label>
                <input
                  type="date"
                  required
                  value={ouvDataRef}
                  onChange={(e) => setOuvDataRef(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Muito Satisfatório
                </label>
                <input
                  type="number"
                  min="0"
                  required
                  value={ouvMuitoSat}
                  onChange={(e) => setOuvMuitoSat(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Satisfatório</label>
                <input
                  type="number"
                  min="0"
                  required
                  value={ouvSat}
                  onChange={(e) => setOuvSat(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Regular</label>
                <input
                  type="number"
                  min="0"
                  required
                  value={ouvReg}
                  onChange={(e) => setOuvReg(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Ruim</label>
                <input
                  type="number"
                  min="0"
                  required
                  value={ouvRuim}
                  onChange={(e) => setOuvRuim(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Pontos Elogiados (um por linha)
                </label>
                <textarea
                  rows={3}
                  value={ouvElogios}
                  onChange={(e) => setOuvElogios(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Críticas Recorrentes (uma por linha)
                </label>
                <textarea
                  rows={3}
                  value={ouvCriticas}
                  onChange={(e) => setOuvCriticas(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Análise da Competência
              </label>
              <input
                type="text"
                value={ouvAnalise}
                onChange={(e) => setOuvAnalise(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <div className="text-xs text-slate-600 tabular-nums">
                Total (calc.):{' '}
                <strong className="font-mono text-slate-900">
                  {ouvPreview.total_manifestacoes}
                </strong>{' '}
                · Satisfação (calc.):{' '}
                <strong
                  className={`font-mono ${
                    ouvPreview.status === 'acima_da_meta'
                      ? 'text-teal-700'
                      : ouvPreview.status === 'atencao'
                      ? 'text-amber-700'
                      : 'text-red-700'
                  }`}
                >
                  {ouvPreview.satisfacao_pct}%
                </strong>{' '}
                (Meta: {db.meta_ouvidoria_pct}% · Diferença:{' '}
                {formatDiffBR(ouvPreview.diferenca_meta_pp, 'p.p.', 1)})
              </div>
              <div className="flex gap-2">
                {ouvEditId && (
                  <button
                    type="button"
                    onClick={resetOuvForm}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {ouvEditId ? 'Atualizar Ouvidoria' : 'Salvar Ouvidoria'}
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3 text-right">Total (Calc.)</th>
                  <th className="px-4 py-3 text-right">Muito Sat.</th>
                  <th className="px-4 py-3 text-right">Satisfatório</th>
                  <th className="px-4 py-3 text-right">Regular</th>
                  <th className="px-4 py-3 text-right">Ruim</th>
                  <th className="px-4 py-3 text-right">% Satisfação (Calc.)</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {db.ouvidoria.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      Nenhum registro de ouvidoria cadastrado.
                    </td>
                  </tr>
                ) : (
                  db.ouvidoria.map((o) => {
                    const oc = calculateOuvidoriaMetrics(
                      o.muito_satisfatorio,
                      o.satisfatorio,
                      o.regular,
                      o.ruim,
                      db.meta_ouvidoria_pct
                    );
                    return (
                      <tr key={o.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono">{formatDateBR(o.data_referencia)}</td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          {oc.total_manifestacoes}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">{o.muito_satisfatorio}</td>
                        <td className="px-4 py-2.5 text-right font-mono">{o.satisfatorio}</td>
                        <td className="px-4 py-2.5 text-right font-mono">{o.regular}</td>
                        <td className="px-4 py-2.5 text-right font-mono">{o.ruim}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-teal-700">
                          {oc.satisfacao_pct}%
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setOuvEditId(o.id);
                              setOuvDataRef(o.data_referencia);
                              setOuvMuitoSat(String(o.muito_satisfatorio));
                              setOuvSat(String(o.satisfatorio));
                              setOuvReg(String(o.regular));
                              setOuvRuim(String(o.ruim));
                              setOuvCriticas(o.criticas_recorrentes.join('\n'));
                              setOuvElogios(o.pontos_elogiados.join('\n'));
                              setOuvAnalise(o.analise ?? '');
                            }}
                            className="mr-2 text-slate-500 hover:text-teal-700 cursor-pointer"
                          >
                            <Edit3 className="inline h-3.5 w-3.5" />
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateDb(
                                  {
                                    ...db,
                                    ouvidoria: db.ouvidoria.filter((x) => x.id !== o.id),
                                  },
                                  'Registro de ouvidoria removido.'
                                );
                                onAuditAction?.(
                                  'RECORD_DELETED',
                                  'ouvidoria',
                                  o.id,
                                  `Exclusão de registro de Ouvidoria (${o.data_referencia}).`
                                );
                              }}
                              className="text-slate-500 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="inline h-3.5 w-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: Alertas e Encaminhamentos */}
      {activeTab === 'alertas_encaminhamentos' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveAlerta}
            className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {alEditId ? 'Editar Alerta / Encaminhamento' : 'Novo Alerta de Gestão'}
              </h3>
              <TemporalAutoBadge dataRef={alDataRef} sazonalidades={db.sazonalidades} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Data</label>
                <input
                  type="date"
                  required
                  value={alDataRef}
                  onChange={(e) => setAlDataRef(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Prioridade</label>
                <select
                  value={alPrioridade}
                  onChange={(e) => setAlPrioridade(e.target.value as PrioridadeAlerta)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                >
                  <option value="critica">Crítica</option>
                  <option value="alta">Alta</option>
                  <option value="moderada">Moderada</option>
                  <option value="informativa">Informativa</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Status de Deliberação
                </label>
                <select
                  value={alStatus}
                  onChange={(e) => setAlStatus(e.target.value as StatusDeliberacao)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                >
                  <option value="pendente">Pendente</option>
                  <option value="em_andamento">Em andamento</option>
                  <option value="deliberado">Deliberado</option>
                  <option value="resolvido">Resolvido</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Responsável</label>
                <input
                  type="text"
                  value={alResponsavel}
                  onChange={(e) => setAlResponsavel(e.target.value)}
                  placeholder="Ex.: Coordenação de Regulação"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Título</label>
              <input
                type="text"
                required
                value={alTitulo}
                onChange={(e) => setAlTitulo(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Descrição e Encaminhamento
              </label>
              <textarea
                rows={3}
                required
                value={alDescricao}
                onChange={(e) => setAlDescricao(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              {alEditId && (
                <button
                  type="button"
                  onClick={resetAlForm}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
              )}
              <button
                type="submit"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                {alEditId ? 'Atualizar Alerta' : 'Cadastrar Alerta'}
              </button>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Prioridade</th>
                  <th className="px-4 py-3">Título</th>
                  <th className="px-4 py-3">Deliberação</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {db.alertas_encaminhamentos.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Nenhum alerta cadastrado.
                    </td>
                  </tr>
                ) : (
                  db.alertas_encaminhamentos.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                        {formatDateBR(a.data_referencia)}
                      </td>
                      <td className="px-4 py-2.5 uppercase font-semibold">{a.prioridade}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{a.titulo}</td>
                      <td className="px-4 py-2.5 capitalize">
                        {a.status_deliberacao.replace('_', ' ')}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setAlEditId(a.id);
                            setAlDataRef(a.data_referencia);
                            setAlPrioridade(a.prioridade);
                            setAlTitulo(a.titulo);
                            setAlDescricao(a.descricao);
                            setAlResponsavel(a.responsavel);
                            setAlStatus(a.status_deliberacao);
                          }}
                          className="mr-2 text-slate-500 hover:text-teal-700 cursor-pointer"
                        >
                          <Edit3 className="inline h-3.5 w-3.5" />
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateDb(
                                {
                                  ...db,
                                  alertas_encaminhamentos: db.alertas_encaminhamentos.filter(
                                    (x) => x.id !== a.id
                                  ),
                                },
                                'Alerta excluído.'
                              );
                              onAuditAction?.(
                                'RECORD_DELETED',
                                'alerta_encaminhamento',
                                a.id,
                                `Exclusão do alerta "${a.titulo}".`
                              );
                            }}
                            className="text-slate-500 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="inline h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: Contratos */}
      {activeTab === 'contratos' && (
        <div className="space-y-6">
          {missingMasterCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#48a6f7]/40 bg-sky-50/70 p-4 text-xs">
              <div className="text-slate-900">
                <strong className="font-semibold text-[#00609e]">
                  Consolidação Master UPA Jetel Mendes (24 instrumentos históricos e atuais):
                </strong>{' '}
                existem <strong>{missingMasterCount}</strong> contrato(s) da planilha de referência ainda não importados nesta unidade. Importe em 1 clique e depois suba os PDFs ou renove os vencidos.
              </div>
              <button
                type="button"
                onClick={handleImportMasterContracts}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Database className="h-3.5 w-3.5" />
                Importar Planilha Master ({missingMasterCount} contratos)
              </button>
            </div>
          )}

          {/* Painel de Importação / Exportação Excel (.xlsx / .csv) */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl">
                <h3 className="flex items-center gap-2 font-display text-sm font-bold text-slate-900">
                  <FileSpreadsheet className="h-4 w-4 text-[#00609e]" />
                  Importar ou Exportar Contratos via Excel (.xlsx / .csv)
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Envie sua planilha no formato da <strong>Consolidação Master</strong> (mesmo com linhas de título mescladas no topo). O sistema identifica automaticamente as colunas (Lote, ID, Nº Contrato, Fornecedor, CNPJ, Categoria, Objeto, Valor, Início, Término, Renovação, Status e Aditivos), valida os dados e exibe uma prévia antes de gravar na nuvem.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => downloadContractsExcelTemplate()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5 text-[#00609e]" />
                  Baixar Modelo Excel (.xlsx)
                </button>

                {canDownload && contratosList.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportContractsExcel}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-[#00609e]" />
                    Exportar Atuais (.xlsx)
                  </button>
                )}

                {canUpload ? (
                  <label className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-3.5 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer whitespace-nowrap">
                    <Upload className="h-3.5 w-3.5" />
                    {conExcelLoading ? 'Lendo planilha...' : 'Importar Excel / CSV'}
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={(e) => void handleSelectContractsExcelFile(e)}
                      className="hidden"
                      disabled={conExcelLoading}
                    />
                  </label>
                ) : (
                  <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-500">
                    <Lock className="h-3.5 w-3.5" />
                    Upload restrito
                  </span>
                )}
              </div>
            </div>

            {conExcelError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                {conExcelError}
              </div>
            )}

            {conExcelPreview && (
              <div className="rounded-lg border border-[#48a6f7]/40 bg-sky-50/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-800 tabular-nums">
                    <p className="font-semibold text-[#00609e]">
                      Prévia da planilha: {conExcelPreview.fileName} (aba &ldquo;{conExcelPreview.sheetName}&rdquo;, cabeçalho na linha {conExcelPreview.headerRowNumber})
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      {conExcelPreview.items.length} contrato(s) válido(s) ·{' '}
                      <strong className="text-emerald-700">{conExcelPreview.newCount} novo(s)</strong> ·{' '}
                      <strong className="text-amber-700">{conExcelPreview.updateCount} atualização(ões)</strong>
                      {conExcelPreview.warnings.length > 0 && (
                        <>
                          {' '}
                          · <strong className="text-red-700">{conExcelPreview.warnings.length} aviso(s)</strong>
                        </>
                      )}
                    </p>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={conExcelUpdateExisting}
                      onChange={(e) => setConExcelUpdateExisting(e.target.checked)}
                      className="rounded border-slate-300 text-[#00609e]"
                    />
                    Atualizar existentes (mesmo ID / Nº Contrato)
                  </label>
                </div>

                {conExcelPreview.warnings.length > 0 && (
                  <ul className="max-h-24 overflow-y-auto rounded-md border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900 space-y-0.5 list-disc pl-6">
                    {conExcelPreview.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                )}

                <div className="max-h-60 overflow-auto rounded-lg border border-slate-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Ação</th>
                        <th className="px-3 py-2">Nº Contrato</th>
                        <th className="px-3 py-2">Fornecedor</th>
                        <th className="px-3 py-2">CNPJ</th>
                        <th className="px-3 py-2 text-right">Valor Mensal</th>
                        <th className="px-3 py-2">Vigência</th>
                        <th className="px-3 py-2">Situação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {conExcelPreview.items.map((item) => {
                        const willSkip = item.action === 'update' && !conExcelUpdateExisting;
                        return (
                          <tr
                            key={item.contract.id}
                            className={willSkip ? 'opacity-45 bg-slate-50' : 'hover:bg-slate-50/70'}
                          >
                            <td className="px-3 py-2 font-semibold whitespace-nowrap">
                              {willSkip ? (
                                <span className="text-slate-500">Ignorar</span>
                              ) : item.action === 'create' ? (
                                <span className="text-emerald-700">Novo</span>
                              ) : (
                                <span className="text-amber-700">Atualizar</span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">
                              {item.contract.numero_contrato || '—'}
                            </td>
                            <td className="px-3 py-2 font-medium text-slate-900">
                              {item.contract.nome_fantasia}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap text-slate-600">
                              {item.contract.cnpj}
                            </td>
                            <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                              {item.contract.valor > 0
                                ? formatCurrencyBR(item.contract.valor)
                                : 'Demanda'}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                              {formatDateBR(item.contract.data_inicio)} a{' '}
                              {item.contract.prazo_indeterminado
                                ? 'Indet.'
                                : formatDateBR(item.contract.data_fim)}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap text-slate-700 capitalize">
                              {item.contract.situacao_contratual || 'ativo'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConExcelPreview(null);
                      setConExcelError(null);
                    }}
                    className="h-9 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmExcelImport}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white hover:bg-[#004b7d] cursor-pointer"
                  >
                    <CloudUpload className="h-3.5 w-3.5" />
                    Confirmar Importação e Salvar na Nuvem
                  </button>
                </div>
              </div>
            )}
          </div>

          <form
            ref={conFormRef}
            onSubmit={(e) => void handleSaveContrato(e)}
            className="scroll-mt-20 rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  {conEditId
                    ? 'Editar Contrato da Unidade'
                    : conMotherId
                    ? `Renovar Contrato (Renovação #${conOrdemRenovacao})`
                    : 'Cadastrar Novo Contrato da Unidade'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Marcadores automáticos: Verde (&gt;20 dias ou Prazo Indeterminado), Amarelo (11 a 20 dias) e Vermelho (≤10 dias ou vencido).
                </p>
              </div>
              {contractPreviewExpiry && (
                <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      conSituacao !== 'ativo'
                        ? 'bg-slate-400'
                        : contractPreviewExpiry.nivel === 'verde'
                        ? 'bg-emerald-600'
                        : contractPreviewExpiry.nivel === 'amarelo'
                        ? 'bg-amber-500'
                        : 'bg-red-600'
                    }`}
                  />
                  <span className="text-slate-800">{contractPreviewExpiry.rotulo}</span>
                </div>
              )}
            </div>

            {conMotherId && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs text-teal-900">
                <div className="flex items-center gap-2">
                  <GitBranch className="h-4 w-4 shrink-0 text-[#0F4C5C]" />
                  <span>
                    <strong>Renovação vinculada ao Contrato Mãe:</strong>{' '}
                    {motherCandidates.find((m) => m.id === conMotherId)?.nome_fantasia ||
                      conMotherId}{' '}
                    (Ordem #{conOrdemRenovacao}). Suba abaixo o novo arquivo e a nova vigência.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={resetContratoForm}
                  className="font-semibold text-[#0F4C5C] hover:underline cursor-pointer"
                >
                  Cancelar renovação
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Nº do Contrato (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: UPA BS 001 / Emergencial"
                  value={conNumeroContrato}
                  onChange={(e) => setConNumeroContrato(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Categoria / Lote (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Lote 01 · Serviços Médicos"
                  value={conCategoria}
                  onChange={(e) => setConCategoria(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700">
                  Nome Fantasia / Razão Social do Contratado
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex.: Diagnóstico Imagem Sul Ltda"
                  value={conNomeFantasia}
                  onChange={(e) => setConNomeFantasia(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div className="lg:col-span-4">
                <label className="block text-xs font-medium text-slate-700">
                  Cliente / Parceiro cadastrado vinculado (opcional)
                </label>
                <select
                  value={conPartnerId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setConPartnerId(nextId);
                    if (!nextId) {
                      setConPartnerNome('');
                      return;
                    }
                    const found = registeredPartners.find((p) => p.id === nextId);
                    if (found) {
                      setConPartnerNome(found.nome_fantasia);
                      if (!conNomeFantasia.trim()) {
                        setConNomeFantasia(found.nome_fantasia);
                      }
                      if (!conCnpj.trim() && !conCnpjNaoInformado && found.cnpj) {
                        setConCnpj(found.cnpj);
                      }
                    }
                  }}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                >
                  <option value="">Sem vínculo direto com parceiro cadastrado</option>
                  {registeredPartners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome_fantasia}
                      {p.cnpj ? ` · ${p.cnpj}` : ''}
                    </option>
                  ))}
                  {conPartnerId &&
                    !registeredPartners.some((p) => p.id === conPartnerId) && (
                      <option value={conPartnerId}>
                        {conPartnerNome || conPartnerId} (vinculado)
                      </option>
                    )}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  Referência opcional para conectar este contrato da unidade ao cadastro de Clientes e Parceiros sem misturar as bases contratuais.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">CNPJ</label>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={conCnpjNaoInformado}
                      onChange={(e) => setConCnpjNaoInformado(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Não informado
                  </label>
                </div>
                <input
                  type="text"
                  required={!conCnpjNaoInformado}
                  disabled={conCnpjNaoInformado}
                  placeholder={conCnpjNaoInformado ? 'Não informado no doc' : '00.000.000/0000-00'}
                  value={conCnpjNaoInformado ? 'Não informado no doc' : conCnpj}
                  onChange={(e) => setConCnpj(formatCNPJInput(e.target.value))}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Valor Mensal Fixo / Teto (R$ · 0 = demanda)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  placeholder="0.00"
                  value={conValor}
                  onChange={(e) => setConValor(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Início da Vigência
                </label>
                <input
                  type="date"
                  required
                  value={conDataInicio}
                  onChange={(e) => setConDataInicio(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Término da Vigência
                  </label>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={conPrazoIndeterminado}
                      onChange={(e) => setConPrazoIndeterminado(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Indeterminado
                  </label>
                </div>
                <input
                  type="date"
                  required={!conPrazoIndeterminado}
                  value={conDataFim}
                  onChange={(e) => setConDataFim(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Situação Contratual
                </label>
                <select
                  value={conSituacao}
                  onChange={(e) => setConSituacao(e.target.value as ContratoSituacao)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                >
                  <option value="ativo">Ativo / Vigente ou Vencido</option>
                  <option value="distratado">Distratado / Encerrado</option>
                  <option value="substituido">Substituído (Histórico)</option>
                </select>
              </div>
              <div className="lg:col-span-3">
                <label className="block text-xs font-medium text-slate-700">
                  Vínculo com Contrato Mãe (opcional para renovações e aditivos)
                </label>
                <select
                  value={conMotherId}
                  onChange={(e) => {
                    const chosen = e.target.value;
                    setConMotherId(chosen);
                    if (!chosen) {
                      setConOrdemRenovacao(1);
                    } else {
                      const chain = contratosList
                        .filter((x) => (x.contrato_mae_id || x.id) === chosen)
                        .map((x) => x.ordem_renovacao || 1);
                      setConOrdemRenovacao(Math.max(1, ...chain) + 1);
                    }
                  }}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                >
                  <option value="">Este é o 1º Contrato Original (Contrato Mãe)</option>
                  {motherCandidates.map((m) => (
                    <option key={m.id} value={m.id}>
                      Renovação de: {m.numero_contrato ? `${m.numero_contrato} · ` : ''}
                      {m.nome_fantasia} ({m.cnpj}) · {formatDateBR(m.data_inicio)} a{' '}
                      {formatDateBR(m.data_fim)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Objeto / Serviço Contratado (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Prestação de serviços médicos em clínica médica 24h"
                  value={conObjeto}
                  onChange={(e) => setConObjeto(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Arquivo do Contrato (PDF, DOCX ou imagem — máx.{' '}
                  {formatFileSizeBR(MAX_CONTRACT_FILE_BYTES)})
                </label>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {canUpload ? (
                    <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100">
                      <Upload className="h-3.5 w-3.5" />
                      {conPreparedFile || conExistingFileMeta.nome
                        ? 'Substituir arquivo'
                        : 'Selecionar arquivo (Upload)'}
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,application/pdf"
                        onChange={(e) => void handleSelectContratoFile(e)}
                        className="hidden"
                      />
                    </label>
                  ) : (
                    <span className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs text-slate-500">
                      Upload restrito para este perfil
                    </span>
                  )}
                  {conPreparedFile ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-800">
                      <Paperclip className="h-3.5 w-3.5" />
                      {conPreparedFile.fileName} ({formatFileSizeBR(conPreparedFile.size)})
                    </span>
                  ) : conExistingFileMeta.nome ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                      <Paperclip className="h-3.5 w-3.5" />
                      {conExistingFileMeta.nome} ({formatFileSizeBR(conExistingFileMeta.tamanho)})
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">Nenhum arquivo selecionado</span>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Observações / Histórico de Aditivos (opcional)
              </label>
              <input
                type="text"
                value={conObs}
                onChange={(e) => setConObs(e.target.value)}
                placeholder="Ex.: Aditivo de reajuste ou cláusula de renovação automática"
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900"
              />
            </div>

            {conFileError && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {conFileError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              {canDownload ? (
                <button
                  type="button"
                  disabled={conExportingPdf || filteredContratosList.length === 0}
                  onClick={() => void handleExportAdminContractsPdf()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5 text-[#0F4C5C]" />
                  {conExportingPdf
                    ? 'Gerando Relatório...'
                    : `Gerar PDF (${
                        conViewFilter === 'ativos'
                          ? 'Ativos'
                          : conViewFilter === 'inativos'
                          ? 'Inativos'
                          : 'Todos'
                      })`}
                </button>
              ) : (
                <span className="text-xs text-slate-400">Download de relatórios restrito</span>
              )}

              <div className="flex items-center gap-2">
                {(conEditId || conMotherId) && (
                  <button
                    type="button"
                    onClick={resetContratoForm}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {conEditId
                    ? 'Atualizar Contrato'
                    : conMotherId
                    ? 'Salvar Renovação'
                    : 'Cadastrar Contrato'}
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                <span className="font-semibold text-slate-900">
                  Contratos cadastrados
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-emerald-600" />
                  Verde (&gt;20d)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                  Amarelo (11–20d)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-red-600" />
                  Vermelho (≤10d ou vencido)
                </span>
              </div>

              <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
                {(
                  [
                    { id: 'ativos', label: `Ativos (${contractFilterStats.ativos})` },
                    { id: 'inativos', label: `Inativos / Encerrados (${contractFilterStats.inativos})` },
                    { id: 'todos', label: `Todos (${contractFilterStats.todos})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setConViewFilter(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      conViewFilter === opt.id
                        ? 'bg-[#00609e] text-white'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="px-3 py-3 whitespace-nowrap">Marcador</th>
                    <th className="min-w-[190px] px-3 py-3">Nº / Nome Fantasia</th>
                    <th className="px-3 py-3 whitespace-nowrap">CNPJ</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Valor</th>
                    <th className="px-3 py-3 whitespace-nowrap">Vigência</th>
                    <th className="px-3 py-3 whitespace-nowrap">Linhagem</th>
                    <th className="sticky right-0 z-10 border-l border-slate-200 bg-slate-50 px-3 py-3 text-right whitespace-nowrap shadow-[-6px_0_12px_-6px_rgba(15,23,42,0.12)]">
                      Ações
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {filteredContratosList.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        {conViewFilter === 'inativos'
                          ? 'Nenhum contrato inativo, distratado ou renovado nesta unidade.'
                          : conViewFilter === 'ativos'
                          ? 'Nenhum contrato ativo encontrado nesta unidade.'
                          : 'Nenhum contrato cadastrado para esta unidade.'}
                      </td>
                    </tr>
                  ) : (
                    filteredContratosList.map((item) => {
                      const isSup = supersededContractIds.has(item.id);
                      const isClosed = isClosedHistoricalContract(item);
                      const isHist = isSup || isClosed;
                      const exp = evaluateContractStatus(item);
                      const dotColor = isHist
                        ? 'bg-slate-400'
                        : exp.nivel === 'verde'
                        ? 'bg-emerald-600'
                        : exp.nivel === 'amarelo'
                        ? 'bg-amber-500'
                        : 'bg-red-600';
                      const labelColor = isHist
                        ? 'text-slate-500'
                        : exp.nivel === 'verde'
                        ? 'text-emerald-800'
                        : exp.nivel === 'amarelo'
                        ? 'text-amber-800'
                        : 'text-red-700';

                      return (
                        <tr
                          key={item.id}
                          className={`group ${
                            isHist ? 'bg-slate-50/70 text-slate-500' : 'bg-white hover:bg-slate-50'
                          }`}
                        >
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1.5 font-semibold ${labelColor}`}>
                              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotColor}`} />
                              {isSup ? 'Histórico (Renovado)' : exp.rotulo}
                            </span>
                          </td>
                          <td className="min-w-[190px] px-3 py-2.5 font-semibold text-slate-900">
                            {(item.numero_contrato || item.categoria) && (
                              <p className="text-[11px] font-mono font-medium text-[#0F4C5C]">
                                {[item.numero_contrato, item.categoria].filter(Boolean).join(' · ')}
                              </p>
                            )}
                            {item.nome_fantasia}
                            {item.partner_nome && (
                              <p className="mt-0.5 text-[11px] font-medium text-[#0F4C5C]">
                                Parceiro vinculado: {item.partner_nome}
                              </p>
                            )}
                            {item.arquivo_nome && (
                              <p className="mt-0.5 text-[11px] font-normal text-slate-500">
                                {item.arquivo_nome} ({formatFileSizeBR(item.arquivo_tamanho)})
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono whitespace-nowrap">{item.cnpj}</td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {item.valor > 0 ? formatCurrencyBR(item.valor) : 'Por demanda'}
                          </td>
                          <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                            {item.prazo_indeterminado
                              ? `Desde ${formatDateBR(item.data_inicio)} · Indet.`
                              : `${formatDateBR(item.data_inicio)} a ${formatDateBR(item.data_fim)}`}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {item.contrato_mae_id ? (
                              <span className="text-[#0F4C5C] font-medium">
                                Renov. #{item.ordem_renovacao}
                              </span>
                            ) : (
                              <span className="text-slate-600 font-medium">
                                Mãe (Original)
                              </span>
                            )}
                          </td>
                          <td
                            className={`sticky right-0 z-10 border-l border-slate-200 px-3 py-2.5 text-right whitespace-nowrap shadow-[-6px_0_12px_-6px_rgba(15,23,42,0.12)] ${
                              isHist ? 'bg-slate-50' : 'bg-white group-hover:bg-slate-50'
                            }`}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              {item.arquivo_nome && canDownload && (
                                <button
                                  type="button"
                                  disabled={conDownloadingId === item.id}
                                  onClick={() => void handleDownloadAdminContrato(item)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-[#0F4C5C] hover:bg-slate-50 cursor-pointer"
                                  title="Baixar contrato anexado"
                                >
                                  <Download className="h-3 w-3" />
                                  {conDownloadingId === item.id ? '...' : 'Baixar'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const isUnknownCnpj = item.cnpj
                                    .toLowerCase()
                                    .includes('não informado');
                                  setConEditId(item.id);
                                  setConNumeroContrato(item.numero_contrato || '');
                                  setConCategoria(item.categoria || '');
                                  setConNomeFantasia(item.nome_fantasia);
                                  setConCnpjNaoInformado(isUnknownCnpj);
                                  setConCnpj(isUnknownCnpj ? '' : item.cnpj);
                                  setConValor(String(item.valor));
                                  setConDataInicio(item.data_inicio);
                                  setConDataFim(item.data_fim);
                                  setConPrazoIndeterminado(Boolean(item.prazo_indeterminado));
                                  setConSituacao(item.situacao_contratual || 'ativo');
                                  setConObjeto(item.objeto || '');
                                  setConObs(item.observacao || '');
                                  setConPartnerId(item.partner_id || '');
                                  setConPartnerNome(item.partner_nome || '');
                                  setConMotherId(item.contrato_mae_id || '');
                                  setConOrdemRenovacao(item.ordem_renovacao || 1);
                                  setConPreparedFile(null);
                                  setConExistingFileMeta({
                                    nome: item.arquivo_nome,
                                    tipo: item.arquivo_tipo,
                                    tamanho: item.arquivo_tamanho,
                                    partes: item.arquivo_partes,
                                  });
                                  setConFileError(null);
                                  conFormRef.current?.scrollIntoView({
                                    behavior: 'smooth',
                                    block: 'start',
                                  });
                                }}
                                className="inline-flex items-center gap-1 rounded border border-[#00609e]/30 bg-sky-50 px-2 py-1 text-[11px] font-semibold text-[#00609e] hover:bg-sky-100 cursor-pointer"
                                title="Editar contrato"
                              >
                                <Edit3 className="h-3 w-3" />
                                Editar
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStartRenewal(item)}
                                className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                                title="Subir nova vigência mantendo referência ao contrato mãe"
                              >
                                <GitBranch className="h-3 w-3" />
                                Renovar
                              </button>
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void deleteLocalContractFile(db.id, item.id);
                                    onUpdateDb(
                                      {
                                        ...db,
                                        contratos: contratosList.filter((x) => x.id !== item.id),
                                      },
                                      'Contrato removido.'
                                    );
                                    onAuditAction?.(
                                      'RECORD_DELETED',
                                      'contrato',
                                      item.id,
                                      `Exclusão do contrato "${item.nome_fantasia}" (${item.cnpj}).`
                                    );
                                  }}
                                  className="inline-flex items-center justify-center rounded border border-slate-200 p-1 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                  title="Excluir contrato"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: Sazonalidades */}
      {activeTab === 'sazonalidades' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveSazonalidade}
            className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <CalendarRange className="h-4 w-4 text-[#0F4C5C]" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                {sazEditId
                  ? 'Editar Período Sazonal / Festivo'
                  : 'Cadastrar Sazonalidade ou Período Festivo'}
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Qualquer registro cuja data esteja entre Data Inicial e Data Final será automaticamente associado ao período sazonal correspondente.
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700">
                  Nome da Sazonalidade
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex.: Temporada de Verão / Réveillon"
                  value={sazNome}
                  onChange={(e) => setSazNome(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Data Inicial</label>
                <input
                  type="date"
                  required
                  value={sazInicio}
                  onChange={(e) => setSazInicio(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Data Final</label>
                <input
                  type="date"
                  required
                  value={sazFim}
                  onChange={(e) => setSazFim(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700">Descrição</label>
                <input
                  type="text"
                  value={sazDesc}
                  onChange={(e) => setSazDesc(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Cor de Destaque
                </label>
                <input
                  type="color"
                  value={sazCor}
                  onChange={(e) => setSazCor(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-300 p-1 cursor-pointer"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              {sazEditId && (
                <button
                  type="button"
                  onClick={() => {
                    setSazEditId(null);
                    setSazNome('');
                    setSazDesc('');
                  }}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
              )}
              <button
                type="submit"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                {sazEditId ? 'Atualizar Sazonalidade' : 'Cadastrar Sazonalidade'}
              </button>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="px-4 py-3">Período Sazonal</th>
                  <th className="px-4 py-3">Início</th>
                  <th className="px-4 py-3">Fim</th>
                  <th className="px-4 py-3">Descrição</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {db.sazonalidades.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-xs"
                          style={{ backgroundColor: s.cor_destaque }}
                        />
                        {s.nome}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono">{formatDateBR(s.data_inicio)}</td>
                    <td className="px-4 py-2.5 font-mono">{formatDateBR(s.data_fim)}</td>
                    <td className="px-4 py-2.5 text-slate-600">{s.descricao}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setSazEditId(s.id);
                          setSazNome(s.nome);
                          setSazInicio(s.data_inicio);
                          setSazFim(s.data_fim);
                          setSazDesc(s.descricao);
                          setSazCor(s.cor_destaque);
                        }}
                        className="mr-2 text-slate-500 hover:text-teal-700 cursor-pointer"
                      >
                        <Edit3 className="inline h-3.5 w-3.5" />
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateDb(
                              {
                                ...db,
                                sazonalidades: db.sazonalidades.filter((x) => x.id !== s.id),
                              },
                              'Sazonalidade excluída.'
                            );
                            onAuditAction?.(
                              'RECORD_DELETED',
                              'sazonalidade',
                              s.id,
                              `Exclusão do período sazonal "${s.nome}".`
                            );
                          }}
                          className="text-slate-500 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="inline h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 7: Configuração de Gráficos e Análises */}
      {activeTab === 'graficos_analises' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-[#0F4C5C]" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                Tipo de Gráfico por Módulo e Parâmetro Contratual de Ouvidoria
              </h3>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              {(
                Object.keys(MODULE_LABELS) as Exclude<
                  PublicTopicId,
                  'alertas_encaminhamentos' | 'contratos' | 'oficios_protocolos' | 'relatorio_atividades'
                >[]
              ).map(
                (modKey) => (
                  <div
                    key={modKey}
                    className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5"
                  >
                    <span className="text-xs font-semibold text-slate-800">
                      {MODULE_LABELS[modKey]}
                    </span>
                    <select
                      value={db.chart_preferences[modKey]}
                      onChange={(e) =>
                        onUpdateDb(
                          {
                            ...db,
                            chart_preferences: {
                              ...db.chart_preferences,
                              [modKey]: e.target.value as ChartType,
                            },
                          },
                          `Visualização de "${MODULE_LABELS[modKey]}" atualizada.`
                        )
                      }
                      className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                    >
                      {CHART_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              )}
              <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
                <span className="text-xs font-semibold text-slate-800">
                  Meta Contratual de Satisfação (Ouvidoria)
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={db.meta_ouvidoria_pct}
                    onChange={(e) =>
                      onUpdateDb({
                        ...db,
                        meta_ouvidoria_pct: Number(e.target.value) || 80,
                      })
                    }
                    className="h-9 w-20 rounded-lg border border-slate-300 bg-white px-2.5 text-right font-mono text-xs text-slate-900"
                  />
                  <span className="text-xs text-slate-500">%</span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Textos de Leitura de Gestão por Tópico
            </h3>
            {(Object.keys(db.analises_gestao) as (keyof AnalisesGestao)[]).map((topicKey) => (
              <div key={topicKey}>
                <label className="block text-xs font-semibold text-slate-700">
                  {topicKey === 'alertas_encaminhamentos'
                    ? 'Alertas Críticos e Encaminhamentos'
                    : MODULE_LABELS[topicKey]}
                </label>
                <textarea
                  rows={2}
                  value={db.analises_gestao[topicKey]}
                  onChange={(e) =>
                    onUpdateDb({
                      ...db,
                      analises_gestao: {
                        ...db.analises_gestao,
                        [topicKey]: e.target.value,
                      },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-800"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 8: Importação/Exportação & Segurança */}
      {activeTab === 'dados_seguranca' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[#0F4C5C]" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                Importação, Exportação e Limpeza da Base
              </h3>
            </div>

            <div className="space-y-3 border-b border-slate-100 pb-4">
              <p className="text-xs font-semibold text-slate-700">Backup Completo JSON</p>
              <div className="flex flex-wrap gap-2.5">
                {canDownload && (
                  <button
                    type="button"
                    onClick={handleExportJSON}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-3.5 text-xs font-semibold text-white hover:bg-[#0B3A47] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Exportar Base JSON
                  </button>
                )}
                {canUpload && (isMaster || (canGoals && canContracts)) && (
                  <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5" />
                    Importar JSON
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleImportJSON}
                      className="hidden"
                    />
                  </label>
                )}
                {!canDownload && !(canUpload && (isMaster || (canGoals && canContracts))) && (
                  <span className="text-xs text-slate-400">
                    Sem permissão de exportação/importação JSON nesta unidade.
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-3 border-b border-slate-100 pb-4">
              <p className="text-xs font-semibold text-slate-700">
                Tabela Específica em CSV (variáveis primárias)
              </p>
              <select
                value={csvTarget}
                onChange={(e) => setCsvTarget(e.target.value as typeof csvTarget)}
                className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
              >
                <option value="indicadores_meta">Indicadores de Meta e Realizado</option>
                <option value="producao_especialidades">
                  Produção Assistencial e Especialidades
                </option>
                <option value="producao_medica">Produção Médica por Profissional</option>
                <option value="ouvidoria">Ouvidoria</option>
                <option value="alertas_encaminhamentos">Alertas e Encaminhamentos</option>
              </select>
              <div className="flex flex-wrap gap-2.5">
                {canDownload && (
                  <button
                    type="button"
                    onClick={handleExportCSV}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Exportar CSV
                  </button>
                )}
                {canUpload && canGoals && (
                  <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5" />
                    Importar CSV
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleImportCSV}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            </div>

            {canDelete && (isMaster || canGoals) && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setConfirmZeroOpen(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                    Limpar Base / Zerar Dados
                  </button>

                  {isMaster && (
                    !confirmReset ? (
                      <button
                        type="button"
                        onClick={() => setConfirmReset(true)}
                        className="text-xs font-medium text-slate-600 hover:underline cursor-pointer"
                      >
                        Restaurar dados iniciais (Julho a Novembro/2026)
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                        <span className="text-slate-700">Restaurar dados de Jul–Nov 2026?</span>
                        <button
                          type="button"
                          onClick={() => {
                            const fresh = resetDatabaseToSeed(db.id);
                            onUpdateDb(fresh, 'Base restaurada para a série completa de Julho a Novembro/2026.');
                            onAuditAction?.(
                              'RECORD_UPDATED',
                              'unidade_base_completa',
                              db.id,
                              `Restauração da série inicial de Jul–Nov/2026 na unidade ${db.unidade.nome}.`
                            );
                            setConfirmReset(false);
                          }}
                          className="rounded bg-[#0F4C5C] px-2.5 py-1 font-semibold text-white cursor-pointer"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmReset(false)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    )
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-[#0F4C5C]" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                Sincronização em Nuvem (Firebase Firestore)
              </h3>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-teal-700" />
                Conta conectada: <span className="font-mono">{userEmail || '—'}</span>
              </div>
              <p>
                Projeto Firebase: <span className="font-mono">{FIREBASE_PROJECT_ID}</span>
              </p>
              <p>
                Estado da nuvem:{' '}
                <strong className={cloudInitialized ? 'text-teal-700' : 'text-amber-700'}>
                  {cloudInitialized
                    ? 'Sincronizado em tempo real com a nuvem'
                    : 'Aguardando publicação inicial'}
                </strong>
              </p>
            </div>

            <div className="flex flex-wrap gap-2.5">
              {isMaster && (
                <button
                  type="button"
                  disabled={isSyncingCloud}
                  onClick={() => void onPublishCurrentToCloud()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-4 text-xs font-semibold text-white hover:bg-[#0B3A47] disabled:opacity-60 cursor-pointer"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  {isSyncingCloud ? 'Sincronizando...' : 'Enviar Base Atual para a Nuvem'}
                </button>
              )}
              <button
                type="button"
                disabled={isSyncingCloud}
                onClick={() => void onReloadFromCloud()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Recarregar da Nuvem
              </button>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs leading-relaxed text-slate-600">
              <p className="font-semibold text-slate-800">
                Governança e Segurança de Dados
              </p>
              <p className="mt-1">
                Todas as gravações, importações, exportações e exclusões são validadas nas regras do Firebase Firestore e registradas com carimbo de data/hora na trilha de auditoria do portal.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
