import React from 'react';
import {
  Activity,
  BarChart3,
  BarChartHorizontal,
  Gauge,
  PieChart as PieChartIcon,
  Table2,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartType } from '../types/dashboard';
import { formatDiffBR, formatNumberBR } from '../utils/temporal';

export interface ChartDataPoint {
  name: string;
  realizado: number;
  meta?: number;
  unidade?: string;
  status?: 'acima_da_meta' | 'atencao' | 'critico';
  color?: string;
  sazonalidade?: string | null;
}

interface DynamicChartProps {
  title: string;
  subtitle?: string;
  chartType: ChartType;
  onChartTypeChange?: (next: ChartType) => void;
  onSaveDefaultChartType?: () => void;
  isModifiedFromDefault?: boolean;
  data: ChartDataPoint[];
  primaryLabel?: string;
  targetLabel?: string;
  unit?: string;
  height?: number;
}

const CHART_VIEW_OPTIONS: {
  id: ChartType;
  label: string;
  Icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'bar_vertical', label: 'Barras', Icon: BarChart3 },
  { id: 'bar_horizontal', label: 'Horizontal', Icon: BarChartHorizontal },
  { id: 'line_target', label: 'Linha', Icon: TrendingUp },
  { id: 'area', label: 'Área', Icon: Activity },
  { id: 'kpi_progress', label: 'Progresso', Icon: Gauge },
  { id: 'pie_donut', label: 'Rosca', Icon: PieChartIcon },
  { id: 'table', label: 'Tabela', Icon: Table2 },
];

function getSemanticBarColor(item: ChartDataPoint, index: number): string {
  if (item.color) return item.color;
  if (item.status === 'acima_da_meta') return '#0D9488';
  if (item.status === 'atencao') return '#D97706';
  if (item.status === 'critico') return '#DC2626';
  const palette = ['#00609e', '#0D9488', '#48a6f7', '#D97706', '#64748B', '#DC2626'];
  return palette[index % palette.length];
}

