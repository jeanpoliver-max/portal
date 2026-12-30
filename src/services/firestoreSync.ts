import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { SEED_DATABASE } from '../data/seedData';
import {
  AlertaEncaminhamento,
  ContratoUnidade,
  DashboardDatabase,
  DashboardUnitDatabase,
  IndicadorCatalogoItem,
  IndicadorMeta,
  OuvidoriaRegistro,
  PortalUser,
  ProducaoEspecialidade,
  ProducaoMedica,
  Sazonalidade,
  UnitPermissionFlags,
} from '../types/dashboard';
import { OperationType, auth, db, handleFirestoreError } from '../firebase';
import {
  deleteContractFileFromCloud,
  syncPendingLocalContractFilesForUnit,
} from './contractFiles';
import {
  FULL_OPERATIONAL_FLAGS,
  canUserAccessAnyUnitWildcard,
  getEffectiveUnitPermissions,
  getPermittedViewUnitIds,
  isPortalUserActiveAndValid,
} from './rbac';
import { DEFAULT_UNIT_ID } from './storage';

export interface MultiUnitCloudLoadResult {
  initialized: boolean;
  units: DashboardUnitDatabase[];
}

function clampStr(value: string | undefined, max: number): string {
  const safe = (value ?? '').trim();
  return safe.length > max ? safe.slice(0, max) : safe;
}

function clampNum(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

function sanitizeId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `doc_${Date.now()}`;
}

function sanitizeSazonalidade(s: Sazonalidade) {
  return {
    id: sanitizeId(s.id),
    nome: clampStr(s.nome, 160) || 'Período Sazonal',
    data_inicio: clampStr(s.data_inicio, 10),
    data_fim: clampStr(s.data_fim, 10),
    descricao: clampStr(s.descricao, 500),
    cor_destaque: /^#[0-9a-fA-F]{6}$/.test(s.cor_destaque) ? s.cor_destaque : '#0D9488',
    publico: true,
  };
}

function sanitizeIndicador(i: IndicadorMeta, forUpdate = false) {
  const base: Record<string, unknown> = {
    id: sanitizeId(i.id),
    data_referencia: clampStr(i.data_referencia, 10),
    modulo: ['resumo', 'mensal', 'educacao'].includes(i.modulo) ? i.modulo : 'resumo',
    nome: clampStr(i.nome, 200) || 'Indicador',
    categoria: clampStr(i.categoria, 100) || 'Geral',
    valor_realizado: clampNum(i.valor_realizado),
    meta: clampNum(i.meta),
    unidade: clampStr(i.unidade, 60) || 'atendimentos',
    publico: true,
  };
  const obs = clampStr(i.observacao, 1000);
  if (obs) {
    base.observacao = obs;
  } else if (forUpdate) {
    base.observacao = deleteField();
  }
  return base;
}

function sanitizeProducaoEsp(p: ProducaoEspecialidade, forUpdate = false) {
  const base: Record<string, unknown> = {
    id: sanitizeId(p.id),
    data_referencia: clampStr(p.data_referencia, 10),
    tipo: ['assistencial', 'especialidade', 'diagnostico'].includes(p.tipo)
      ? p.tipo
      : 'especialidade',
    servico: clampStr(p.servico, 200) || 'Serviço',
    realizados: clampNum(p.realizados),
    meta: clampNum(p.meta),
    vagas_ofertadas: clampNum(p.vagas_ofertadas),
    agendados: clampNum(p.agendados),
    publico: true,
  };
  const obs = clampStr(p.observacao, 1000);
  if (obs) {
    base.observacao = obs;
  } else if (forUpdate) {
    base.observacao = deleteField();
  }
  return base;
}

function sanitizeProducaoMed(m: ProducaoMedica) {
  return {
    id: sanitizeId(m.id),
    data_referencia: clampStr(m.data_referencia, 10),
    especialidade: clampStr(m.especialidade, 120) || 'Clínica Médica',
    nome_profissional: clampStr(m.nome_profissional, 160) || 'Profissional',
    quantidade_realizada: clampNum(m.quantidade_realizada),
    meta_referencia: clampNum(m.meta_referencia),
    detalhamento: clampStr(m.detalhamento, 500),
    publico: true,
  };
}

function sanitizeOuvidoria(o: OuvidoriaRegistro, forUpdate = false) {
  const base: Record<string, unknown> = {
    id: sanitizeId(o.id),
    data_referencia: clampStr(o.data_referencia, 10),
    muito_satisfatorio: clampNum(o.muito_satisfatorio),
    satisfatorio: clampNum(o.satisfatorio),
    regular: clampNum(o.regular),
    ruim: clampNum(o.ruim),
    criticas_recorrentes: (o.criticas_recorrentes || [])
      .slice(0, 30)
      .map((x) => clampStr(x, 300))
      .filter(Boolean),
    pontos_elogiados: (o.pontos_elogiados || [])
      .slice(0, 30)
      .map((x) => clampStr(x, 300))
      .filter(Boolean),
    publico: true,
  };
  const analise = clampStr(o.analise, 1500);
  if (analise) {
    base.analise = analise;
  } else if (forUpdate) {
    base.analise = deleteField();
  }
  return base;
}

function sanitizeAlerta(a: AlertaEncaminhamento) {
  return {
    id: sanitizeId(a.id),
    data_referencia: clampStr(a.data_referencia, 10),
    prioridade: ['critica', 'alta', 'moderada', 'informativa'].includes(a.prioridade)
      ? a.prioridade
      : 'moderada',
    titulo: clampStr(a.titulo, 220) || 'Alerta',
    descricao: clampStr(a.descricao, 2000),
    responsavel: clampStr(a.responsavel, 160) || 'Gerência UPA',
    status_deliberacao: ['pendente', 'em_andamento', 'deliberado', 'resolvido'].includes(
      a.status_deliberacao
    )
      ? a.status_deliberacao
      : 'pendente',
    publico: true,
  };
}

