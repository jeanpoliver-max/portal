import React from 'react';
import { CalendarDays, FileDown, RotateCcw } from 'lucide-react';
import { FilterState, Sazonalidade } from '../types/dashboard';
import { formatDateBR, MESES_PT } from '../utils/temporal';

interface FilterBarProps {
  filters: FilterState;
  availableYears: number[];
  availableDays: number[];
  sazonalidades: Sazonalidade[];
  onChange: (next: FilterState) => void;
  onReset: () => void;
  onExportPdf: () => void;
  isExportingPdf: boolean;
  canDownload?: boolean;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  filters,
  availableYears,
  availableDays,
  sazonalidades,
  onChange,
  onReset,
  onExportPdf,
  isExportingPdf,
  canDownload = true,
}) => {
  const activeSeason =
    filters.sazonalidade_id !== 'todas'
      ? sazonalidades.find((s) => s.id === filters.sazonalidade_id) ?? null
      : null;

  const hasAnyFilter =
    filters.ano !== 'todos' ||
    filters.semestre !== 'todos' ||
    filters.mes !== 'todos' ||
    filters.dia !== 'todos' ||
    filters.sazonalidade_id !== 'todas';

  return (
    <section
      aria-label="Filtros Temporais e Sazonais"
      className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6 lg:px-8"
    >
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:flex lg:flex-wrap lg:items-end lg:gap-3">
          {/* Ano */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="filtro-ano"
              className="text-[11px] font-medium text-slate-500"
            >
              Ano
            </label>
            <select
              id="filtro-ano"
              value={filters.ano}
              onChange={(e) =>
                onChange({
                  ...filters,
                  ano: e.target.value === 'todos' ? 'todos' : Number(e.target.value),
                })
              }
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 outline-none transition-colors hover:border-slate-300 focus:border-teal-600 focus:bg-white"
            >
              <option value="todos">Todos os anos</option>
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          {/* Semestre */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="filtro-semestre"
              className="text-[11px] font-medium text-slate-500"
            >
              Semestre
            </label>
            <select
              id="filtro-semestre"
              value={filters.semestre}
              onChange={(e) => {
                const val = e.target.value;
                const nextSem = val === 'todos' ? 'todos' : (Number(val) as 1 | 2);
                onChange({
                  ...filters,
                  semestre: nextSem,
                  mes:
                    nextSem !== 'todos' &&
                    filters.mes !== 'todos' &&
                    ((nextSem === 1 && filters.mes > 6) || (nextSem === 2 && filters.mes <= 6))
                      ? 'todos'
                      : filters.mes,
                });
              }}
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 outline-none transition-colors hover:border-slate-300 focus:border-teal-600 focus:bg-white"
            >
              <option value="todos">Todos os semestres</option>
              <option value={1}>1º Semestre (Jan–Jun)</option>
              <option value={2}>2º Semestre (Jul–Dez)</option>
            </select>
          </div>

          {/* Mês */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="filtro-mes"
              className="text-[11px] font-medium text-slate-500"
            >
              Mês
            </label>
            <select
              id="filtro-mes"
              value={filters.mes}
              onChange={(e) => {
                const val = e.target.value;
                const nextMes = val === 'todos' ? 'todos' : Number(val);
                onChange({
                  ...filters,
                  mes: nextMes,
                  semestre:
                    nextMes !== 'todos'
                      ? nextMes <= 6
                        ? 1
                        : 2
                      : filters.semestre,
                });
              }}
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 outline-none transition-colors hover:border-slate-300 focus:border-teal-600 focus:bg-white"
            >
              <option value="todos">Todos os meses</option>
              {MESES_PT.filter((m) =>
                filters.semestre === 'todos'
                  ? true
                  : filters.semestre === 1
                  ? m.value <= 6
                  : m.value >= 7
              ).map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          {/* Dia */}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="filtro-dia"
              className="text-[11px] font-medium text-slate-500"
            >
              Dia {availableDays.length > 0 ? `(${availableDays.length} com registro)` : ''}
            </label>
            <select
              id="filtro-dia"
              value={filters.dia}
              onChange={(e) =>
                onChange({
                  ...filters,
                  dia: e.target.value === 'todos' ? 'todos' : Number(e.target.value),
                })
              }
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 outline-none transition-colors hover:border-slate-300 focus:border-teal-600 focus:bg-white"
            >
              <option value="todos">Todos os dias</option>
              {availableDays.map((d) => (
                <option key={d} value={d}>
                  Dia {String(d).padStart(2, '0')}
                </option>
              ))}
            </select>
          </div>

          {/* Sazonalidade */}
          <div className="col-span-2 flex flex-col gap-1 sm:col-span-2 lg:min-w-[230px]">
            <label
              htmlFor="filtro-sazonalidade"
              className="text-[11px] font-medium text-slate-500"
            >
              Sazonalidade / Período Festivo
            </label>
            <select
              id="filtro-sazonalidade"
              value={filters.sazonalidade_id}
              onChange={(e) =>
                onChange({
                  ...filters,
                  sazonalidade_id: e.target.value,
                })
              }
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 outline-none transition-colors hover:border-slate-300 focus:border-teal-600 focus:bg-white"
            >
              <option value="todas">Todas as sazonalidades</option>
              {sazonalidades.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nome} ({formatDateBR(s.data_inicio)} – {formatDateBR(s.data_fim)})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {hasAnyFilter && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Limpar filtros
            </button>
          )}
          {canDownload && (
            <button
              type="button"
              onClick={onExportPdf}
              disabled={isExportingPdf}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0F4C5C] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#0B3A47] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileDown className="h-3.5 w-3.5" />
              {isExportingPdf ? 'Gerando PDF...' : 'Gerar Relatório PDF'}
            </button>
          )}
        </div>
      </div>

      {/* Active Seasonality Notice */}
      {activeSeason && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
            <CalendarDays className="h-3.5 w-3.5 text-teal-700" />
            {activeSeason.nome}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-[11px] text-slate-700">
            {formatDateBR(activeSeason.data_inicio)} até {formatDateBR(activeSeason.data_fim)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-slate-600">{activeSeason.descricao}</span>
        </div>
      )}
    </section>
  );
};