function CustomTooltip({
  active,
  payload,
  label,
  primaryLabel,
  targetLabel,
  unit,
}: {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    payload?: ChartDataPoint;
  }>;
  label?: string;
  primaryLabel: string;
  targetLabel: string;
  unit: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  const realizado = point?.realizado ?? 0;
  const meta = point?.meta;
  const pointUnit = point?.unidade || unit;
  const diffRaw = meta !== undefined && meta > 0 ? realizado - meta : null;
  const atingPct =
    meta !== undefined && meta > 0 ? Number(((realizado / meta) * 100).toFixed(1)) : null;

  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs shadow-sm">
      <p className="font-display font-semibold text-slate-900">
        {label || point?.name}
      </p>
      {point?.sazonalidade && (
        <p className="mt-0.5 text-[11px] font-medium text-rose-700">
          Período sazonal: {point.sazonalidade}
        </p>
      )}
      <div className="mt-1.5 space-y-1 tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600">{primaryLabel}:</span>
          <span className="font-mono font-semibold text-slate-900">
            {formatNumberBR(realizado, pointUnit === '%' ? 1 : 0)} {pointUnit}
          </span>
        </div>
        {meta !== undefined && meta > 0 && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-600">{targetLabel}:</span>
            <span className="font-mono font-medium text-slate-700">
              {formatNumberBR(meta, pointUnit === '%' ? 1 : 0)} {pointUnit}
            </span>
          </div>
        )}
        {diffRaw !== null && atingPct !== null && (
          <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1">
            <span className="text-slate-500">Diferença / Ating.:</span>
            <span
              className={`font-mono font-semibold ${
                atingPct >= 100
                  ? 'text-teal-700'
                  : atingPct >= 80
                  ? 'text-amber-700'
                  : 'text-red-700'
              }`}
            >
              {formatDiffBR(diffRaw)} ({atingPct}%)
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export const DynamicChart: React.FC<DynamicChartProps> = ({
  title,
  subtitle,
  chartType,
  onChartTypeChange,
  onSaveDefaultChartType,
  isModifiedFromDefault = false,
  data,
  primaryLabel = 'Realizado',
  targetLabel = 'Meta',
  unit = '',
  height = 330,
}) => {
  if (data.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h3 className="font-display text-base font-semibold text-slate-900">{title}</h3>
        {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
        <div className="mt-6 flex h-44 flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 text-center">
          <p className="text-sm font-medium text-slate-700">
            Nenhum dado disponível para os filtros selecionados.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Adicione registros na Área Administrativa ou ajuste os filtros para visualizar os indicadores.
          </p>
        </div>
      </div>
    );
  }

  const hasMeta = data.some((d) => d.meta !== undefined && d.meta > 0);
  const avgMeta = hasMeta
    ? Number(
        (
          data.reduce((acc, d) => acc + (d.meta ?? 0), 0) /
          Math.max(1, data.filter((d) => d.meta && d.meta > 0).length)
        ).toFixed(1)
      )
    : undefined;

  // Smart fallback: a single data point in a line or area chart renders as an isolated dot.
  // Automatically present it as a crisp side-by-side comparison bar chart unless overridden.
  const isSinglePoint = data.length === 1;
  const autoConvertedFromLine =
    isSinglePoint && (chartType === 'line_target' || chartType === 'area');
  const effectiveChartType: ChartType = autoConvertedFromLine ? 'bar_vertical' : chartType;

  const formatXAxisLabel = (val: string) => {
    const limit = isSinglePoint ? 44 : data.length <= 4 ? 26 : data.length <= 8 ? 18 : 14;
    return val.length > limit ? `${val.slice(0, limit - 1)}…` : val;
  };

  // For single-point bar chart with Meta, show a dedicated 2-bar comparison (Realizado vs Meta)
  const singleBarData: ChartDataPoint[] | null =
    isSinglePoint && hasMeta && effectiveChartType === 'bar_vertical'
      ? [
          {
            name: primaryLabel,
            realizado: data[0].realizado,
            meta: data[0].meta,
            unidade: data[0].unidade || unit,
            status: data[0].status,
            sazonalidade: data[0].sazonalidade,
          },
          {
            name: targetLabel,
            realizado: data[0].meta ?? 0,
            unidade: data[0].unidade || unit,
            color: '#94A3B8',
          },
        ]
      : null;

  return (
    <div
      className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6"
      data-pdf-chart="true"
      data-chart-title={title}
    >
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          {autoConvertedFromLine && (
            <p className="mt-1 text-[11px] font-medium text-[#00609e]">
              Apenas 1 período no recorte selecionado — exibindo automaticamente em barras comparativas para melhor leitura.
            </p>
          )}
        </div>

        <div className="flex flex-col items-start gap-2 lg:items-end">
          {onChartTypeChange && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="tablist"
                aria-label="Selecionar tipo de gráfico"
                className="flex flex-wrap items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5"
              >
                {CHART_VIEW_OPTIONS.map((opt) => {
                  const Icon = opt.Icon;
                  const active = chartType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onChartTypeChange(opt.id)}
                      className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#00609e] text-white shadow-xs'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="hidden sm:inline">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {onSaveDefaultChartType && isModifiedFromDefault && (
                <button
                  type="button"
                  onClick={onSaveDefaultChartType}
                  className="inline-flex h-8 items-center rounded-lg border border-[#00609e]/30 bg-sky-50 px-2.5 text-[11px] font-semibold text-[#00609e] hover:bg-sky-100 whitespace-nowrap cursor-pointer"
                >
                  Salvar padrão
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-teal-600" />
              Na meta (&ge;100%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-600" />
              Atenção (80–99%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-red-600" />
              Crítico (&lt;80%)
            </span>
          </div>
        </div>
      </div>

      {effectiveChartType === 'kpi_progress' && (
        <div className={`grid grid-cols-1 gap-4 ${data.length > 1 ? 'md:grid-cols-2' : ''}`}>
          {data.map((item, idx) => {
            const rawPct =
              item.meta && item.meta > 0
                ? Number(((item.realizado / item.meta) * 100).toFixed(1))
                : 100;
            const diff = item.meta && item.meta > 0 ? item.realizado - item.meta : 0;
            const barColor =
              item.status === 'critico'
                ? 'bg-red-600'
                : item.status === 'atencao'
                ? 'bg-amber-600'
                : 'bg-teal-600';
            const statusText =
              item.status === 'critico'
                ? 'Crítico'
                : item.status === 'atencao'
                ? 'Atenção'
                : 'Acima da meta';
            const statusTextClass =
              item.status === 'critico'
                ? 'text-red-700'
                : item.status === 'atencao'
                ? 'text-amber-700'
                : 'text-teal-700';

            return (
              <div
                key={`${item.name}-${idx}`}
                className="rounded-lg border border-slate-200 bg-slate-50/50 p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium text-slate-900">{item.name}</p>
                  <span className={`shrink-0 text-xs font-semibold ${statusTextClass}`}>
                    {statusText}
                  </span>
                </div>
                <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                  <span className="font-mono text-2xl font-semibold text-slate-900">
                    {formatNumberBR(item.realizado, (item.unidade || unit) === '%' ? 1 : 0)}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      {item.unidade || unit}
                    </span>
                  </span>
                  {item.meta !== undefined && item.meta > 0 && (
                    <span className="font-mono text-xs text-slate-500">
                      Meta: {formatNumberBR(item.meta)} · Dif: {formatDiffBR(diff)} ({rawPct}%)
                    </span>
                  )}
                </div>
                <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full transition-all ${barColor}`}
                    style={{ width: `${Math.min(100, Math.max(2, rawPct))}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {effectiveChartType === 'table' && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-2.5 pr-4">Indicador / Item</th>
                <th className="px-4 py-2.5 text-right">{primaryLabel}</th>
                {hasMeta && <th className="px-4 py-2.5 text-right">{targetLabel}</th>}
                {hasMeta && <th className="px-4 py-2.5 text-right">Diferença</th>}
                {hasMeta && <th className="pl-4 py-2.5 text-right">Atingimento</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {data.map((row, idx) => {
                const pct =
                  row.meta && row.meta > 0
                    ? Number(((row.realizado / row.meta) * 100).toFixed(1))
                    : null;
                const diff = row.meta && row.meta > 0 ? row.realizado - row.meta : null;
                return (
                  <tr key={`${row.name}-${idx}`} className="hover:bg-slate-50/80">
                    <td className="py-2.5 pr-4 font-medium text-slate-800">{row.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-900">
                      {formatNumberBR(row.realizado, (row.unidade || unit) === '%' ? 1 : 0)}{' '}
                      {row.unidade || unit}
                    </td>
                    {hasMeta && (
                      <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                        {row.meta
                          ? `${formatNumberBR(row.meta, (row.unidade || unit) === '%' ? 1 : 0)} ${
                              row.unidade || unit
                            }`
                          : '—'}
                      </td>
                    )}
                    {hasMeta && (
                      <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                        {diff !== null ? formatDiffBR(diff) : '—'}
                      </td>
                    )}
                    {hasMeta && (
                      <td className="pl-4 py-2.5 text-right font-mono font-semibold">
                        {pct !== null ? (
                          <span
                            className={
                              pct >= 100
                                ? 'text-teal-700'
                                : pct >= 80
                                ? 'text-amber-700'
                                : 'text-red-700'
                            }
                          >
                            {pct}%
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {effectiveChartType === 'bar_vertical' && (
        <div className="space-y-2">
          {singleBarData && (
            <p className="text-center text-xs font-medium text-slate-700">
              {data[0].name}
              {data[0].meta && data[0].meta > 0
                ? ` · Atingimento: ${((data[0].realizado / data[0].meta) * 100).toFixed(1)}% (${formatDiffBR(
                    data[0].realizado - data[0].meta
                  )})`
                : ''}
            </p>
          )}
          <div style={{ width: '100%', height }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={singleBarData || data}
                margin={{ top: 24, right: 20, left: 8, bottom: 16 }}
                barCategoryGap={singleBarData ? '32%' : '20%'}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: '#334155', fontSize: 11.5 }}
                  tickLine={false}
                  axisLine={{ stroke: '#CBD5E1' }}
                  interval={0}
                  tickFormatter={formatXAxisLabel}
                />
                <YAxis
                  tick={{ fill: '#475569', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val: number) => formatNumberBR(val)}
                />
                <Tooltip
                  content={
                    <CustomTooltip
                      primaryLabel={primaryLabel}
                      targetLabel={targetLabel}
                      unit={unit}
                    />
                  }
                />
                {!singleBarData && <Legend wrapperStyle={{ fontSize: 12 }} />}
                <Bar
                  dataKey="realizado"
                  name={primaryLabel}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={singleBarData ? 92 : 48}
                >
                  {(singleBarData || data).map((entry, idx) => (
                    <Cell key={`cell-${idx}`} fill={getSemanticBarColor(entry, idx)} />
                  ))}
                  {data.length <= 10 && (
                    <LabelList
                      dataKey="realizado"
                      position="top"
                      formatter={(val: unknown) =>
                        formatNumberBR(Number(val) || 0, unit === '%' ? 1 : 0)
                      }
                      style={{ fill: '#0F172A', fontSize: 11, fontWeight: 600 }}
                    />
                  )}
                </Bar>
                {!singleBarData && hasMeta && (
                  <Bar
                    dataKey="meta"
                    name={targetLabel}
                    fill="#94A3B8"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={32}
                  />
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {effectiveChartType === 'bar_horizontal' && (
        <div style={{ width: '100%', height: Math.max(height, data.length * 52 + 60) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 12, right: 48, left: 16, bottom: 12 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fill: '#475569', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: '#CBD5E1' }}
                tickFormatter={(val: number) => formatNumberBR(val)}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={185}
                tick={{ fill: '#334155', fontSize: 11.5 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: string) =>
                  val.length > 28 ? `${val.slice(0, 26)}…` : val
                }
              />
              <Tooltip
                content={
                  <CustomTooltip
                    primaryLabel={primaryLabel}
                    targetLabel={targetLabel}
                    unit={unit}
                  />
                }
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="realizado" name={primaryLabel} radius={[0, 5, 5, 0]} barSize={22}>
                {data.map((entry, idx) => (
                  <Cell key={`hcell-${idx}`} fill={getSemanticBarColor(entry, idx)} />
                ))}
                {data.length <= 12 && (
                  <LabelList
                    dataKey="realizado"
                    position="right"
                    formatter={(val: unknown) =>
                      formatNumberBR(Number(val) || 0, unit === '%' ? 1 : 0)
                    }
                    style={{ fill: '#0F172A', fontSize: 11, fontWeight: 600 }}
                  />
                )}
              </Bar>
              {hasMeta && (
                <Bar
                  dataKey="meta"
                  name={targetLabel}
                  fill="#CBD5E1"
                  radius={[0, 5, 5, 0]}
                  barSize={14}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {effectiveChartType === 'line_target' && (
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 22, right: 24, left: 8, bottom: 16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: '#475569', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: '#CBD5E1' }}
                tickFormatter={formatXAxisLabel}
              />
              <YAxis
                tick={{ fill: '#475569', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: number) => formatNumberBR(val)}
              />
              <Tooltip
                content={
                  <CustomTooltip
                    primaryLabel={primaryLabel}
                    targetLabel={targetLabel}
                    unit={unit}
                  />
                }
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line
                type="monotone"
                dataKey="realizado"
                name={primaryLabel}
                stroke="#00609e"
                strokeWidth={2.5}
                dot={{ r: 5, fill: '#00609e', strokeWidth: 2, stroke: '#FFFFFF' }}
                activeDot={{ r: 7 }}
              >
                {data.length <= 12 && (
                  <LabelList
                    dataKey="realizado"
                    position="top"
                    offset={10}
                    formatter={(val: unknown) =>
                      formatNumberBR(Number(val) || 0, unit === '%' ? 1 : 0)
                    }
                    style={{ fill: '#0F172A', fontSize: 11, fontWeight: 600 }}
                  />
                )}
              </Line>
              {hasMeta && (
                <Line
                  type="monotone"
                  dataKey="meta"
                  name={targetLabel}
                  stroke="#D97706"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={{ r: 3, fill: '#D97706', strokeWidth: 0 }}
                />
              )}
              {!hasMeta && avgMeta !== undefined && (
                <ReferenceLine
                  y={avgMeta}
                  stroke="#D97706"
                  strokeDasharray="6 4"
                  label={{ value: 'Meta', position: 'right', fill: '#D97706', fontSize: 11 }}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {effectiveChartType === 'area' && (
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 22, right: 24, left: 8, bottom: 16 }}>
              <defs>
                <linearGradient id="hemeraAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#00609e" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#48a6f7" stopOpacity={0.04} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: '#475569', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: '#CBD5E1' }}
                tickFormatter={formatXAxisLabel}
              />
              <YAxis
                tick={{ fill: '#475569', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: number) => formatNumberBR(val)}
              />
              <Tooltip
                content={
                  <CustomTooltip
                    primaryLabel={primaryLabel}
                    targetLabel={targetLabel}
                    unit={unit}
                  />
                }
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Area
                type="monotone"
                dataKey="realizado"
                name={primaryLabel}
                stroke="#00609e"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#hemeraAreaGrad)"
                dot={{ r: 4, fill: '#00609e', strokeWidth: 2, stroke: '#FFFFFF' }}
              >
                {data.length <= 12 && (
                  <LabelList
                    dataKey="realizado"
                    position="top"
                    offset={10}
                    formatter={(val: unknown) =>
                      formatNumberBR(Number(val) || 0, unit === '%' ? 1 : 0)
                    }
                    style={{ fill: '#0F172A', fontSize: 11, fontWeight: 600 }}
                  />
                )}
              </Area>
              {hasMeta && (
                <Line
                  type="monotone"
                  dataKey="meta"
                  name={targetLabel}
                  stroke="#D97706"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  dot={false}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {effectiveChartType === 'pie_donut' && (
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={
                  isSinglePoint && hasMeta && (data[0].meta ?? 0) > data[0].realizado
                    ? [
                        {
                          name: `${primaryLabel} (${data[0].name})`,
                          realizado: data[0].realizado,
                          meta: data[0].meta,
                          unidade: data[0].unidade || unit,
                          status: data[0].status,
                        },
                        {
                          name: 'Restante para a Meta',
                          realizado: Number(((data[0].meta ?? 0) - data[0].realizado).toFixed(2)),
                          unidade: data[0].unidade || unit,
                          color: '#E2E8F0',
                        },
                      ]
                    : data
                }
                dataKey="realizado"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={64}
                outerRadius={104}
                paddingAngle={2}
              >
                {(isSinglePoint && hasMeta && (data[0].meta ?? 0) > data[0].realizado
                  ? [
                      {
                        name: `${primaryLabel} (${data[0].name})`,
                        realizado: data[0].realizado,
                        status: data[0].status,
                      },
                      {
                        name: 'Restante para a Meta',
                        realizado: (data[0].meta ?? 0) - data[0].realizado,
                        color: '#E2E8F0',
                      },
                    ]
                  : data
                ).map((entry, idx) => (
                  <Cell key={`pcell-${idx}`} fill={getSemanticBarColor(entry, idx)} />
                ))}
              </Pie>
              <Tooltip
                content={
                  <CustomTooltip
                    primaryLabel={primaryLabel}
                    targetLabel={targetLabel}
                    unit={unit}
                  />
                }
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
            </PieChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
};