function sanitizeContrato(c: ContratoUnidade, forUpdate = false) {
  const cleanCnpj = clampStr(c.cnpj, 24);
  const safeCnpj = cleanCnpj.length >= 11 ? cleanCnpj : '00.000.000/0000-00';
  const ordem = Math.min(100, Math.max(1, Math.round(Number(c.ordem_renovacao) || 1)));

  const base: Record<string, unknown> = {
    id: sanitizeId(c.id),
    nome_fantasia: clampStr(c.nome_fantasia, 200) || 'Contratada',
    cnpj: safeCnpj,
    valor: clampNum(c.valor),
    data_inicio: clampStr(c.data_inicio, 10),
    data_fim: clampStr(c.data_fim, 10),
    ordem_renovacao: ordem,
    publico: true,
  };

  const setOptStr = (key: string, val: string | undefined, max: number) => {
    const cleaned = clampStr(val, max);
    if (cleaned) {
      base[key] = cleaned;
    } else if (forUpdate) {
      base[key] = deleteField();
    }
  };

  setOptStr('numero_contrato', c.numero_contrato, 40);
  setOptStr('categoria', c.categoria, 120);

  if (typeof c.prazo_indeterminado === 'boolean') {
    base.prazo_indeterminado = c.prazo_indeterminado;
  } else if (forUpdate) {
    base.prazo_indeterminado = deleteField();
  }

  if (
    c.situacao_contratual &&
    ['ativo', 'distratado', 'substituido'].includes(c.situacao_contratual)
  ) {
    base.situacao_contratual = c.situacao_contratual;
  } else if (forUpdate) {
    base.situacao_contratual = deleteField();
  }

  setOptStr('objeto', c.objeto, 500);
  if (c.contrato_mae_id && c.contrato_mae_id.trim()) {
    base.contrato_mae_id = sanitizeId(c.contrato_mae_id);
  } else if (forUpdate) {
    base.contrato_mae_id = deleteField();
  }
  setOptStr('contrato_mae_rotulo', c.contrato_mae_rotulo, 260);
  setOptStr('arquivo_nome', c.arquivo_nome, 255);
  setOptStr('arquivo_tipo', c.arquivo_tipo, 120);

  if (typeof c.arquivo_tamanho === 'number' && c.arquivo_tamanho >= 0) {
    base.arquivo_tamanho = clampNum(c.arquivo_tamanho);
  } else if (forUpdate) {
    base.arquivo_tamanho = deleteField();
  }

  if (typeof c.arquivo_partes === 'number' && c.arquivo_partes >= 0) {
    base.arquivo_partes = Math.min(25, Math.max(0, Math.round(c.arquivo_partes)));
  } else if (forUpdate) {
    base.arquivo_partes = deleteField();
  }

  setOptStr('observacao', c.observacao, 1000);
  if (c.partner_id && c.partner_id.trim()) {
    base.partner_id = sanitizeId(c.partner_id.trim());
  } else if (forUpdate) {
    base.partner_id = deleteField();
  }
  setOptStr('partner_nome', c.partner_nome, 200);

  return base;
}

