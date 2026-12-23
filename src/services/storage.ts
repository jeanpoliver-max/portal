import { EMPTY_DATABASE, SEED_DATABASE } from '../data/seedData';
import {
  ChartType,
  DashboardDatabase,
  DashboardUnitDatabase,
  MultiUnitStore,
  PublicTopicId,
} from '../types/dashboard';

const LEGACY_DB_STORAGE_KEY = 'upa_jetel_mendes_dashboard_db_v4';
const MULTI_UNIT_STORAGE_KEY = 'upa_jetel_mendes_multiunit_db_v5';
export const DEFAULT_UNIT_ID = 'upa-jetel-mendes';

export function slugifyUnitId(raw: string): string {
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return normalized || `unidade-${Date.now()}`;
}

export function normalizeUnitDatabase(
  raw: Partial<DashboardDatabase>,
  fallbackId = DEFAULT_UNIT_ID
): DashboardUnitDatabase {
  const id = (raw.id || fallbackId).replace(/[^a-zA-Z0-9_-]/g, '-') || DEFAULT_UNIT_ID;
  return {
    ...structuredClone(SEED_DATABASE),
    ...raw,
    id,
    meta_ouvidoria_pct:
      typeof raw.meta_ouvidoria_pct === 'number'
        ? raw.meta_ouvidoria_pct
        : SEED_DATABASE.meta_ouvidoria_pct,
    unidade: {
      ...SEED_DATABASE.unidade,
      ...(raw.unidade ?? {}),
    },
    chart_preferences: {
      ...SEED_DATABASE.chart_preferences,
      ...(raw.chart_preferences ?? {}),
    },
    analises_gestao: {
      ...SEED_DATABASE.analises_gestao,
      ...(raw.analises_gestao ?? {}),
    },
    sazonalidades: Array.isArray(raw.sazonalidades)
      ? raw.sazonalidades
      : structuredClone(SEED_DATABASE.sazonalidades),
    indicadores_meta: Array.isArray(raw.indicadores_meta)
      ? raw.indicadores_meta
      : structuredClone(SEED_DATABASE.indicadores_meta),
    producao_especialidades: Array.isArray(raw.producao_especialidades)
      ? raw.producao_especialidades
      : structuredClone(SEED_DATABASE.producao_especialidades),
    producao_medica: Array.isArray(raw.producao_medica)
      ? raw.producao_medica
      : structuredClone(SEED_DATABASE.producao_medica),
    ouvidoria: Array.isArray(raw.ouvidoria)
      ? raw.ouvidoria
      : structuredClone(SEED_DATABASE.ouvidoria),
    alertas_encaminhamentos: Array.isArray(raw.alertas_encaminhamentos)
      ? raw.alertas_encaminhamentos
      : structuredClone(SEED_DATABASE.alertas_encaminhamentos),
    contratos: Array.isArray(raw.contratos) ? raw.contratos : [],
    catalogo_indicadores: Array.isArray(raw.catalogo_indicadores)
      ? raw.catalogo_indicadores
      : [],
    catalogo_unidades_medida: Array.isArray(raw.catalogo_unidades_medida)
      ? raw.catalogo_unidades_medida
      : [],
  };
}

export function createSeedMultiUnitStore(): MultiUnitStore {
  return {
    version: SEED_DATABASE.version,
    units: [{ ...structuredClone(SEED_DATABASE), id: DEFAULT_UNIT_ID }],
  };
}

