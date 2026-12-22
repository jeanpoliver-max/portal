import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  Building2,
  CalendarClock,
  CalendarRange,
  CheckCircle2,
  FileCheck2,
  FileText,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  DashboardUnitDatabase,
  Institution,
  PortalUser,
  PublicTopicId,
} from '../types/dashboard';
import {
  InstitutionBundle,
  evaluateCndSemaphore,
  evaluateContractStatus as evaluateInstitutionContractStatus,
  listAuthorizedInstitutions,
  loadInstitutionBundle,
} from '../services/institutions';
import {
  evaluateContractStatus as evaluateUnitContractStatus,
  evaluateProjetoVigencia,
  formatCurrencyBR,
  formatDateBR,
  getProjetoFaseLabel,
  getProjetoTipoLabel,
  getSupersededContractIds,
  isClosedHistoricalContract,
} from '../utils/temporal';

export type RadarItemKind =
  | 'projeto'
  | 'contrato_unidade'
  | 'contrato_empresa'
  | 'cnd'
  | 'proposta';

type RadarLevel = 'vermelho' | 'amarelo' | 'verde';

interface RadarItem {
  id: string;
  kind: RadarItemKind;
  level: RadarLevel;
  daysRemaining: number;
  dateIso: string;
  title: string;
  subtitle: string;
  unitId?: string;
  unitName?: string;
  institution?: Institution;
  entityName?: string;
  statusLabel: string;
  hint: string;
  valor?: number | null;
}

interface RadarPrazosViewProps {
  portalUser: PortalUser;
  units: DashboardUnitDatabase[];
  canOpenInstitutions: boolean;
  onOpenUnit: (unitId: string, topic?: PublicTopicId) => void;
  onEditUnit?: (unitId: string) => void;
  onOpenInstitution: (institution: Institution) => void;
}

const KIND_META: Record<
  RadarItemKind,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  projeto: { label: 'Vigência do Projeto', icon: CalendarRange },
  contrato_unidade: { label: 'Contrato da Unidade', icon: FileText },
  contrato_empresa: { label: 'Contrato Empresa', icon: Briefcase },
  cnd: { label: 'CND / Certidão', icon: FileCheck2 },
  proposta: { label: 'Proposta / Orçamento', icon: Building2 },
};

const LEVEL_ORDER: Record<RadarLevel, number> = {
  vermelho: 0,
  amarelo: 1,
  verde: 2,
};