function sanitizeUnitPayload(unitDb: DashboardUnitDatabase, uid: string, isCreate: boolean) {
  const analises = unitDb.analises_gestao;
  const unidadeMeta: Record<string, string | number | boolean> = {
    nome: clampStr(unitDb.unidade.nome, 200) || SEED_DATABASE.unidade.nome,
    gestora: clampStr(unitDb.unidade.gestora, 200) || SEED_DATABASE.unidade.gestora,
    municipio: clampStr(unitDb.unidade.municipio, 160) || SEED_DATABASE.unidade.municipio,
    competencia_destaque:
      clampStr(unitDb.unidade.competencia_destaque, 80) ||
      SEED_DATABASE.unidade.competencia_destaque,
  };
  if (unitDb.unidade.institution_id && unitDb.unidade.institution_id.trim()) {
    unidadeMeta.institution_id = sanitizeId(unitDb.unidade.institution_id.trim());
  }
  if (unitDb.unidade.partner_id && unitDb.unidade.partner_id.trim()) {
    unidadeMeta.partner_id = sanitizeId(unitDb.unidade.partner_id.trim());
    const cleanPartnerName = clampStr(unitDb.unidade.partner_nome, 200);
    if (cleanPartnerName) {
      unidadeMeta.partner_nome = cleanPartnerName;
    }
  }
  if (
    unitDb.unidade.projeto_fase === 'em_operacao' ||
    unitDb.unidade.projeto_fase === 'prospect' ||
    unitDb.unidade.projeto_fase === 'implantacao' ||
    unitDb.unidade.projeto_fase === 'encerrado'
  ) {
    unidadeMeta.projeto_fase = unitDb.unidade.projeto_fase;
  }
  if (
    unitDb.unidade.projeto_tipo === 'gestao_unidade' ||
    unitDb.unidade.projeto_tipo === 'verba_parlamentar' ||
    unitDb.unidade.projeto_tipo === 'contrato_privado' ||
    unitDb.unidade.projeto_tipo === 'convenio_especial'
  ) {
    unidadeMeta.projeto_tipo = unitDb.unidade.projeto_tipo;
  }
  if (typeof unitDb.unidade.origem_recurso === 'string') {
    const cleanOrigem = clampStr(unitDb.unidade.origem_recurso, 240);
    if (cleanOrigem) {
      unidadeMeta.origem_recurso = cleanOrigem;
    }
  }
  if (
    typeof unitDb.unidade.valor_estimado_projeto === 'number' &&
    Number.isFinite(unitDb.unidade.valor_estimado_projeto) &&
    unitDb.unidade.valor_estimado_projeto >= 0
  ) {
    unidadeMeta.valor_estimado_projeto = clampNum(unitDb.unidade.valor_estimado_projeto);
  }
  const isoRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (
    unitDb.unidade.data_prevista_assinatura &&
    isoRegex.test(unitDb.unidade.data_prevista_assinatura.trim())
  ) {
    unidadeMeta.data_prevista_assinatura = unitDb.unidade.data_prevista_assinatura.trim();
  }
  if (unitDb.unidade.vigencia_inicio && isoRegex.test(unitDb.unidade.vigencia_inicio.trim())) {
    unidadeMeta.vigencia_inicio = unitDb.unidade.vigencia_inicio.trim();
  }
  if (unitDb.unidade.vigencia_fim && isoRegex.test(unitDb.unidade.vigencia_fim.trim())) {
    unidadeMeta.vigencia_fim = unitDb.unidade.vigencia_fim.trim();
  }
  if (
    unitDb.unidade.vigencia_proximo_reajuste &&
    isoRegex.test(unitDb.unidade.vigencia_proximo_reajuste.trim())
  ) {
    unidadeMeta.vigencia_proximo_reajuste = unitDb.unidade.vigencia_proximo_reajuste.trim();
  }
  if (
    unitDb.unidade.vigencia_modelo === 'prazo_determinado' ||
    unitDb.unidade.vigencia_modelo === '5_anos_renovavel_anual' ||
    unitDb.unidade.vigencia_modelo === '5_anos_direto_reajuste_anual' ||
    unitDb.unidade.vigencia_modelo === 'outro'
  ) {
    unidadeMeta.vigencia_modelo = unitDb.unidade.vigencia_modelo;
  }
  if (
    typeof unitDb.unidade.vigencia_meses_ciclo === 'number' &&
    Number.isFinite(unitDb.unidade.vigencia_meses_ciclo) &&
    unitDb.unidade.vigencia_meses_ciclo >= 1
  ) {
    unidadeMeta.vigencia_meses_ciclo = Math.min(240, Math.round(unitDb.unidade.vigencia_meses_ciclo));
  }
  if (typeof unitDb.unidade.vigencia_reajuste_anual === 'boolean') {
    unidadeMeta.vigencia_reajuste_anual = unitDb.unidade.vigencia_reajuste_anual;
  }
  if (
    typeof unitDb.unidade.vigencia_alerta_dias === 'number' &&
    Number.isFinite(unitDb.unidade.vigencia_alerta_dias) &&
    unitDb.unidade.vigencia_alerta_dias >= 0
  ) {
    unidadeMeta.vigencia_alerta_dias = Math.min(365, Math.round(unitDb.unidade.vigencia_alerta_dias));
  }
  if (
    unitDb.unidade.vigencia_status === 'ativo' ||
    unitDb.unidade.vigencia_status === 'renovado' ||
    unitDb.unidade.vigencia_status === 'encerrado'
  ) {
    unidadeMeta.vigencia_status = unitDb.unidade.vigencia_status;
  }
  if (typeof unitDb.unidade.vigencia_observacao === 'string') {
    const obsClean = clampStr(unitDb.unidade.vigencia_observacao, 500);
    if (obsClean) {
      unidadeMeta.vigencia_observacao = obsClean;
    }
  }

  const validChartTypes = new Set([
    'bar_vertical',
    'bar_horizontal',
    'line_target',
    'pie_donut',
    'area',
    'kpi_progress',
    'table',
  ]);
  const pickChartType = (
    key: keyof typeof SEED_DATABASE.chart_preferences
  ) => {
    const candidate = unitDb.chart_preferences?.[key];
    return candidate && validChartTypes.has(candidate)
      ? candidate
      : SEED_DATABASE.chart_preferences[key];
  };

  const payload: Record<string, unknown> = {
    unidade: unidadeMeta,
    meta_ouvidoria_pct: Math.min(100, Math.max(1, Number(unitDb.meta_ouvidoria_pct) || 80)),
    chart_preferences: {
      resumo_executivo: pickChartType('resumo_executivo'),
      visao_mensal: pickChartType('visao_mensal'),
      producao_assistencial: pickChartType('producao_assistencial'),
      servicos_agenda: pickChartType('servicos_agenda'),
      producao_medica: pickChartType('producao_medica'),
      ouvidoria: pickChartType('ouvidoria'),
      educacao_permanente: pickChartType('educacao_permanente'),
    },
    analises_gestao: {
      resumo_executivo: clampStr(analises.resumo_executivo, 3000),
      visao_mensal: clampStr(analises.visao_mensal, 3000),
      producao_assistencial: clampStr(analises.producao_assistencial, 3000),
      servicos_agenda: clampStr(analises.servicos_agenda, 3000),
      producao_medica: clampStr(analises.producao_medica, 3000),
      ouvidoria: clampStr(analises.ouvidoria, 3000),
      educacao_permanente: clampStr(analises.educacao_permanente, 3000),
      alertas_encaminhamentos: clampStr(analises.alertas_encaminhamentos, 3000),
    },
    catalogo_indicadores: (unitDb.catalogo_indicadores ?? [])
      .filter((item) => item && typeof item.nome === 'string' && item.nome.trim().length > 0)
      .slice(0, 100)
      .map((item) => {
        const clean: IndicadorCatalogoItem = {
          id: sanitizeId(item.id || `cat_${Math.random().toString(36).slice(2, 10)}`),
          nome: clampStr(item.nome, 160),
          unidade: clampStr(item.unidade, 60) || 'atendimentos',
        };
        if (item.modulo === 'resumo' || item.modulo === 'mensal' || item.modulo === 'educacao') {
          clean.modulo = item.modulo;
        }
        if (item.categoria && item.categoria.trim()) {
          clean.categoria = clampStr(item.categoria, 100);
        }
        if (typeof item.meta_padrao === 'number' && Number.isFinite(item.meta_padrao) && item.meta_padrao >= 0) {
          clean.meta_padrao = Math.round(item.meta_padrao * 100) / 100;
        }
        return clean;
      }),
    catalogo_unidades_medida: Array.from(
      new Set(
        (unitDb.catalogo_unidades_medida ?? [])
          .map((u) => clampStr(String(u ?? ''), 60))
          .filter((u) => u.length > 0)
      )
    ).slice(0, 60),
    inicializado: true,
    publico: true,
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };

  if (isCreate) {
    payload.id = sanitizeId(unitDb.id);
    payload.createdBy = uid;
    payload.createdAt = serverTimestamp();
  }

  return payload;
}

