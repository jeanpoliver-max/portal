import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarRange,
  Edit3,
  MapPin,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { DashboardUnitDatabase } from '../types/dashboard';
import {
  evaluateProjetoVigencia,
  formatDateBR,
  formatNumberBR,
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
}) => {
  const [search, setSearch] = useState('');

  const filteredUnits = units.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      u.unidade.nome.toLowerCase().includes(q) ||
      u.unidade.municipio.toLowerCase().includes(q) ||
      u.unidade.gestora.toLowerCase().includes(q)
    );
  });

  return (
    <div className="mx-auto w-full max-w-[1160px] space-y-6 py-4">
      <div className="rounded-xl border border-[#00609e]/15 bg-white p-6 shadow-xs sm:p-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#00609e]">
              Hemera Gestão · Prestação de Contas em Saúde
            </p>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Selecione a Unidade de Saúde
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">
              Escolha uma das unidades autorizadas para o seu perfil para abrir os indicadores assistenciais, produção médica, pesquisa de satisfação e relatórios.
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
            {canCreateUnit && (
              <button
                type="button"
                onClick={onOpenNewUnitAdmin}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#00609e] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#004b7d] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Nova Unidade (Admin)
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-slate-500 tabular-nums">
            {units.length === 0
              ? 'Nenhuma unidade autorizada'
              : units.length === 1
              ? '1 unidade autorizada'
              : `${units.length} unidades autorizadas`}{' '}
            ·{' '}
            {cloudInitialized
              ? 'Sincronizado com Firebase Firestore'
              : 'Base operacional local'}
          </div>

          {units.length > 1 && (
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar unidade ou município..."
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
              ? 'Nenhuma unidade de saúde está liberada para o seu usuário no momento. Solicite a liberação ao Master Admin.'
              : 'Nenhuma unidade encontrada para o filtro informado.'}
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
                    <span className="text-xs font-medium text-slate-500">
                      {unit.unidade.competencia_destaque}
                    </span>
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

                  {vig.configured && (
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
                  )}

                  <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 tabular-nums">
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
