import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarRange,
  Edit3,
  Gavel,
  MapPin,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { DashboardUnitDatabase } from '../types/dashboard';
import {
  evaluateProjetoVigencia,
  formatCurrencyBR,
  formatDateBR,
  formatNumberBR,
  getProjetoFaseLabel,
  getProjetoTipoLabel,
} from '../utils/temporal';

interface UnitSelectorViewProps {
  units: DashboardUnitDatabase[];
  cloudInitialized: boolean;
  isSyncingCloud: boolean;
  onSelectUnit: (unitId: string) => void;
  onOpenNewUnitAdmin: () => void;
  onRefreshCloud: () => void;
  canCreateUnit?: boolean;
  canEditUnit?: (unitId: string) => boolean;
  onEditUnit?: (unitId: string) => void;
  linkedPartnersCountByUnitId?: Record<string, number>;
  hydratedUnitIds?: string[];
  canOpenLicitacoes?: boolean;
  onOpenLicitacoes?: () => void;
}

export const UnitSelectorView: React.FC<UnitSelectorViewProps> = ({
  units,
  cloudInitialized,
  isSyncingCloud,
  onSelectUnit,
  onOpenNewUnitAdmin,
  onRefreshCloud,
  canCreateUnit = false,
  canEditUnit,
  onEditUnit,
  linkedPartnersCountByUnitId,
  hydratedUnitIds,
  canOpenLicitacoes = false,
  onOpenLicitacoes,
}) => {
  const [search, setSearch] = useState('');
  const [viewFilter, setViewFilter] = useState<
    'todas' | 'em_operacao' | 'prospect' | 'verba_parlamentar'
  >('todas');

  const counts = {
    todas: units.length,
    em_operacao: units.filter((u) => (u.unidade.projeto_fase || 'em_operacao') === 'em_operacao')
      .length,
    prospect: units.filter(
      (u) =>
        u.unidade.projeto_fase === 'prospect' || u.unidade.projeto_fase === 'implantacao'
    ).length,
    verba_parlamentar: units.filter((u) => u.unidade.projeto_tipo === 'verba_parlamentar').length,
  };

  const filteredUnits = units.filter((u) => {
    const fase = u.unidade.projeto_fase || 'em_operacao';
    if (viewFilter === 'em_operacao' && fase !== 'em_operacao') return false;
    if (viewFilter === 'prospect' && fase !== 'prospect' && fase !== 'implantacao') return false;
    if (viewFilter === 'verba_parlamentar' && u.unidade.projeto_tipo !== 'verba_parlamentar') {
      return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      u.unidade.nome.toLowerCase().includes(q) ||
      u.unidade.municipio.toLowerCase().includes(q) ||
      u.unidade.gestora.toLowerCase().includes(q) ||
      (u.unidade.origem_recurso || '').toLowerCase().includes(q) ||
      (u.unidade.partner_nome || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="mx-auto w-full max-w-[1160px] space-y-6 py-4">
      <div className="rounded-xl border border-[#00609e]/25 border-t-4 border-t-[#00609e] bg-gradient-to-b from-[#eef6fc]/90 to-white p-6 shadow-xs sm:p-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#00609e]">
              Hemera Gestão · Unidades, Projetos e Prospects
            </p>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Selecione a Unidade ou Projeto
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">
              Acompanhe unidades em operação, projetos de verba parlamentar e oportunidades em fase de prospect com métricas, vigências, contratos e relatórios independentes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={isSyncingCloud}
              onClick={onRefreshCloud}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {isSyncingCloud ? 'Atualizando...' : 'Atualizar da nuvem'}
            </button>
            {canOpenLicitacoes && onOpenLicitacoes && (
              <button
                type="button"
                onClick={onOpenLicitacoes}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#0F4C5C]/30 bg-[#e6f3f5] px-3.5 text-xs font-semibold text-[#0F4C5C] transition-colors hover:bg-[#d4eaee] cursor-pointer"
              >
                <Gavel className="h-3.5 w-3.5" />
                Licitações
              </button>
            )}
            {canCreateUnit && (
              <button
                type="button"
                onClick={onOpenNewUnitAdmin}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#004b7d] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Nova Unidade / Projeto
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
              {(
                [
                  { id: 'todas', label: `Todas (${counts.todas})` },
                  { id: 'em_operacao', label: `Em Operação (${counts.em_operacao})` },
                  { id: 'prospect', label: `Prospects / Implantação (${counts.prospect})` },
                  { id: 'verba_parlamentar', label: `Verba Parlamentar (${counts.verba_parlamentar})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    viewFilter === tab.id
                      ? 'bg-[#00609e] text-white'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-400">
              {cloudInitialized ? 'Nuvem sincronizada' : 'Base local'}
            </span>
          </div>

          {units.length > 1 && (
            <div className="relative w-full lg:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar unidade, emenda ou município..."
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pr-3 pl-8 text-xs text-slate-900 outline-none transition-colors focus:border-[#00609e] focus:bg-white"
              />
            </div>
          )}
        </div>
      </div>

      {filteredUnits.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">
            {units.length === 0
              ? 'Nenhuma unidade ou projeto está liberado para o seu usuário no momento. Solicite a liberação ao Master Admin.'
              : 'Nenhuma unidade ou projeto encontrado para o filtro informado.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filteredUnits.map((unit) => {
            const totalRecords =
              unit.indicadores_meta.length +
              unit.producao_especialidades.length +
              unit.producao_medica.length +
              unit.ouvidoria.length;
            const activeAlerts = unit.alertas_encaminhamentos.filter(
              (a) => a.status_deliberacao !== 'resolvido'
            ).length;
            const vig = evaluateProjetoVigencia(unit.unidade);
            const vigDot =
              vig.level === 'verde'
                ? 'bg-emerald-500'
                : vig.level === 'amarelo'
                ? 'bg-amber-500'
                : vig.level === 'vermelho'
                ? 'bg-red-500'
                : 'bg-slate-300';
            const vigBox =
              vig.level === 'verde'
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : vig.level === 'amarelo'
                ? 'border-amber-200 bg-amber-50/80 text-amber-900'
                : vig.level === 'vermelho'
                ? 'border-red-200 bg-red-50/80 text-red-900'
                : 'border-slate-200 bg-slate-50 text-slate-600';

            return (
              <div
                key={unit.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 transition-colors hover:border-[#48a6f7]/70"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#00609e]/10 text-[#00609e]">
                      <Building2 className="h-5 w-5" />
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="text-xs font-medium text-slate-500">
                        {unit.unidade.competencia_destaque}
                      </span>
                      <div className="flex flex-wrap justify-end gap-1">
                        {unit.unidade.projeto_fase &&
                          unit.unidade.projeto_fase !== 'em_operacao' && (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                unit.unidade.projeto_fase === 'prospect'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : unit.unidade.projeto_fase === 'implantacao'
                                  ? 'border-sky-200 bg-sky-50 text-[#00609e]'
                                  : 'border-slate-200 bg-slate-100 text-slate-600'
                              }`}
                            >
                              {getProjetoFaseLabel(unit.unidade.projeto_fase, true)}
                            </span>
                          )}
                        {unit.unidade.projeto_tipo &&
                          unit.unidade.projeto_tipo !== 'gestao_unidade' && (
                            <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0F4C5C]">
                              {getProjetoTipoLabel(unit.unidade.projeto_tipo, true)}
                            </span>
                          )}
                      </div>
                    </div>
                  </div>

                  <h2 className="mt-4 font-display text-lg font-bold text-slate-900">
                    {unit.unidade.nome}
                  </h2>
                  <p className="mt-1 text-xs font-medium text-slate-600">
                    {unit.unidade.gestora}
                  </p>
                  <p className="mt-1.5 inline-flex items-center gap-1 text-xs text-slate-500">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    {unit.unidade.municipio}
                  </p>
                  {unit.unidade.origem_recurso && (
                    <p className="mt-1.5 text-[11px] font-medium text-[#0F4C5C]">
                      Origem: {unit.unidade.origem_recurso}
                    </p>
                  )}
                  {unit.unidade.partner_nome && (
                    <p className="mt-1 text-[11px] text-slate-600">
                      Parceiro: <strong className="font-semibold text-slate-800">{unit.unidade.partner_nome}</strong>
                    </p>
                  )}

                  {vig.configured ? (
                    <div className={`mt-4 rounded-lg border px-3 py-2 text-[11px] ${vigBox}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${vigDot}`} />
                          {vig.label}
                        </span>
                        <CalendarRange className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      </div>
                      <p className="mt-0.5 text-[10px] opacity-85">
                        {vig.modeloLabel} · {vig.hint}
                      </p>
                      {unit.unidade.vigencia_proximo_reajuste && (
                        <p className="mt-0.5 text-[10px] font-medium opacity-90">
                          Próx. reajuste/renovação: {formatDateBR(unit.unidade.vigencia_proximo_reajuste)}
                        </p>
                      )}
                    </div>
                  ) : (unit.unidade.projeto_fase === 'prospect' ||
                      unit.unidade.projeto_fase === 'implantacao' ||
                      unit.unidade.data_prevista_assinatura ||
                      (unit.unidade.valor_estimado_projeto ?? 0) > 0) ? (
                    <div className="mt-4 rounded-lg border border-amber-200/80 bg-amber-50/50 px-3 py-2 text-[11px] text-amber-950">
                      <p className="font-semibold">
                        {getProjetoFaseLabel(unit.unidade.projeto_fase, false)}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-amber-900/90 tabular-nums">
                        {unit.unidade.valor_estimado_projeto != null &&
                          unit.unidade.valor_estimado_projeto > 0 && (
                            <span>
                              Valor previsto: <strong>{formatCurrencyBR(unit.unidade.valor_estimado_projeto)}</strong>
                            </span>
                          )}
                        {unit.unidade.data_prevista_assinatura && (
                          <span>
                            Prev.: <strong>{formatDateBR(unit.unidade.data_prevista_assinatura)}</strong>
                          </span>
                        )}
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 tabular-nums">
                    {!cloudInitialized || !hydratedUnitIds || hydratedUnitIds.includes(unit.id) ? (
                      <>
                        <div>
                          <p className="text-[11px] font-medium text-slate-500">
                            Registros na base
                          </p>
                          <p className="mt-0.5 font-mono text-base font-bold text-slate-900">
                            {formatNumberBR(totalRecords)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] font-medium text-slate-500">
                            Alertas em aberto
                          </p>
                          <p className="mt-0.5 font-mono text-base font-bold text-slate-900">
                            {formatNumberBR(activeAlerts)}
                          </p>
                        </div>
                      </>
                    ) : (
                      <div className="col-span-2 flex items-center justify-between text-[11px] text-slate-500">
                        <span>Indicadores e contratos carregados ao abrir</span>
                        <span className="font-semibold text-[#00609e]">Sob demanda</span>
                      </div>
                    )}
                  </div>
                  {linkedPartnersCountByUnitId && (linkedPartnersCountByUnitId[unit.id] || 0) > 0 && (
                    <p className="mt-2.5 text-[11px] font-medium text-[#0F4C5C]">
                      {linkedPartnersCountByUnitId[unit.id]}{' '}
                      {linkedPartnersCountByUnitId[unit.id] === 1
                        ? 'cliente/parceiro vinculado'
                        : 'clientes/parceiros vinculados'}
                    </p>
                  )}
                </div>

                <div className="mt-5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectUnit(unit.id)}
                    className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#004b7d] cursor-pointer"
                  >
                    Abrir Painel
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  {onEditUnit && (!canEditUnit || canEditUnit(unit.id)) && (
                    <button
                      type="button"
                      onClick={() => onEditUnit(unit.id)}
                      className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:border-[#0F4C5C]/40 hover:bg-slate-50 hover:text-[#0F4C5C] cursor-pointer"
                      title="Editar cadastro e vigência desta unidade"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Editar / Vigência</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