async function fetchPublicCollection<T>(path: string, maxDocs = 500): Promise<T[]> {
  try {
    const q = query(collection(db, path), where('publico', '==', true), limit(maxDocs));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function stripCloudMeta<T extends Record<string, unknown>>(docData: T): T {
  const clone = { ...docData };
  delete clone.createdBy;
  delete clone.createdAt;
  delete clone.updatedAt;
  delete clone.updatedBy;
  delete clone.publico;
  return clone;
}

const sortByDateDesc = <T extends { data_referencia: string }>(arr: T[]) =>
  [...arr].sort((a, b) => b.data_referencia.localeCompare(a.data_referencia));

function buildUnitShellFromDoc(
  uDoc: DashboardUnitDatabase & { inicializado?: boolean }
): DashboardUnitDatabase {
  const unitId = sanitizeId(uDoc.id || DEFAULT_UNIT_ID);
  return {
    id: unitId,
    version: SEED_DATABASE.version,
    unidade: {
      ...SEED_DATABASE.unidade,
      ...(uDoc.unidade || {}),
    },
    meta_ouvidoria_pct:
      typeof uDoc.meta_ouvidoria_pct === 'number'
        ? uDoc.meta_ouvidoria_pct
        : SEED_DATABASE.meta_ouvidoria_pct,
    chart_preferences: {
      ...SEED_DATABASE.chart_preferences,
      ...(uDoc.chart_preferences || {}),
    },
    analises_gestao: {
      ...SEED_DATABASE.analises_gestao,
      ...(uDoc.analises_gestao || {}),
    },
    sazonalidades: [],
    indicadores_meta: [],
    producao_especialidades: [],
    producao_medica: [],
    ouvidoria: [],
    alertas_encaminhamentos: [],
    contratos: [],
    catalogo_indicadores: Array.isArray(uDoc.catalogo_indicadores)
      ? uDoc.catalogo_indicadores
      : [],
    catalogo_unidades_medida: Array.isArray(uDoc.catalogo_unidades_medida)
      ? uDoc.catalogo_unidades_medida
      : [],
  };
}

export async function loadUnitHeadersFromCloud(
  portalUser?: PortalUser | null
): Promise<MultiUnitCloudLoadResult> {
  if (portalUser === null || (portalUser && !isPortalUserActiveAndValid(portalUser))) {
    return { initialized: false, units: [] };
  }

  let unitDocs: (DashboardUnitDatabase & { inicializado?: boolean })[] = [];

  if (!portalUser || canUserAccessAnyUnitWildcard(portalUser)) {
    unitDocs = await fetchPublicCollection<
      DashboardUnitDatabase & { inicializado?: boolean }
    >('unidades', 200);
  } else {
    const allowedIds = getPermittedViewUnitIds(portalUser);
    if (allowedIds.length === 0) {
      return { initialized: true, units: [] };
    }
    const snaps = await Promise.all(
      allowedIds.map(async (uidKey) => {
        const safeId = sanitizeId(uidKey);
        try {
          const snap = await getDoc(doc(db, 'unidades', safeId));
          return snap.exists()
            ? (snap.data() as DashboardUnitDatabase & { inicializado?: boolean })
            : null;
        } catch {
          return null;
        }
      })
    );
    unitDocs = snaps.filter(
      (item): item is DashboardUnitDatabase & { inicializado?: boolean } => item !== null
    );
  }

  const validUnits = unitDocs.filter((u) => u && u.inicializado);
  if (validUnits.length === 0) {
    return { initialized: false, units: [] };
  }

  const headers = validUnits.map(buildUnitShellFromDoc);
  headers.sort((a, b) => {
    if (a.id === DEFAULT_UNIT_ID) return -1;
    if (b.id === DEFAULT_UNIT_ID) return 1;
    return a.unidade.nome.localeCompare(b.unidade.nome, 'pt-BR');
  });

  return { initialized: true, units: headers };
}

export async function loadUnitSubcollectionsFromCloud(
  unitHeader: DashboardUnitDatabase
): Promise<DashboardUnitDatabase> {
  const unitId = sanitizeId(unitHeader.id || DEFAULT_UNIT_ID);
  const prefix = `unidades/${unitId}`;
  const [
    sazonalidadesRaw,
    indicadoresRaw,
    especialidadesRaw,
    medicaRaw,
    ouvidoriaRaw,
    alertasRaw,
    contratosRaw,
  ] = await Promise.all([
    fetchPublicCollection<Sazonalidade & Record<string, unknown>>(`${prefix}/sazonalidades`),
    fetchPublicCollection<IndicadorMeta & Record<string, unknown>>(`${prefix}/indicadores_meta`),
    fetchPublicCollection<ProducaoEspecialidade & Record<string, unknown>>(
      `${prefix}/producao_especialidades`
    ),
    fetchPublicCollection<ProducaoMedica & Record<string, unknown>>(`${prefix}/producao_medica`),
    fetchPublicCollection<OuvidoriaRegistro & Record<string, unknown>>(`${prefix}/ouvidoria`),
    fetchPublicCollection<AlertaEncaminhamento & Record<string, unknown>>(
      `${prefix}/alertas_encaminhamentos`
    ),
    fetchPublicCollection<ContratoUnidade & Record<string, unknown>>(`${prefix}/contratos`),
  ]);

  return {
    ...unitHeader,
    id: unitId,
    sazonalidades: sazonalidadesRaw.map(stripCloudMeta),
    indicadores_meta: sortByDateDesc(indicadoresRaw.map(stripCloudMeta)),
    producao_especialidades: sortByDateDesc(especialidadesRaw.map(stripCloudMeta)),
    producao_medica: sortByDateDesc(medicaRaw.map(stripCloudMeta)),
    ouvidoria: sortByDateDesc(ouvidoriaRaw.map(stripCloudMeta)),
    alertas_encaminhamentos: sortByDateDesc(alertasRaw.map(stripCloudMeta)),
    contratos: [...contratosRaw.map(stripCloudMeta)].sort((a, b) =>
      a.data_fim.localeCompare(b.data_fim)
    ),
  };
}

export async function loadUnitContractsOnlyFromCloud(
  unitIdRaw: string
): Promise<ContratoUnidade[]> {
  const unitId = sanitizeId(unitIdRaw);
  const contratosRaw = await fetchPublicCollection<ContratoUnidade & Record<string, unknown>>(
    `unidades/${unitId}/contratos`
  );
  return [...contratosRaw.map(stripCloudMeta)].sort((a, b) =>
    a.data_fim.localeCompare(b.data_fim)
  );
}

export async function loadAllUnitsFromCloud(
  portalUser?: PortalUser | null
): Promise<{ initialized: boolean; units: DashboardUnitDatabase[] }> {
  const res = await loadUnitHeadersFromCloud(portalUser);
  if (!res.initialized || res.units.length === 0) {
    return res;
  }
  const hydrated = await Promise.all(res.units.map(loadUnitSubcollectionsFromCloud));
  return { initialized: true, units: hydrated };
}

type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;

async function commitBatchedOps(ops: BatchOp[], pathForError: string): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((fn) => fn(batch));
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, pathForError);
    }
  }
}

