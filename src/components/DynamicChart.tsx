import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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
  data: ChartDataPoint[];
  primaryLabel?: string;
  targetLabel?: string;
  unit?: string;
  height?: number;
}

function getSemanticBarColor(item: ChartDataPoint, index: number): string {
  if (item.color) return item.color;
  if (item.status === 'acima_da_meta') return '#0D9488';
  if (item.status === 'atencao') return '#D97706';
  if (item.status === 'critico') return '#DC2626';
  const palette = ['#0F4C5C', '#0D9488', '#0284C7', '#D97706', '#64748B', '#DC2626'];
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
  data,
  primaryLabel = 'Realizado',
  targetLabel = 'Meta',
  unit = '',
  height = 320,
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

  return (
    <div
      className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6"
      data-pdf-chart="true"
      data-chart-title={title}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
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

      {chartType === 'kpi_progress' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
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
                <div className="mt-2.5 flex items-baseline justify-between gap-2 tabular-nums">
                  <span className="font-mono text-xl font-semibold text-slate-900">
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
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full ${barColor}`}
                    style={{ width: `${Math.min(100, Math.max(2, rawPct))}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {chartType === 'table' && (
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

      {chartType === 'bar_vertical' && (
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 10, right: 16, left: 4, bottom: 16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: '#475569', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: '#CBD5E1' }}
                interval={0}
                tickFormatter={(val: string) =>
                  val.length > 18 ? `${val.slice(0, 16)}…` : val
                }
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
              <Bar dataKey="realizado" name={primaryLabel} radius={[4, 4, 0, 0]} maxBarSize={46}>
                {data.map((entry, idx) => (
                  <Cell key={`cell-${idx}`} fill={getSemanticBarColor(entry, idx)} />
                ))}
              </Bar>
              {hasMeta && (
                <Bar
                  dataKey="meta"
                  name={targetLabel}
                  fill="#94A3B8"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={28}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {chartType === 'bar_horizontal' && (
        <div style={{ width: '100%', height: Math.max(height, data.length * 46 + 40) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 8, right: 24, left: 16, bottom: 8 }}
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
                width={175}
                tick={{ fill: '#334155', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: string) =>
                  val.length > 26 ? `${val.slice(0, 24)}…` : val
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
              <Bar dataKey="realizado" name={primaryLabel} radius={[0, 4, 4, 0]} barSize={20}>
                {data.map((entry, idx) => (
                  <Cell key={`hcell-${idx}`} fill={getSemanticBarColor(entry, idx)} />
                ))}
              </Bar>
              {hasMeta && (
                <Bar
                  dataKey="meta"
                  name={targetLabel}
                  fill="#CBD5E1"
                  radius={[0, 4, 4, 0]}
                  barSize={12}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {chartType === 'line_target' && (
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 12, right: 16, left: 4, bottom: 16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: '#475569', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: '#CBD5E1' }}
                tickFormatter={(val: string) =>
                  val.length > 16 ? `${val.slice(0, 14)}…` : val
                }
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
                stroke="#0F4C5C"
                strokeWidth={2.5}
                dot={{ r: 4, fill: '#0D9488', strokeWidth: 2, stroke: '#FFFFFF' }}
                activeDot={{ r: 6 }}
              />
              {hasMeta && (
                <Line
                  type="monotone"
                  dataKey="meta"
                  name={targetLabel}
                  stroke="#D97706"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={false}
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

      {chartType === 'area' && (
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 12, right: 16, left: 4, bottom: 16 }}>
              <defs>
                <linearGradient id="tealAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0D9488" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#0D9488" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: '#475569', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: '#CBD5E1' }}
                tickFormatter={(val: string) =>
                  val.length > 16 ? `${val.slice(0, 14)}…` : val
                }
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
                stroke="#0D9488"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#tealAreaGrad)"
              />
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

      {chartType === 'pie_donut' && (
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey="realizado"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={58}
                outerRadius={96}
                paddingAngle={2}
              >
                {data.map((entry, idx) => (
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