export function createNewUnitDatabase(params: {
  id: string;
  nome: string;
  gestora: string;
  institution_id?: string;
  municipio: string;
  competencia_destaque: string;
  meta_ouvidoria_pct?: number;
  vigencia?: Partial<
    Pick<
      DashboardDatabase['unidade'],
      | 'partner_id'
      | 'partner_nome'
      | 'projeto_fase'
      | 'projeto_tipo'
      | 'origem_recurso'
      | 'valor_estimado_projeto'
      | 'data_prevista_assinatura'
      | 'vigencia_inicio'
      | 'vigencia_fim'
      | 'vigencia_modelo'
      | 'vigencia_meses_ciclo'
      | 'vigencia_reajuste_anual'
      | 'vigencia_proximo_reajuste'
      | 'vigencia_alerta_dias'
      | 'vigencia_status'
      | 'vigencia_observacao'
    >
  >;
}): DashboardUnitDatabase {
  const empty = structuredClone(EMPTY_DATABASE);
  return {
    ...empty,
    id: slugifyUnitId(params.id || params.nome),
    unidade: {
      nome: params.nome.trim(),
      gestora: params.gestora.trim() || 'Hemera Gestão',
      ...(params.institution_id?.trim() ? { institution_id: params.institution_id.trim() } : {}),
      municipio: params.municipio.trim() || 'SC',
      competencia_destaque: params.competencia_destaque.trim() || 'Competência Atual',
      ...(params.vigencia ?? {}),
    },
    meta_ouvidoria_pct: params.meta_ouvidoria_pct ?? 80,
    sazonalidades: [],
    analises_gestao: {
      resumo_executivo: '',
      visao_mensal: '',
      producao_assistencial: '',
      servicos_agenda: '',
      producao_medica: '',
      ouvidoria: '',
      educacao_permanente: '',
      alertas_encaminhamentos: '',
    },
  };
}

export function loadMultiUnitStore(): MultiUnitStore {
  try {
    const raw = localStorage.getItem(MULTI_UNIT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MultiUnitStore>;
      if (Array.isArray(parsed.units) && parsed.units.length > 0) {
        return {
          version: SEED_DATABASE.version,
          units: parsed.units.map((u, idx) =>
            normalizeUnitDatabase(u, idx === 0 ? DEFAULT_UNIT_ID : `unidade-${idx + 1}`)
          ),
        };
      }
    }

    // Migração transparente da base única anterior (se existir)
    const legacyRaw = localStorage.getItem(LEGACY_DB_STORAGE_KEY);
    if (legacyRaw) {
      const parsedLegacy = JSON.parse(legacyRaw) as Partial<DashboardDatabase>;
      const migrated: MultiUnitStore = {
        version: SEED_DATABASE.version,
        units: [normalizeUnitDatabase(parsedLegacy, DEFAULT_UNIT_ID)],
      };
      localStorage.setItem(MULTI_UNIT_STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    }

    const fresh = createSeedMultiUnitStore();
    localStorage.setItem(MULTI_UNIT_STORAGE_KEY, JSON.stringify(fresh));
    return fresh;
  } catch {
    return createSeedMultiUnitStore();
  }
}

export function saveMultiUnitStore(store: MultiUnitStore): void {
  localStorage.setItem(MULTI_UNIT_STORAGE_KEY, JSON.stringify(store));
}

export function resetDatabaseToSeed(unitId = DEFAULT_UNIT_ID): DashboardUnitDatabase {
  return { ...structuredClone(SEED_DATABASE), id: unitId };
}

export function clearDatabaseToEmpty(
  keepSazonalidades = true,
  currentDb?: DashboardDatabase
): DashboardUnitDatabase {
  const empty = structuredClone(EMPTY_DATABASE);
  if (keepSazonalidades && currentDb) {
    empty.sazonalidades = structuredClone(currentDb.sazonalidades);
  }
  return {
    ...empty,
    id: currentDb?.id || DEFAULT_UNIT_ID,
    unidade: currentDb?.unidade ? { ...currentDb.unidade } : empty.unidade,
    meta_ouvidoria_pct: currentDb?.meta_ouvidoria_pct ?? empty.meta_ouvidoria_pct,
    catalogo_indicadores: currentDb?.catalogo_indicadores
      ? structuredClone(currentDb.catalogo_indicadores)
      : [],
    catalogo_unidades_medida: currentDb?.catalogo_unidades_medida
      ? structuredClone(currentDb.catalogo_unidades_medida)
      : [],
  };
}

export function updateChartPreference(
  db: DashboardDatabase,
  topic: Exclude<
    PublicTopicId,
    'alertas_encaminhamentos' | 'contratos' | 'oficios_protocolos' | 'relatorio_atividades'
  >,
  chartType: ChartType
): DashboardDatabase {
  return {
    ...db,
    chart_preferences: {
      ...db.chart_preferences,
      [topic]: chartType,
    },
  };
}