function validateUnitPayloadPreFlight(
  payload: Record<string, unknown>,
  unitId: string,
  uid: string,
  isCreate: boolean
): string[] {
  const issues: string[] = [];
  const idRegex = /^[a-zA-Z0-9_-]+$/;
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!idRegex.test(unitId) || unitId.length > 128) issues.push(`id inválido (${unitId})`);
  if (!idRegex.test(uid) || uid.length > 128) issues.push(`uid inválido (${uid})`);

  const allowedRootKeys = new Set([
    'id',
    'unidade',
    'meta_ouvidoria_pct',
    'chart_preferences',
    'analises_gestao',
    'catalogo_indicadores',
    'catalogo_unidades_medida',
    'inicializado',
    'publico',
    'createdBy',
    'createdAt',
    'updatedBy',
    'updatedAt',
  ]);
  for (const k of Object.keys(payload)) {
    if (!allowedRootKeys.has(k)) issues.push(`campo raiz não permitido: ${k}`);
  }
  if (isCreate && payload.id !== unitId) {
    issues.push(`payload.id (${String(payload.id)}) difere de unitId (${unitId})`);
  }

  const u = payload.unidade as Record<string, unknown> | undefined;
  if (!u || typeof u !== 'object') {
    issues.push('objeto unidade ausente');
  } else {
    const allowedUnidadeKeys = new Set([
      'nome',
      'gestora',
      'municipio',
      'competencia_destaque',
      'institution_id',
      'partner_id',
      'partner_nome',
      'projeto_fase',
      'projeto_tipo',
      'origem_recurso',
      'valor_estimado_projeto',
      'data_prevista_assinatura',
      'vigencia_inicio',
      'vigencia_fim',
      'vigencia_modelo',
      'vigencia_meses_ciclo',
      'vigencia_reajuste_anual',
      'vigencia_proximo_reajuste',
      'vigencia_alerta_dias',
      'vigencia_status',
      'vigencia_observacao',
    ]);
    for (const k of Object.keys(u)) {
      if (!allowedUnidadeKeys.has(k)) issues.push(`campo unidade.${k} não permitido`);
    }
    for (const dateField of [
      'data_prevista_assinatura',
      'vigencia_inicio',
      'vigencia_fim',
      'vigencia_proximo_reajuste',
    ]) {
      const val = u[dateField];
      if (val !== undefined && val !== '' && (typeof val !== 'string' || !dateRegex.test(val))) {
        issues.push(`unidade.${dateField} inválido (${String(val)})`);
      }
    }
  }
  return issues;
}

