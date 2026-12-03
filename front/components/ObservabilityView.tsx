import { useCallback, useEffect, useMemo, useState } from 'react';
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
import {
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  ContainerMetricStatus,
  ContainerTelemetryPoint,
  ObservabilitySummary,
} from '../../back/types/linkpulse';

type ContainerChartMetric = 'cpu' | 'memory' | 'up';

interface ObservabilityViewProps {
  onGoToScanner: () => void;
  isDark: boolean;
  refreshSignal: number;
}

interface LatencyPoint {
  idx: number;
  label: string;
  target: string;
  durationMs: number;
  source: 'cache' | 'worker';
}

function LatencyTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: LatencyPoint }>;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;

  return (
    <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 rounded-md px-3 py-2 shadow-lg text-xs space-y-1">
      <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100 max-w-[220px] truncate">
        {pt.target}
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
        <span className="text-zinc-500 dark:text-zinc-400">Tiempo:</span>
        <span className="font-bold text-zinc-900 dark:text-zinc-100">{pt.durationMs} ms</span>
      </div>
      <div className="flex items-center justify-between gap-4 text-[11px] text-zinc-500 dark:text-zinc-400">
        <span>{pt.source === 'cache' ? 'Desde caché' : 'Nuevo análisis'}</span>
        <span className="font-mono tabular-nums">{pt.label}</span>
      </div>
    </div>
  );
}