export const RadarPrazosView: React.FC<RadarPrazosViewProps> = ({
  portalUser,
  units,
  canOpenInstitutions,
  onOpenUnit,
  onEditUnit,
  onOpenInstitution,
}) => {
  const [companyBundles, setCompanyBundles] = useState<
    { inst: Institution; bundle: InstitutionBundle }[]
  >([]);
  const [loadedInstitutions, setLoadedInstitutions] = useState<Institution[]>([]);
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const [companyWarning, setCompanyWarning] = useState<string | null>(null);

  const [kindFilter, setKindFilter] = useState<'todos' | RadarItemKind>('todos');
  const [levelFilter, setLevelFilter] = useState<'todos' | RadarLevel>('todos');
  const [unitFilter, setUnitFilter] = useState<string>('todas');
  const [entityFilter, setEntityFilter] = useState<string>('todas');
  const [search, setSearch] = useState('');

  const portalUserRef = useRef(portalUser);
  portalUserRef.current = portalUser;

  const loadCompaniesDeadlines = useCallback(async () => {
    if (!canOpenInstitutions) {
      setCompanyBundles([]);
      setLoadedInstitutions([]);
      setCompanyWarning(null);
      return;
    }
    setLoadingCompanies(true);
    setCompanyWarning(null);
    try {
      const institutions = await listAuthorizedInstitutions(portalUserRef.current);
      setLoadedInstitutions(institutions);

      if (institutions.length === 0) {
        setCompanyBundles([]);
        return;
      }

      const results = await Promise.allSettled(
        institutions.map(async (inst) => {
          const bundle = await loadInstitutionBundle(inst.id);
          return { inst, bundle };
        })
      );

      const loaded: { inst: Institution; bundle: InstitutionBundle }[] = [];
      let failedCount = 0;

      results.forEach((res) => {
        if (res.status === 'fulfilled') {
          loaded.push(res.value);
        } else {
          failedCount += 1;
        }
      });

      setCompanyBundles(loaded);
      if (failedCount > 0) {
        setCompanyWarning(
          `${failedCount} empresa(s) não puderam ser consultadas agora. Os demais prazos foram carregados normalmente.`
        );
      }
    } catch {
      setCompanyWarning('Não foi possível carregar os prazos de Instituições e Parceiros agora.');
    } finally {
      setLoadingCompanies(false);
    }
  }, [canOpenInstitutions, portalUser.uid, portalUser.role]);

  useEffect(() => {
    void loadCompaniesDeadlines();
  }, [loadCompaniesDeadlines]);

  const companyItems = useMemo<RadarItem[]>(() => {
    const nextItems: RadarItem[] = [];
    companyBundles.forEach(({ inst, bundle }) => {
      const entityTag = inst.entity_type === 'parceiro' ? 'Parceiro' : 'Instituição';

      bundle.contracts.forEach((ctr) => {
        const ev = evaluateInstitutionContractStatus(ctr);
        const matchedUnit = ctr.unit_id
          ? units.find((u) => u.id === ctr.unit_id)
          : undefined;
        nextItems.push({
          id: `inst-ctr-${inst.id}-${ctr.id}`,
          kind: 'contrato_empresa',
          level: ev.level,
          daysRemaining: ev.daysRemaining,
          dateIso: ctr.data_fim,
          title: ctr.numero_contrato ? `Contrato ${ctr.numero_contrato}` : ctr.objeto || 'Contrato',
          subtitle: [
            `${entityTag}: ${inst.nome_fantasia}`,
            ctr.municipality_nome,
            ctr.unit_nome || matchedUnit?.unidade.nome,
          ]
            .filter(Boolean)
            .join(' · '),
          unitId: ctr.unit_id || undefined,
          unitName: ctr.unit_nome || matchedUnit?.unidade.nome,
          institution: inst,
          entityName: inst.nome_fantasia,
          statusLabel: ev.status,
          hint: ev.hint,
          valor: ctr.valor_mensal ?? ctr.valor_global ?? null,
        });
      });

      bundle.cnds
        .filter((cnd) => cnd.is_current)
        .forEach((cnd) => {
          const ev = evaluateCndSemaphore(
            cnd.data_vencimento,
            cnd.dias_para_alerta || inst.cnd_alerta_dias_padrao || 30
          );
          nextItems.push({
            id: `inst-cnd-${inst.id}-${cnd.id}`,
            kind: 'cnd',
            level: ev.level,
            daysRemaining: ev.daysRemaining,
            dateIso: cnd.data_vencimento,
            title: cnd.tipo_nome,
            subtitle: [`${entityTag}: ${inst.nome_fantasia}`, cnd.orgao_emissor]
              .filter(Boolean)
              .join(' · '),
            institution: inst,
            entityName: inst.nome_fantasia,
            statusLabel: ev.label,
            hint: ev.hint,
          });
        });

      bundle.letters
        .filter(
          (l) =>
            Boolean(l.data_validade) &&
            /^\d{4}-\d{2}-\d{2}$/.test(String(l.data_validade || '').trim())
        )
        .forEach((letter) => {
          const validade = String(letter.data_validade).trim();
          const ev = evaluateCndSemaphore(validade, 15);
          const matchedUnit = letter.unit_id
            ? units.find((u) => u.id === letter.unit_id)
            : undefined;
          nextItems.push({
            id: `inst-let-${inst.id}-${letter.id}`,
            kind: 'proposta',
            level: ev.level,
            daysRemaining: ev.daysRemaining,
            dateIso: validade,
            title: `${letter.tipo_documento || 'Ofício'} ${letter.numero_ano || ''}`.trim(),
            subtitle: [
              `${entityTag}: ${inst.nome_fantasia}`,
              letter.municipality_nome,
              letter.unit_nome || matchedUnit?.unidade.nome,
              letter.assunto,
            ]
              .filter(Boolean)
              .join(' · '),
            unitId: letter.unit_id || undefined,
            unitName: letter.unit_nome || matchedUnit?.unidade.nome,
            institution: inst,
            entityName: inst.nome_fantasia,
            statusLabel: ev.label === 'Válida' ? 'No prazo' : ev.label,
            hint: ev.hint,
            valor: letter.valor_estimado ?? null,
          });
        });
    });
    return nextItems;
  }, [companyBundles, units]);

  const unitItems = useMemo<RadarItem[]>(() => {
    const items: RadarItem[] = [];
    units.forEach((u) => {
      const vig = evaluateProjetoVigencia(u.unidade);
      const faseTag =
        u.unidade.projeto_fase && u.unidade.projeto_fase !== 'em_operacao'
          ? getProjetoFaseLabel(u.unidade.projeto_fase, true)
          : null;
      const tipoTag =
        u.unidade.projeto_tipo && u.unidade.projeto_tipo !== 'gestao_unidade'
          ? getProjetoTipoLabel(u.unidade.projeto_tipo, true)
          : null;

      if (vig.configured && u.unidade.vigencia_fim && /^\d{4}-\d{2}-\d{2}$/.test(u.unidade.vigencia_fim)) {
        const level: RadarLevel =
          vig.level === 'vermelho' || vig.level === 'amarelo' || vig.level === 'verde'
            ? vig.level
            : 'verde';
        items.push({
          id: `proj-${u.id}`,
          kind: 'projeto',
          level,
          daysRemaining: vig.daysRemaining ?? 9999,
          dateIso: u.unidade.vigencia_fim,
          title: `Projeto: ${u.unidade.nome}`,
          subtitle: [
            faseTag,
            tipoTag,
            u.unidade.gestora,
            u.unidade.municipio,
            vig.modeloLabel,
            u.unidade.origem_recurso,
          ]
            .filter(Boolean)
            .join(' · '),
          unitId: u.id,
          unitName: u.unidade.nome,
          entityName: u.unidade.partner_nome || undefined,
          statusLabel: vig.label,
          hint: vig.hint,
          valor:
            u.unidade.valor_estimado_projeto && u.unidade.valor_estimado_projeto > 0
              ? u.unidade.valor_estimado_projeto
              : null,
        });
      } else if (
        u.unidade.data_prevista_assinatura &&
        /^\d{4}-\d{2}-\d{2}$/.test(u.unidade.data_prevista_assinatura) &&
        (u.unidade.projeto_fase === 'prospect' || u.unidade.projeto_fase === 'implantacao')
      ) {
        const prevDate = u.unidade.data_prevista_assinatura;
        const ev = evaluateCndSemaphore(prevDate, 15);
        items.push({
          id: `proj-prev-${u.id}`,
          kind: 'projeto',
          level: ev.level,
          daysRemaining: ev.daysRemaining,
          dateIso: prevDate,
          title: `${faseTag || 'Prospect'}: ${u.unidade.nome}`,
          subtitle: [
            tipoTag,
            u.unidade.gestora,
            u.unidade.municipio,
            u.unidade.origem_recurso,
          ]
            .filter(Boolean)
            .join(' · '),
          unitId: u.id,
          unitName: u.unidade.nome,
          entityName: u.unidade.partner_nome || undefined,
          statusLabel:
            ev.level === 'vermelho'
              ? 'Previsão vencida'
              : ev.level === 'amarelo'
              ? 'Assinatura próxima'
              : 'Previsto',
          hint: ev.hint,
          valor:
            u.unidade.valor_estimado_projeto && u.unidade.valor_estimado_projeto > 0
              ? u.unidade.valor_estimado_projeto
              : null,
        });
      }

      const contratos = u.contratos || [];
      const superseded = getSupersededContractIds(contratos);
      contratos.forEach((c) => {
        if (superseded.has(c.id) || isClosedHistoricalContract(c) || c.prazo_indeterminado) {
          return;
        }
        const ev = evaluateUnitContractStatus(c);
        items.push({
          id: `unit-ctr-${u.id}-${c.id}`,
          kind: 'contrato_unidade',
          level: ev.nivel,
          daysRemaining: ev.dias_restantes,
          dateIso: c.data_fim,
          title: c.numero_contrato ? `${c.numero_contrato} · ${c.nome_fantasia}` : c.nome_fantasia,
          subtitle: [
            u.unidade.nome,
            c.categoria,
            c.partner_nome ? `Parceiro: ${c.partner_nome}` : null,
          ]
            .filter(Boolean)
            .join(' · '),
          unitId: u.id,
          unitName: u.unidade.nome,
          entityName: c.partner_nome || undefined,
          statusLabel: ev.rotulo,
          hint:
            ev.dias_restantes < 0
              ? `Vencido há ${Math.abs(ev.dias_restantes)} dia(s)`
              : ev.dias_restantes === 0
              ? 'Vence hoje'
              : `Vence em ${ev.dias_restantes} dia(s)`,
          valor: c.valor > 0 ? c.valor : null,
        });
      });
    });
    return items;
  }, [units]);

  const allItems = useMemo(() => {
    return [...unitItems, ...companyItems].sort((a, b) => {
      const levelDiff = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
      if (levelDiff !== 0) return levelDiff;
      if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
      return a.dateIso.localeCompare(b.dateIso);
    });
  }, [unitItems, companyItems]);

  const counts = useMemo(() => {
    let vermelho = 0;
    let amarelo = 0;
    let verde = 0;
    allItems.forEach((item) => {
      if (item.level === 'vermelho') vermelho += 1;
      else if (item.level === 'amarelo') amarelo += 1;
      else verde += 1;
    });
    return { total: allItems.length, vermelho, amarelo, verde };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((item) => {
      if (kindFilter !== 'todos' && item.kind !== kindFilter) return false;
      if (levelFilter !== 'todos' && item.level !== levelFilter) return false;
      if (unitFilter !== 'todas' && item.unitId !== unitFilter) return false;
      if (entityFilter !== 'todas') {
        const matchInst = item.institution?.id === entityFilter;
        const matchPartnerName =
          item.entityName &&
          loadedInstitutions.find((i) => i.id === entityFilter)?.nome_fantasia === item.entityName;
        if (!matchInst && !matchPartnerName) return false;
      }
      if (q) {
        const haystack = [
          item.title,
          item.subtitle,
          item.unitName,
          item.entityName,
          item.statusLabel,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, entityFilter, kindFilter, levelFilter, loadedInstitutions, search, unitFilter]);

  const hasActiveFilters =
    kindFilter !== 'todos' ||
    levelFilter !== 'todos' ||
    unitFilter !== 'todas' ||
    entityFilter !== 'todas' ||
    Boolean(search.trim());

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-xl border border-[#0277bd]/25 border-t-4 border-t-[#0277bd] bg-gradient-to-b from-[#eef8ff]/90 to-white p-6 shadow-xs">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0277bd] text-white">
              <CalendarClock className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0277bd]">
                Governança de Prazos e Vencimentos
              </p>
              <h1 className="mt-0.5 font-display text-2xl font-bold tracking-tight text-slate-900">
                Radar de Vigências e Prazos
              </h1>
              <p className="mt-1.5 max-w-2xl text-sm text-slate-600">
                Visão unificada dos vencimentos de projetos, contratos das unidades, contratos de instituições e parceiros, CNDs vigentes e validades de propostas e orçamentos — ordenada por urgência.
              </p>
            </div>
          </div>
          {canOpenInstitutions && (
            <button
              type="button"
              disabled={loadingCompanies}
              onClick={() => void loadCompaniesDeadlines()}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#0277bd]/30 bg-white px-3.5 text-xs font-semibold text-[#0277bd] transition-colors hover:bg-[#e0f3fe]/60 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingCompanies ? 'animate-spin' : ''}`} />
              {loadingCompanies ? 'Atualizando...' : 'Atualizar prazos'}
            </button>
          )}
        </div>

        {/* Summary Semaphore Cards */}
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4 tabular-nums">
          <button
            type="button"
            onClick={() => setLevelFilter('todos')}
            className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
              levelFilter === 'todos'
                ? 'border-[#0277bd] bg-[#e0f3fe]/60'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <p className="text-xs font-medium text-slate-500">Total monitorado</p>
            <p className="mt-1 font-mono text-2xl font-bold text-slate-900">{counts.total}</p>
          </button>

          <button
            type="button"
            onClick={() => setLevelFilter(levelFilter === 'vermelho' ? 'todos' : 'vermelho')}
            className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
              levelFilter === 'vermelho'
                ? 'border-red-500 bg-red-50'
                : 'border-red-200 bg-red-50/50 hover:bg-red-50'
            }`}
          >
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-800">
              <ShieldAlert className="h-3.5 w-3.5" />
              Crítico / Vencido
            </p>
            <p className="mt-1 font-mono text-2xl font-bold text-red-700">{counts.vermelho}</p>
          </button>

          <button
            type="button"
            onClick={() => setLevelFilter(levelFilter === 'amarelo' ? 'todos' : 'amarelo')}
            className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
              levelFilter === 'amarelo'
                ? 'border-amber-500 bg-amber-50'
                : 'border-amber-200 bg-amber-50/50 hover:bg-amber-50'
            }`}
          >
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5" />
              Atenção / A Vencer
            </p>
            <p className="mt-1 font-mono text-2xl font-bold text-amber-700">{counts.amarelo}</p>
          </button>

          <button
            type="button"
            onClick={() => setLevelFilter(levelFilter === 'verde' ? 'todos' : 'verde')}
            className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
              levelFilter === 'verde'
                ? 'border-emerald-500 bg-emerald-50'
                : 'border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50'
            }`}
          >
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Vigente / Em dia
            </p>
            <p className="mt-1 font-mono text-2xl font-bold text-emerald-700">{counts.verde}</p>
          </button>
        </div>

        {companyWarning && (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {companyWarning}
          </p>
        )}
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por contrato, CND, unidade ou parceiro..."
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pr-3 pl-8 text-xs text-slate-900 outline-none focus:border-[#00609e] focus:bg-white"
            />
          </div>

          <select
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as 'todos' | RadarItemKind)}
            className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
          >
            <option value="todos">Todos os tipos</option>
            <option value="projeto">Vigência do Projeto</option>
            <option value="contrato_unidade">Contrato da Unidade</option>
            <option value="contrato_empresa">Contrato Empresa / Parceiro</option>
            <option value="cnd">CND / Certidão</option>
            <option value="proposta">Proposta / Orçamento / Ofício</option>
          </select>

          <select
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
          >
            <option value="todas">Todas as unidades</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.unidade.nome}
              </option>
            ))}
          </select>

          <select
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
          >
            <option value="todas">Todas as empresas</option>
            {loadedInstitutions.map((inst) => (
              <option key={inst.id} value={inst.id}>
                {inst.entity_type === 'parceiro' ? '[Parceiro] ' : '[Inst.] '}
                {inst.nome_fantasia}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span className="tabular-nums">
            Exibindo <strong>{filteredItems.length}</strong> de <strong>{allItems.length}</strong> item(ns)
            {loadingCompanies ? ' · Consultando Instituições e Parceiros...' : ''}
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setKindFilter('todos');
                setLevelFilter('todos');
                setUnitFilter('todas');
                setEntityFilter('todas');
                setSearch('');
              }}
              className="font-semibold text-[#00609e] hover:underline cursor-pointer"
            >
              Limpar filtros
            </button>
          )}
        </div>
      </div>

      {/* Unified Urgency Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
              <th className="px-4 py-3 whitespace-nowrap">Situação</th>
              <th className="px-4 py-3 whitespace-nowrap">Tipo</th>
              <th className="min-w-[240px] px-4 py-3">Item / Vínculo</th>
              <th className="px-4 py-3 whitespace-nowrap">Vencimento</th>
              <th className="px-4 py-3 text-right whitespace-nowrap">Valor</th>
              <th className="px-4 py-3 text-right whitespace-nowrap">Acesso Rápido</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                  {loadingCompanies
                    ? 'Carregando prazos de unidades, instituições e parceiros...'
                    : 'Nenhum prazo encontrado para os filtros selecionados.'}
                </td>
              </tr>
            ) : (
              filteredItems.map((item) => {
                const KindIcon = KIND_META[item.kind].icon;
                const dotClass =
                  item.level === 'vermelho'
                    ? 'bg-red-600'
                    : item.level === 'amarelo'
                    ? 'bg-amber-500'
                    : 'bg-emerald-600';
                const textClass =
                  item.level === 'vermelho'
                    ? 'text-red-700'
                    : item.level === 'amarelo'
                    ? 'text-amber-800'
                    : 'text-emerald-800';

                return (
                  <tr key={item.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className={`inline-flex items-center gap-1.5 font-semibold ${textClass}`}>
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} />
                        <span>{item.statusLabel}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">{item.hint}</p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                        <KindIcon className="h-3.5 w-3.5 shrink-0 text-[#0F4C5C]" />
                        {KIND_META[item.kind].label}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{item.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{item.subtitle}</p>
                    </td>
                    <td className="px-4 py-3 font-mono whitespace-nowrap text-slate-800">
                      {formatDateBR(item.dateIso)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono whitespace-nowrap text-slate-800">
                      {item.valor && item.valor > 0 ? formatCurrencyBR(item.valor) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {item.kind === 'projeto' && item.unitId && onEditUnit && (
                          <button
                            type="button"
                            onClick={() => onEditUnit(item.unitId!)}
                            className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Editar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (item.institution) {
                              onOpenInstitution(item.institution);
                            } else if (item.unitId) {
                              onOpenUnit(
                                item.unitId,
                                item.kind === 'contrato_unidade' ? 'contratos' : 'resumo_executivo'
                              );
                            }
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded border border-[#00609e]/30 bg-sky-50 px-2.5 text-[11px] font-semibold text-[#00609e] hover:bg-sky-100 cursor-pointer"
                        >
                          Abrir
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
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
  );
};