async function saveUnitParentDoc(
  unitDb: DashboardUnitDatabase,
  uid: string,
  unitExistsInCloud: boolean
): Promise<void> {
  const unitId = sanitizeId(unitDb.id);
  const unitRef = doc(db, 'unidades', unitId);
  const path = `unidades/${unitId}`;
  const isCreate = !unitExistsInCloud;

  const writeOnce = async () => {
    const payload = sanitizeUnitPayload(unitDb, uid, isCreate);
    const preFlightIssues = validateUnitPayloadPreFlight(payload, unitId, uid, isCreate);
    if (preFlightIssues.length > 0) {
      console.error('Pré-validação de unidade detectou inconsistências:', preFlightIssues);
    }
    if (unitExistsInCloud) {
      await updateDoc(unitRef, payload);
    } else {
      await setDoc(unitRef, payload);
    }
  };

  try {
    await writeOnce();
  } catch (firstError) {
    const firstMsg = firstError instanceof Error ? firstError.message.toLowerCase() : '';
    const isPermDenied =
      firstMsg.includes('permission') || firstMsg.includes('insufficient permissions');

    // Se houve permissão negada, tenta renovar o ID Token do Firebase Auth (ex.: e-mail recém-verificado ou token expirado) e repete 1 vez
    if (isPermDenied && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        await writeOnce();
      } catch (retryError) {
        let tokenNote = '';
        try {
          const tokenRes = await auth.currentUser.getIdTokenResult();
          const tokenVerified = tokenRes.claims?.email_verified;
          const tokenEmail = tokenRes.claims?.email;
          tokenNote = ` [token email=${String(tokenEmail ?? '')}, email_verified=${String(tokenVerified)}]`;
        } catch {
          // Ignorar falha ao inspecionar claims
        }
        const enriched =
          retryError instanceof Error
            ? new Error(`${retryError.message}${tokenNote}`)
            : new Error(`${String(retryError)}${tokenNote}`);
        handleFirestoreError(
          enriched,
          unitExistsInCloud ? OperationType.UPDATE : OperationType.CREATE,
          path
        );
      }
    } else {
      handleFirestoreError(
        firstError,
        unitExistsInCloud ? OperationType.UPDATE : OperationType.CREATE,
        path
      );
    }
  }

  // Confirma leitura direta no servidor para garantir que o documento foi gravado na nuvem
  try {
    const verifiedSnap = await getDocFromServer(unitRef);
    if (!verifiedSnap.exists()) {
      throw new Error('O documento da unidade não foi confirmado no servidor após a gravação.');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

async function buildPublishSubcollectionOps(
  unitDb: DashboardUnitDatabase,
  uid: string,
  unitExistsInCloud: boolean
): Promise<BatchOp[]> {
  const unitId = sanitizeId(unitDb.id);
  const prefix = `unidades/${unitId}`;

  const [
    existingSaz,
    existingInd,
    existingEsp,
    existingMed,
    existingOuv,
    existingAl,
    existingContratos,
  ] = unitExistsInCloud
    ? await Promise.all([
        fetchPublicCollection<{ id: string }>(`${prefix}/sazonalidades`),
        fetchPublicCollection<{ id: string }>(`${prefix}/indicadores_meta`),
        fetchPublicCollection<{ id: string }>(`${prefix}/producao_especialidades`),
        fetchPublicCollection<{ id: string }>(`${prefix}/producao_medica`),
        fetchPublicCollection<{ id: string }>(`${prefix}/ouvidoria`),
        fetchPublicCollection<{ id: string }>(`${prefix}/alertas_encaminhamentos`),
        fetchPublicCollection<{ id: string }>(`${prefix}/contratos`),
      ])
    : [[], [], [], [], [], [], []];

  const ops: BatchOp[] = [];

  const syncSub = <T extends { id: string }>(
    subName: string,
    existingItems: { id: string }[],
    nextItems: T[],
    sanitizerCreate: (item: T) => Record<string, unknown>,
    sanitizerUpdate: (item: T) => Record<string, unknown>
  ) => {
    const colPath = `${prefix}/${subName}`;
    const existingSet = new Set(existingItems.map((x) => x.id));
    const nextMap = new Map(nextItems.map((x) => [sanitizeId(x.id), x]));

    existingItems.forEach((oldItem) => {
      if (!nextMap.has(oldItem.id)) {
        ops.push((b) => b.delete(doc(db, colPath, oldItem.id)));
      }
    });

    nextItems.forEach((item) => {
      const safeId = sanitizeId(item.id);
      const ref = doc(db, colPath, safeId);
      if (existingSet.has(safeId)) {
        const updatePayload = sanitizerUpdate({ ...item, id: safeId });
        delete updatePayload.id;
        ops.push((b) =>
          b.update(ref, {
            ...updatePayload,
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        ops.push((b) =>
          b.set(ref, {
            ...sanitizerCreate({ ...item, id: safeId }),
            createdBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
    });
  };

  syncSub(
    'sazonalidades',
    existingSaz,
    unitDb.sazonalidades,
    sanitizeSazonalidade,
    sanitizeSazonalidade
  );
  syncSub(
    'indicadores_meta',
    existingInd,
    unitDb.indicadores_meta,
    (x) => sanitizeIndicador(x, false),
    (x) => sanitizeIndicador(x, true)
  );
  syncSub(
    'producao_especialidades',
    existingEsp,
    unitDb.producao_especialidades,
    (x) => sanitizeProducaoEsp(x, false),
    (x) => sanitizeProducaoEsp(x, true)
  );
  syncSub(
    'producao_medica',
    existingMed,
    unitDb.producao_medica,
    sanitizeProducaoMed,
    sanitizeProducaoMed
  );
  syncSub(
    'ouvidoria',
    existingOuv,
    unitDb.ouvidoria,
    (x) => sanitizeOuvidoria(x, false),
    (x) => sanitizeOuvidoria(x, true)
  );
  syncSub(
    'alertas_encaminhamentos',
    existingAl,
    unitDb.alertas_encaminhamentos,
    sanitizeAlerta,
    sanitizeAlerta
  );
  syncSub(
    'contratos',
    existingContratos,
    unitDb.contratos || [],
    (x) => sanitizeContrato(x, false),
    (x) => sanitizeContrato(x, true)
  );

  return ops;
}

export function describeFirestoreSyncError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  let inner = raw;
  let opDetail = '';
  let pathDetail = '';
  let emailDetail = '';
  try {
    const parsed = JSON.parse(raw) as {
      error?: string;
      operationType?: string;
      path?: string | null;
      authInfo?: { email?: string | null; emailVerified?: boolean | null };
    };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      inner = parsed.error;
    }
    if (parsed?.operationType) opDetail = parsed.operationType;
    if (parsed?.path) pathDetail = parsed.path;
    if (parsed?.authInfo?.email) {
      emailDetail = `${parsed.authInfo.email}${
        parsed.authInfo.emailVerified === false ? ' (e-mail não verificado)' : ''
      }`;
    }
  } catch {
    // raw já é mensagem simples
  }
  const lower = inner.toLowerCase();
  if (lower.includes('quota exceeded') || lower.includes('resource-exhausted')) {
    return 'Limite diário do Firestore atingido. Tente novamente mais tarde.';
  }
  if (lower.includes('permission') || lower.includes('missing or insufficient permissions')) {
    const tokenMatch = inner.match(/\[token [^\]]+\]/);
    const metaParts = [
      opDetail && pathDetail ? `${opDetail} em ${pathDetail}` : pathDetail || opDetail,
      emailDetail ? `conta: ${emailDetail}` : '',
      tokenMatch ? tokenMatch[0].slice(1, -1) : '',
    ].filter(Boolean);
    const suffix = metaParts.length > 0 ? ` [${metaParts.join(' · ')}]` : '';
    return `Gravação bloqueada pelas regras de segurança do servidor para o seu usuário${suffix}. Verifique se está logado como Master Admin com e-mail verificado.`;
  }
  if (lower.includes('offline') || lower.includes('unavailable') || lower.includes('network')) {
    return 'Sem conexão estável com o servidor Firestore. Verifique a internet e tente salvar novamente.';
  }
  if (lower.includes('somente o master admin')) {
    return inner;
  }
  return fallback;
}

export async function publishAllUnitsToCloud(
  units: DashboardUnitDatabase[],
  uid: string
): Promise<void> {
  const existingUnits = await fetchPublicCollection<{ id: string }>('unidades', 200);
  const existingIds = new Set(existingUnits.map((u) => u.id));
  const nextIds = new Set(units.map((u) => sanitizeId(u.id)));

  for (const oldId of existingIds) {
    if (!nextIds.has(oldId)) {
      await deleteUnitFromCloud(oldId);
    }
  }

  for (const unit of units) {
    const safeId = sanitizeId(unit.id);
    const existsInCloud = existingIds.has(safeId);
    // Fase 1: grava e confirma o documento principal da unidade primeiro
    await saveUnitParentDoc(unit, uid, existsInCloud);
    // Fase 2: grava subcoleções somente após o documento pai existir na nuvem
    const subOps = await buildPublishSubcollectionOps(unit, uid, existsInCloud);
    if (subOps.length > 0) {
      await commitBatchedOps(subOps, `unidades/${safeId}`);
    }
    if (unit.contratos && unit.contratos.length > 0) {
      await syncPendingLocalContractFilesForUnit(safeId, unit.contratos, uid);
    }
  }
}

export async function syncUnitDiffToCloud(
  prevUnit: DashboardUnitDatabase | undefined,
  nextUnit: DashboardUnitDatabase,
  uid: string,
  cloudInitialized: boolean,
  portalUser?: PortalUser | null,
  options?: { skipSubcollectionDiff?: boolean }
): Promise<void> {
  const unitId = sanitizeId(nextUnit.id);
  const perms: UnitPermissionFlags = portalUser
    ? getEffectiveUnitPermissions(portalUser, unitId)
    : FULL_OPERATIONAL_FLAGS;

  if (!cloudInitialized || !prevUnit) {
    if (portalUser && portalUser.role !== 'master_admin') {
      throw new Error('Somente o Master Admin pode publicar uma nova unidade na nuvem.');
    }
    // Verificação direta por ID no servidor Firestore (evita cache desatualizado)
    let existsInCloud = false;
    try {
      const existingSnap = await getDocFromServer(doc(db, 'unidades', unitId));
      existsInCloud = existingSnap.exists();
    } catch (serverErr) {
      const msg = serverErr instanceof Error ? serverErr.message.toLowerCase() : '';
      if (msg.includes('offline') || msg.includes('unavailable')) {
        try {
          const cachedSnap = await getDoc(doc(db, 'unidades', unitId));
          existsInCloud = cachedSnap.exists();
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `unidades/${unitId}`);
        }
      } else {
        handleFirestoreError(serverErr, OperationType.GET, `unidades/${unitId}`);
      }
    }

    // Fase 1: grava e confirma no servidor o documento principal da unidade
    await saveUnitParentDoc(nextUnit, uid, existsInCloud);

    // Fase 2: grava subcoleções (se houver) separadamente, evitando rollback do doc pai
    const subOps = await buildPublishSubcollectionOps(nextUnit, uid, existsInCloud);
    if (subOps.length > 0) {
      await commitBatchedOps(subOps, `unidades/${unitId}`);
    }
    if (nextUnit.contratos && nextUnit.contratos.length > 0 && perms.can_upload) {
      await syncPendingLocalContractFilesForUnit(unitId, nextUnit.contratos, uid);
    }
    return;
  }

  const prefix = `unidades/${unitId}`;
  const ops: BatchOp[] = [];

  const configChanged =
    JSON.stringify(prevUnit.unidade) !== JSON.stringify(nextUnit.unidade) ||
    prevUnit.meta_ouvidoria_pct !== nextUnit.meta_ouvidoria_pct ||
    JSON.stringify(prevUnit.chart_preferences) !== JSON.stringify(nextUnit.chart_preferences) ||
    JSON.stringify(prevUnit.analises_gestao) !== JSON.stringify(nextUnit.analises_gestao) ||
    JSON.stringify(prevUnit.catalogo_indicadores ?? []) !==
      JSON.stringify(nextUnit.catalogo_indicadores ?? []) ||
    JSON.stringify(prevUnit.catalogo_unidades_medida ?? []) !==
      JSON.stringify(nextUnit.catalogo_unidades_medida ?? []);

  if (configChanged && perms.can_create_edit_goals) {
    ops.push((b) => b.update(doc(db, 'unidades', unitId), sanitizeUnitPayload(nextUnit, uid, false)));
  }

  if (options?.skipSubcollectionDiff) {
    if (ops.length > 0) {
      await commitBatchedOps(ops, prefix);
    }
    return;
  }

  const diffSub = <T extends { id: string }>(
    subName: string,
    prevArr: T[],
    nextArr: T[],
    sanitizerCreate: (item: T) => Record<string, unknown>,
    sanitizerUpdate: (item: T) => Record<string, unknown>,
    canWriteSub: boolean
  ) => {
    if (!canWriteSub && !perms.can_delete) return;
    const colPath = `${prefix}/${subName}`;
    const prevMap = new Map(prevArr.map((x) => [sanitizeId(x.id), x]));
    const nextMap = new Map(nextArr.map((x) => [sanitizeId(x.id), x]));

    if (perms.can_delete) {
      prevMap.forEach((_, id) => {
        if (!nextMap.has(id)) {
          ops.push((b) => b.delete(doc(db, colPath, id)));
        }
      });
    }

    if (canWriteSub) {
      nextArr.forEach((item) => {
        const safeId = sanitizeId(item.id);
        const prev = prevMap.get(safeId);
        const ref = doc(db, colPath, safeId);
        if (!prev) {
          ops.push((b) =>
            b.set(ref, {
              ...sanitizerCreate({ ...item, id: safeId }),
              createdBy: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
        } else if (JSON.stringify(prev) !== JSON.stringify(item)) {
          const updatePayload = sanitizerUpdate({ ...item, id: safeId });
          delete updatePayload.id;
          ops.push((b) =>
            b.update(ref, {
              ...updatePayload,
              updatedAt: serverTimestamp(),
            })
          );
        }
      });
    }
  };

  diffSub(
    'sazonalidades',
    prevUnit.sazonalidades,
    nextUnit.sazonalidades,
    sanitizeSazonalidade,
    sanitizeSazonalidade,
    perms.can_create_edit_goals
  );
  diffSub(
    'indicadores_meta',
    prevUnit.indicadores_meta,
    nextUnit.indicadores_meta,
    (x) => sanitizeIndicador(x, false),
    (x) => sanitizeIndicador(x, true),
    perms.can_create_edit_goals
  );
  diffSub(
    'producao_especialidades',
    prevUnit.producao_especialidades,
    nextUnit.producao_especialidades,
    (x) => sanitizeProducaoEsp(x, false),
    (x) => sanitizeProducaoEsp(x, true),
    perms.can_create_edit_goals
  );
  diffSub(
    'producao_medica',
    prevUnit.producao_medica,
    nextUnit.producao_medica,
    sanitizeProducaoMed,
    sanitizeProducaoMed,
    perms.can_create_edit_goals
  );
  diffSub(
    'ouvidoria',
    prevUnit.ouvidoria,
    nextUnit.ouvidoria,
    (x) => sanitizeOuvidoria(x, false),
    (x) => sanitizeOuvidoria(x, true),
    perms.can_create_edit_goals
  );
  diffSub(
    'alertas_encaminhamentos',
    prevUnit.alertas_encaminhamentos,
    nextUnit.alertas_encaminhamentos,
    sanitizeAlerta,
    sanitizeAlerta,
    perms.can_create_edit_goals
  );
  diffSub(
    'contratos',
    prevUnit.contratos || [],
    nextUnit.contratos || [],
    (x) => sanitizeContrato(x, false),
    (x) => sanitizeContrato(x, true),
    perms.can_manage_contracts
  );

  if (ops.length > 0) {
    await commitBatchedOps(ops, prefix);
  }

  // Limpar partes de arquivo de contratos excluídos e subir arquivos pendentes
  if (perms.can_delete) {
    const nextContractIds = new Set((nextUnit.contratos || []).map((c) => sanitizeId(c.id)));
    for (const prevContract of prevUnit.contratos || []) {
      const safeContractId = sanitizeId(prevContract.id);
      if (!nextContractIds.has(safeContractId)) {
        await deleteContractFileFromCloud(unitId, safeContractId);
      }
    }
  }
  if (perms.can_upload && nextUnit.contratos && nextUnit.contratos.length > 0) {
    await syncPendingLocalContractFilesForUnit(unitId, nextUnit.contratos, uid);
  }
}

export async function deleteUnitFromCloud(unitIdRaw: string): Promise<void> {
  const unitId = sanitizeId(unitIdRaw);
  const prefix = `unidades/${unitId}`;
  const subs = [
    'sazonalidades',
    'indicadores_meta',
    'producao_especialidades',
    'producao_medica',
    'ouvidoria',
    'alertas_encaminhamentos',
    'contratos',
  ];

  const ops: BatchOp[] = [];
  for (const sub of subs) {
    const docs = await fetchPublicCollection<{ id: string }>(`${prefix}/${sub}`);
    if (sub === 'contratos') {
      for (const cDoc of docs) {
        await deleteContractFileFromCloud(unitId, cDoc.id);
      }
    }
    docs.forEach((d) => {
      ops.push((b) => b.delete(doc(db, `${prefix}/${sub}`, d.id)));
    });
  }

  // Limpeza em cascata da subcoleção oficios_protocolos (metadados no Firestore)
  try {
    const oficiosSnap = await getDocs(
      query(collection(db, `${prefix}/oficios_protocolos`), limit(500))
    );
    oficiosSnap.docs.forEach((d) => {
      ops.push((b) => b.delete(d.ref));
    });
  } catch (err) {
    console.warn('Não foi possível varrer oficios_protocolos na exclusão da unidade:', err);
  }

  ops.push((b) => b.delete(doc(db, 'unidades', unitId)));
  await commitBatchedOps(ops, prefix);
}

// Re-export type compatibility alias if needed elsewhere
export type { DashboardDatabase };