function LatencySeriesPanel({
  entries,
  p95Ms,
  cacheHits,
  cacheMisses,
  isDark,
}: {
  entries: ObservabilitySummary['recent_durations_ms'];
  p95Ms: number;
  cacheHits: number;
  cacheMisses: number;
  isDark: boolean;
}) {
  const data = useMemo<LatencyPoint[]>(() => {
    const ordered = [...entries].slice(0, 12).reverse();
    return ordered.map((e, i) => ({
      idx: i + 1,
      label: `#${i + 1} · ${new Date(e.timestamp).toLocaleTimeString('es-PE', {
        timeZone: 'America/Lima',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })}`,
      target: e.target,
      durationMs: e.duration_ms,
      source: e.source,
    }));
  }, [entries]);

  const stats = useMemo(() => {
    if (data.length === 0) {
      return { min: 0, avg: 0, max: 0 };
    }
    const vals = data.map((d) => d.durationMs);
    return {
      min: Math.min(...vals),
      avg: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length),
      max: Math.max(...vals),
    };
  }, [data]);

  const gridStroke = isDark ? '#27272A' : '#E4E4E7';
  const tickColor = isDark ? '#A1A1AA' : '#52525B';
  const cursorFill = isDark ? 'rgba(245, 158, 11, 0.08)' : 'rgba(24, 24, 27, 0.05)';

  return (
    <section className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
      {/* Left: Bar Chart */}
      <div className="lg:col-span-8 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Duración de auditorías (tiempo total)
          </h2>
          <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
            Últimos {data.length}
          </span>
        </div>

        {data.length === 0 ? (
          <div className="h-[180px] flex items-center justify-center text-xs text-zinc-500 dark:text-zinc-400 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-md px-4 text-center">
            Ejecuta un escaneo para ver el historial de tiempos.
          </div>
        ) : (
          <div className="h-[180px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={data} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                  unit=" ms"
                  width={62}
                />
                <Tooltip content={<LatencyTooltip />} cursor={{ fill: cursorFill }} />
                <Bar dataKey="durationMs" radius={[4, 4, 0, 0]} maxBarSize={42} isAnimationActive={false}>
                  {data.map((entry) => (
                    <Cell
                      key={`${entry.idx}-${entry.label}`}
                      fill={
                        entry.source === 'cache'
                          ? isDark
                            ? '#10B981'
                            : '#15803D'
                          : isDark
                            ? '#F59E0B'
                            : '#D97706'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400 pt-2 border-t border-zinc-200/70 dark:border-zinc-800/70">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" aria-hidden="true" />
              <span>Nuevo análisis</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" aria-hidden="true" />
              <span>Desde caché</span>
            </span>
          </div>
          <span className="font-mono tabular-nums">ms</span>
        </div>
      </div>

      {/* Right: Compact Stats Summary */}
      <div className="lg:col-span-4 bg-zinc-50/60 dark:bg-[#0D0D10] flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
        <div className="px-5 py-3.5">
          <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">Resumen</div>
        </div>

        <div className="grid grid-cols-2 divide-x divide-zinc-200 dark:divide-zinc-800 flex-1">
          <div className="p-4 flex flex-col justify-center">
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Mínimo</span>
            <span className="text-lg font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
              {stats.min} ms
            </span>
          </div>
          <div className="p-4 flex flex-col justify-center">
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Promedio</span>
            <span className="text-lg font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
              {stats.avg} ms
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 divide-x divide-zinc-200 dark:divide-zinc-800 flex-1">
          <div className="p-4 flex flex-col justify-center">
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">P95 auditoría</span>
            <span className="text-lg font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-1">
              {p95Ms} ms
            </span>
          </div>
          <div className="p-4 flex flex-col justify-center">
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">Máximo</span>
            <span className="text-lg font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
              {stats.max} ms
            </span>
          </div>
        </div>

        <div className="px-5 py-3 flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
          <span>Caché / Nuevos</span>
          <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200 font-semibold">
            {cacheHits} / {cacheMisses}
          </span>
        </div>
      </div>
    </section>
  );
}

const ROLE_LABELS: Record<ContainerMetricStatus['role'], string> = {
  proxy: 'Proxy inverso',
  api: 'API Gateway',
  worker: 'Worker escáner',
  cache: 'Caché / Cola',
  database: 'Base de datos',
  monitoring: 'Monitoreo',
};

function ContainerSeriesTooltip({
  active,
  payload,
  mode,
}: {
  active?: boolean;
  payload?: Array<{ payload?: ContainerTelemetryPoint }>;
  mode: ContainerChartMetric;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;

  return (
    <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 rounded-md px-3 py-2 shadow-lg text-xs space-y-1 font-mono tabular-nums">
      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{pt.label} (PET)</div>
      {mode === 'cpu' && (
        <>
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-500 dark:text-zinc-400 font-sans">CPU total:</span>
            <span className="font-bold text-amber-600 dark:text-amber-400">
              {pt.total_cpu_pct.toFixed(1)}%
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 text-[11px]">
            <span className="text-zinc-500 dark:text-zinc-400 font-sans">Workers:</span>
            <span className="text-zinc-800 dark:text-zinc-200">{pt.workers_cpu_pct.toFixed(1)}%</span>
          </div>
        </>
      )}
      {mode === 'memory' && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-500 dark:text-zinc-400 font-sans">RAM total:</span>
          <span className="font-bold text-emerald-600 dark:text-emerald-400">
            {pt.total_memory_mb} MB
          </span>
        </div>
      )}
      {mode === 'up' && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-500 dark:text-zinc-400 font-sans">Activos (up):</span>
          <span
            className={`font-bold ${
              pt.containers_up === pt.containers_total
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {pt.containers_up}/{pt.containers_total}
          </span>
        </div>
      )}
    </div>
  );
}

function ContainerBarTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: ContainerMetricStatus }>;
}) {
  const item = payload?.[0]?.payload;
  if (!active || !item) return null;

  const memPct = Math.min(100, Math.round((item.memory_mb / Math.max(1, item.memory_limit_mb)) * 100));

  return (
    <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 rounded-md px-3 py-2 shadow-lg text-xs space-y-1">
      <div className="flex items-center justify-between gap-4">
        <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">{item.name}</span>
        <span
          className={`font-mono text-[11px] font-semibold ${
            item.up === 1
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-red-600 dark:text-red-400'
          }`}
        >
          {item.up === 1 ? 'UP (1)' : 'DOWN (0)'}
        </span>
      </div>
      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
        {ROLE_LABELS[item.role]} · {item.network}
      </div>
      <div className="pt-1 border-t border-zinc-200/70 dark:border-zinc-800 space-y-0.5 font-mono tabular-nums text-[11px]">
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-500 dark:text-zinc-400 font-sans">CPU:</span>
          <span className="text-zinc-900 dark:text-zinc-100 font-semibold">
            {item.cpu_pct.toFixed(1)}%
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-500 dark:text-zinc-400 font-sans">Memoria:</span>
          <span className="text-zinc-900 dark:text-zinc-100 font-semibold">
            {item.memory_mb} / {item.memory_limit_mb} MB ({memPct}%)
          </span>
        </div>
      </div>
    </div>
  );
}

function ContainerMetricsPanel({
  telemetry,
  isDark,
}: {
  telemetry: ObservabilitySummary['container_telemetry'];
  isDark: boolean;
}) {
  const [metric, setMetric] = useState<ContainerChartMetric>('cpu');

  const containers = telemetry.containers;
  const series = telemetry.series;
  const upCount = containers.filter((c) => c.up === 1).length;
  const totalCount = containers.length;
  const totalCpu = containers.reduce((acc, c) => acc + c.cpu_pct, 0);
  const totalMemMb = containers.reduce((acc, c) => acc + c.memory_mb, 0);

  const gridStroke = isDark ? '#27272A' : '#E4E4E7';
  const tickColor = isDark ? '#A1A1AA' : '#52525B';
  const accentAmber = isDark ? '#F59E0B' : '#D97706';
  const accentGreen = isDark ? '#10B981' : '#15803D';
  const accentRed = '#EF4444';
  const accentCyan = isDark ? '#38BDF8' : '#0284C7';
  const cursorFill = isDark ? 'rgba(245, 158, 11, 0.08)' : 'rgba(24, 24, 27, 0.05)';

  const promqlExpression =
    metric === 'cpu'
      ? 'sum(container_cpu_usage_percent)'
      : metric === 'memory'
        ? 'sum(container_memory_usage_bytes) / 1048576'
        : 'sum(container_up)';

  const seriesStroke =
    metric === 'cpu' ? accentAmber : metric === 'memory' ? accentGreen : accentCyan;

  return (
    <section
      className="surface-panel rounded-lg overflow-hidden"
      aria-label="Estado de contenedores Prometheus"
    >
      {/* Panel Header */}
      <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Estado de contenedores
            </h2>
            <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
              · Prometheus ({telemetry.source === 'prometheus_api' ? 'PromQL API' : '/metrics'})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mt-0.5">
            <span
              className={
                upCount === totalCount
                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                  : 'text-red-600 dark:text-red-400 font-semibold'
              }
            >
              {upCount}/{totalCount} activos
            </span>
            <span aria-hidden="true">·</span>
            <span>CPU {totalCpu.toFixed(1)}%</span>
            <span aria-hidden="true">·</span>
            <span>RAM {totalMemMb} MB</span>
            <span aria-hidden="true">·</span>
            <span>Scrape {telemetry.scrape_interval_sec}s</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
          <div
            className="flex flex-wrap items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md max-w-full"
            role="group"
            aria-label="Métrica de contenedores Prometheus"
          >
            {(
              [
                ['cpu', 'CPU (%)'],
                ['memory', 'Memoria (MB)'],
                ['up', 'Disponibilidad (up)'],
              ] as Array<[ContainerChartMetric, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMetric(key)}
                className={`px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  metric === key
                    ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 2-Column Grafana-style Split Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800">
        {/* Left: Real-time Prometheus Time Series */}
        <div className="lg:col-span-7 p-5 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {metric === 'cpu'
                  ? 'Evolución de CPU del clúster'
                  : metric === 'memory'
                    ? 'Evolución de memoria residente'
                    : 'Contenedores activos en el tiempo'}
              </h3>
              <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
                {promqlExpression}
              </p>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
              {series.length} muestras
            </span>
          </div>

          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart data={series} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="lpContainerSeriesGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={seriesStroke} stopOpacity={isDark ? 0.28 : 0.2} />
                    <stop offset="95%" stopColor={seriesStroke} stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                  minTickGap={24}
                />
                <YAxis
                  domain={metric === 'up' ? [0, totalCount] : [0, 'auto']}
                  allowDecimals={metric === 'cpu'}
                  tick={{ fontSize: 10, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                  width={54}
                  unit={metric === 'cpu' ? '%' : metric === 'memory' ? 'M' : ''}
                />
                {metric === 'up' && (
                  <ReferenceLine
                    y={totalCount}
                    stroke={accentGreen}
                    strokeDasharray="4 4"
                    strokeOpacity={0.6}
                  />
                )}
                <Tooltip content={<ContainerSeriesTooltip mode={metric} />} />
                <Area
                  type={metric === 'up' ? 'stepAfter' : 'monotone'}
                  dataKey={
                    metric === 'cpu'
                      ? 'total_cpu_pct'
                      : metric === 'memory'
                        ? 'total_memory_mb'
                        : 'containers_up'
                  }
                  stroke={seriesStroke}
                  strokeWidth={2}
                  fill="url(#lpContainerSeriesGrad)"
                  isAnimationActive={false}
                />
                {metric === 'cpu' && (
                  <Area
                    type="monotone"
                    dataKey="workers_cpu_pct"
                    stroke={accentGreen}
                    strokeWidth={1.5}
                    strokeDasharray="3 3"
                    fill="none"
                    isAnimationActive={false}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {metric === 'cpu' && (
            <div className="flex items-center gap-4 text-[11px] text-zinc-500 dark:text-zinc-400 pt-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-amber-500 inline-block" aria-hidden="true" />
                <span>CPU total</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-emerald-500 inline-block" aria-hidden="true" />
                <span>Workers escáner</span>
              </span>
            </div>
          )}
        </div>

        {/* Right: Per-Container Horizontal Bar Chart */}
        <div className="lg:col-span-5 p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {metric === 'cpu'
                  ? 'CPU por contenedor'
                  : metric === 'memory'
                    ? 'Memoria por contenedor'
                    : 'Estado por contenedor (up)'}
              </h3>
              <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
                {metric === 'cpu'
                  ? 'container_cpu_usage_percent'
                  : metric === 'memory'
                    ? 'container_memory_usage_bytes'
                    : 'container_up == 1'}
              </p>
            </div>
            <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
              {totalCount} servicios
            </span>
          </div>

          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={containers}
                layout="vertical"
                margin={{ top: 2, right: 12, left: 0, bottom: 2 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                <XAxis
                  type="number"
                  domain={metric === 'up' ? [0, 1] : [0, 'auto']}
                  ticks={metric === 'up' ? [0, 1] : undefined}
                  tick={{ fontSize: 10, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                  unit={metric === 'cpu' ? '%' : metric === 'memory' ? 'M' : ''}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={94}
                  tick={{ fontSize: 10, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<ContainerBarTooltip />} cursor={{ fill: cursorFill }} />
                <Bar
                  dataKey={metric === 'cpu' ? 'cpu_pct' : metric === 'memory' ? 'memory_mb' : 'up'}
                  radius={[0, 4, 4, 0]}
                  barSize={14}
                  isAnimationActive={false}
                >
                  {containers.map((entry) => {
                    const isDown = entry.up === 0;
                    const isHighLoad =
                      !isDown &&
                      ((metric === 'cpu' && entry.cpu_pct >= 15) ||
                        (metric === 'memory' && entry.memory_mb / entry.memory_limit_mb >= 0.7));
                    const fill = isDown
                      ? accentRed
                      : isHighLoad
                        ? accentAmber
                        : metric === 'cpu'
                          ? accentAmber
                          : accentGreen;
                    return <Cell key={entry.name} fill={fill} />;
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Compact Container Status Grid */}
      <div className="border-t border-zinc-200 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-zinc-200/80 dark:bg-zinc-800/80">
        {containers.map((c) => (
          <div
            key={c.name}
            className="px-4 py-2.5 bg-zinc-50 dark:bg-[#0D0D10] flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  c.up === 1 ? 'bg-emerald-500' : 'bg-red-500'
                }`}
                aria-hidden="true"
              />
              <span className="text-xs font-mono font-medium text-zinc-800 dark:text-zinc-200 truncate">
                {c.name}
              </span>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap shrink-0">
              {c.up === 1 ? `${c.cpu_pct.toFixed(1)}% · ${c.memory_mb}M` : 'DOWN'}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ObservabilityView({
  onGoToScanner,
  isDark,
  refreshSignal,
}: ObservabilityViewProps) {
  const [summary, setSummary] = useState<ObservabilitySummary | null>(null);
  const [actionNotice, setActionNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const loadTelemetry = useCallback(async () => {
    try {
      const sumRes = await fetch('/api/observability/summary');
      if (sumRes.ok) {
        setSummary(await sumRes.json());
      }
    } catch {
      // Keep previous snapshot on transient fetch error
    }
  }, []);

  useEffect(() => {
    void loadTelemetry();
    const timer = setInterval(() => {
      void loadTelemetry();
    }, 3000);
    return () => clearInterval(timer);
  }, [loadTelemetry, refreshSignal]);

  if (!summary) {
    return (
      <div
        className="max-w-6xl mx-auto space-y-6"
        aria-busy="true"
        aria-label="Cargando estado del sistema"
      >
        <div className="space-y-2">
          <div className="h-7 w-56 rounded bg-zinc-200 dark:bg-zinc-800 animate-pulse" />
          <div className="h-4 w-80 max-w-full rounded bg-zinc-200/70 dark:bg-zinc-800/70 animate-pulse" />
        </div>
        <div className="surface-panel rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="p-4 space-y-2.5">
              <div className="h-3 w-24 rounded bg-zinc-200 dark:bg-zinc-800 animate-pulse" />
              <div className="h-7 w-20 rounded bg-zinc-200 dark:bg-zinc-800 animate-pulse" />
              <div className="h-3 w-28 rounded bg-zinc-200/70 dark:bg-zinc-800/70 animate-pulse" />
            </div>
          ))}
        </div>
        <div className="surface-panel rounded-lg p-5 h-56 animate-pulse bg-zinc-100/60 dark:bg-zinc-900/50" />
      </div>
    );
  }

  const activeWorkersCount = summary.workers.filter((w) => w.status === 'up').length;
  const allUp =
    activeWorkersCount === summary.workers.length &&
    summary.services.every((s) => s.up === 1);
  const firingAlertsCount = summary.alerts.filter((a) => a.state === 'firing').length;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight text-balance">
            Observabilidad
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Salud del sistema, tiempos de respuesta y estado de alertas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadTelemetry()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {actionNotice && (
        <div
          role={actionNotice.type === 'err' ? 'alert' : 'status'}
          className={`text-xs sm:text-sm rounded-md px-4 py-3 border flex items-center justify-between gap-3 ${
            actionNotice.type === 'err'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/70 text-red-900 dark:text-red-200'
              : 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          <span>{actionNotice.text}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            aria-label="Cerrar aviso"
            className="text-current opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 5-Column Clean KPI Grid */}
      <section
        className="surface-panel rounded-lg grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px bg-zinc-200 dark:bg-zinc-800 overflow-hidden"
        aria-label="Indicadores principales"
      >
        <div className="p-4 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Disponibilidad</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              allUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
            }`}
          >
            {allUp ? '100%' : 'Degradado'}
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            {activeWorkersCount}/{summary.workers.length} activos
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Escaneos</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
            {summary.totals.scans_completed + summary.totals.scans_failed}
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            {summary.totals.broken_links_found} enlaces rotos
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Caché</div>
          <div>
            <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {summary.totals.cache_hit_ratio_pct.toFixed(1)}%
            </div>
            <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-amber-500 rounded-full transition-all duration-300"
                style={{ width: `${summary.totals.cache_hit_ratio_pct}%` }}
              />
            </div>
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            {summary.totals.cache_hits} reutilizados
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2">
          <div
            className="text-xs font-medium text-zinc-500 dark:text-zinc-400"
            title="Percentil 95 de la duración total de cada auditoría completa (distinto a la latencia de un enlace individual)"
          >
            Tiempo P95 (auditoría)
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
            {summary.totals.p95_duration_ms} ms
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            En cola: {summary.totals.queue_depth}
          </div>
        </div>

        <div className="col-span-2 sm:col-span-2 lg:col-span-1 p-4 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">SSL mínimo</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              summary.totals.min_ssl_days_remaining === null
                ? 'text-zinc-500 dark:text-zinc-400'
                : summary.totals.min_ssl_days_remaining < 15
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {summary.totals.min_ssl_days_remaining !== null
              ? `${summary.totals.min_ssl_days_remaining} d`
              : 'N/A'}
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400">Alerta &lt; 15 días</div>
        </div>
      </section>

      {/* Prometheus / Grafana Container Status Charts */}
      {summary.container_telemetry && (
        <ContainerMetricsPanel telemetry={summary.container_telemetry} isDark={isDark} />
      )}

      {/* Latency Chart + Summary */}
      <LatencySeriesPanel
        entries={summary.recent_durations_ms}
        p95Ms={summary.totals.p95_duration_ms}
        cacheHits={summary.totals.cache_hits}
        cacheMisses={summary.totals.cache_misses}
        isDark={isDark}
      />

      {/* Processors + Alerts Split */}
      <section className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
        <div>
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Procesadores</h2>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onGoToScanner}
                className="px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Ir al escáner
              </button>
            </div>
          </div>

          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {summary.workers.map((worker, index) => (
              <div
                key={worker.id}
                className="px-5 py-4 flex items-center justify-between gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Procesador {index + 1}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    <span
                      className={`whitespace-nowrap font-semibold ${
                        worker.status === 'up'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {worker.status === 'up' ? 'Activo' : 'Detenido'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums whitespace-nowrap">
                      {worker.jobs_processed} escaneos
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums whitespace-nowrap">
                      CPU {worker.cpu_pct.toFixed(1)}% · {Math.round(worker.memory_mb)} MB
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Alertas</h2>
            <span
              className={`text-xs font-medium whitespace-nowrap ${
                firingAlertsCount > 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {firingAlertsCount > 0 ? `${firingAlertsCount} activa(s)` : 'Sin alertas'}
            </span>
          </div>

          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {summary.alerts.map((alert) => (
              <div key={alert.uid} className="px-5 py-4 space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {alert.title}
                  </span>
                  <span
                    className={`text-xs font-semibold whitespace-nowrap ${
                      alert.state === 'firing'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {alert.state === 'firing' ? 'Activa' : 'Normal'}
                  </span>
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  {alert.detail}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
