import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { buildScanHistoryChartData, type ScanHistoryPoint } from '../../back/lib/scanner-core';
import type { ScanRecord } from '../../back/types/linkpulse';

interface ScanHistoryChartsProps {
  history: ScanRecord[];
  currentScan: ScanRecord | null;
  activeJobId: string | null;
  onSelectScan: (scan: ScanRecord) => void;
  isDark: boolean;
}

type BrokenMetricMode = 'count' | 'ratio';

function normalizeTargetKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.protocol}//${parsed.hostname.toLowerCase()}${parsed.port ? `:${parsed.port}` : ''}${pathname}${parsed.search}`;
  } catch {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, '');
  }
}

interface TooltipPayloadItem {
  payload?: ScanHistoryPoint;
}

function HealthTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;

  return (
    <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 rounded-md px-3.5 py-2.5 shadow-lg text-xs space-y-1">
      <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100 max-w-[220px] truncate">
        {point.targetUrl}
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-zinc-500 dark:text-zinc-400">Índice de Salud:</span>
        <span
          className={`font-bold ${
            point.healthScore >= 80
              ? 'text-emerald-600 dark:text-emerald-400'
              : point.healthScore >= 50
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-red-600 dark:text-red-400'
          }`}
        >
          {point.healthScore}/100
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
        <span>Origen: {point.source}</span>
        <span>{point.label}</span>
      </div>
    </div>
  );
}

function BrokenLinksTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;

  return (
    <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 rounded-md px-3.5 py-2.5 shadow-lg text-xs space-y-1">
      <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100 max-w-[220px] truncate">
        {point.targetUrl}
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-zinc-500 dark:text-zinc-400">Enlaces rotos:</span>
        <span
          className={`font-bold ${
            point.brokenLinks > 0
              ? 'text-red-600 dark:text-red-400'
              : 'text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {point.brokenLinks} de {point.totalLinks} ({point.brokenRatioPct.toFixed(1)}%)
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
        <span>Origen: {point.source}</span>
        <span>{point.label}</span>
      </div>
    </div>
  );
}

export function ScanHistoryCharts({
  history,
  currentScan,
  activeJobId,
  onSelectScan,
  isDark,
}: ScanHistoryChartsProps) {
  const [brokenMode, setBrokenMode] = useState<BrokenMetricMode>('count');

  const activeTargetUrl = currentScan?.target_url ?? null;
  const activeTargetKey = useMemo(
    () => (activeTargetUrl ? normalizeTargetKey(activeTargetUrl) : null),
    [activeTargetUrl],
  );

  // Ensure a freshly completed currentScan appears immediately even before refreshHistory() resolves
  const mergedHistory = useMemo(() => {
    if (!currentScan || currentScan.status !== 'COMPLETED') return history;
    const exists = history.some((item) => item.job_id === currentScan.job_id);
    if (exists) {
      return history.map((item) => (item.job_id === currentScan.job_id ? currentScan : item));
    }
    return [currentScan, ...history];
  }, [history, currentScan]);

  const activeMode = currentScan?.metrics?.scan_mode ?? 'quick';

  const targetCompletedHistory = useMemo(() => {
    if (!activeTargetKey) return [];
    return mergedHistory.filter(
      (item) =>
        item.status === 'COMPLETED' &&
        normalizeTargetKey(item.target_url) === activeTargetKey &&
        (item.metrics?.scan_mode ?? 'quick') === activeMode,
    );
  }, [mergedHistory, activeTargetKey, activeMode]);

  const chartData = useMemo(
    () => buildScanHistoryChartData(targetCompletedHistory, 12),
    [targetCompletedHistory],
  );

  const scanById = useMemo(() => {
    const map = new Map<string, ScanRecord>();
    for (const item of mergedHistory) {
      map.set(item.job_id, item);
    }
    return map;
  }, [mergedHistory]);

  if (!activeTargetKey || chartData.length === 0) {
    return null;
  }

  const gridStroke = isDark ? '#27272A' : '#E4E4E7';
  const tickColor = isDark ? '#A1A1AA' : '#52525B';
  const accentStroke = isDark ? '#F59E0B' : '#D97706';
  const dotStroke = isDark ? '#111114' : '#FFFFFF';
  const refLineStroke = isDark ? '#10B981' : '#15803D';
  const cursorFill = isDark ? 'rgba(245, 158, 11, 0.08)' : 'rgba(24, 24, 27, 0.05)';

  const handleSelectJob = (jobId?: string) => {
    if (!jobId) return;
    const match = scanById.get(jobId);
    if (match) onSelectScan(match);
  };

  const avgHealth = Math.round(
    chartData.reduce((acc, p) => acc + p.healthScore, 0) / chartData.length,
  );
  const totalBroken = chartData.reduce((acc, p) => acc + p.brokenLinks, 0);

  return (
    <section className="space-y-3" aria-label="Historial gráfico de escaneos">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Historial en modo {activeMode === 'deep' ? 'profundo' : 'rápido'} ({chartData.length})
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
            Evolución de{' '}
            <span className="font-mono text-zinc-700 dark:text-zinc-300">{activeTargetUrl}</span>.
            Haz clic en un punto o barra para cargar esa auditoría.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
          <span>Salud media: {avgHealth}/100</span>
          <span aria-hidden="true">·</span>
          <span>Rotos acumulados: {totalBroken}</span>
        </div>
      </div>

      {/* Unified Architectural 2-Column Split Frame */}
      <div className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
        {/* Gráfico 1: Índice de Salud */}
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Evolución del Índice de Salud
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Escala 0 a 100 · Umbral saludable en 80
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400 tabular-nums whitespace-nowrap">
              Último: {chartData[chartData.length - 1].healthScore}/100
            </span>
          </div>

          <div className="h-[220px] w-full" data-testid="health-history-chart">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart
                data={chartData}
                margin={{ top: 8, right: 20, left: -16, bottom: 0 }}
                onClick={(state) => {
                  const idx =
                    typeof state?.activeTooltipIndex === 'number'
                      ? state.activeTooltipIndex
                      : -1;
                  if (idx >= 0 && chartData[idx]) {
                    handleSelectJob(chartData[idx].jobId);
                  }
                }}
              >
                <defs>
                  <linearGradient id="linkpulseHealthAmberGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={accentStroke} stopOpacity={isDark ? 0.28 : 0.2} />
                    <stop offset="95%" stopColor={accentStroke} stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  padding={{ left: 22, right: 22 }}
                  tick={{ fontSize: 11, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  tick={{ fontSize: 11, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine
                  y={80}
                  stroke={refLineStroke}
                  strokeDasharray="4 4"
                  strokeOpacity={0.65}
                />
                <Tooltip content={<HealthTooltip />} />
                <Area
                  type="monotone"
                  dataKey="healthScore"
                  name="Índice de Salud"
                  stroke={accentStroke}
                  strokeWidth={2.25}
                  fill="url(#linkpulseHealthAmberGrad)"
                  dot={{ r: 4, fill: accentStroke, stroke: dotStroke, strokeWidth: 2 }}
                  activeDot={{ r: 6, fill: accentStroke, stroke: dotStroke, strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Gráfico 2: Enlaces Rotos */}
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Enlaces Rotos por Ejecución
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                {brokenMode === 'count'
                  ? 'Cantidad de enlaces con error 4xx/5xx o timeout'
                  : 'Porcentaje de enlaces rotos sobre el total analizado'}
              </p>
            </div>

            <div
              className="flex items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md shrink-0"
              role="group"
              aria-label="Modo de visualización de enlaces rotos"
            >
              <button
                type="button"
                onClick={() => setBrokenMode('count')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  brokenMode === 'count'
                    ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                Cantidad
              </button>
              <button
                type="button"
                onClick={() => setBrokenMode('ratio')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  brokenMode === 'ratio'
                    ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                % Rotos
              </button>
            </div>
          </div>

          <div className="h-[220px] w-full" data-testid="broken-links-history-chart">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 16, left: -16, bottom: 0 }}
                onClick={(state) => {
                  const idx =
                    typeof state?.activeTooltipIndex === 'number'
                      ? state.activeTooltipIndex
                      : -1;
                  if (idx >= 0 && chartData[idx]) {
                    handleSelectJob(chartData[idx].jobId);
                  }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={brokenMode === 'ratio'}
                  domain={brokenMode === 'ratio' ? [0, 100] : [0, 'auto']}
                  tick={{ fontSize: 11, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<BrokenLinksTooltip />} cursor={{ fill: cursorFill }} />
                <Bar
                  dataKey={brokenMode === 'count' ? 'brokenLinks' : 'brokenRatioPct'}
                  name={brokenMode === 'count' ? 'Enlaces Rotos' : '% Enlaces Rotos'}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={42}
                  isAnimationActive={false}
                >
                  {chartData.map((entry) => {
                    const isSelected = entry.jobId === activeJobId;
                    const fill =
                      entry.brokenLinks === 0
                        ? isDark
                          ? '#10B981'
                          : '#15803D'
                        : isSelected
                          ? '#DC2626'
                          : '#EF4444';
                    return (
                      <Cell
                        key={entry.jobId}
                        fill={fill}
                        fillOpacity={isSelected ? 1 : 0.85}
                        className="cursor-pointer"
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </section>
  );
}
