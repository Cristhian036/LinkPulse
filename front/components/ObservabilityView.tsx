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
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  ExternalLink,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ContainerMetricStatus,
  ContainerTelemetryPoint,
  ObservabilitySummary,
  WorkerReplicaStatus,
} from '../../back/types/linkpulse';

type LogLevelFilter = 'ALL' | 'INFO' | 'WARN' | 'ERROR';
type TechnicalTab = 'services' | 'logs' | 'metrics';
type ContainerChartMetric = 'cpu' | 'memory' | 'up';
type ProcessorMetric = 'cpu' | 'memory';
type ProcessorScope = 'both' | 'worker1' | 'worker2';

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
      label: `#${i + 1} · ${e.timestamp.slice(14, 19)}`,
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
            Tiempos de respuesta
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

        <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 pt-2 border-t border-zinc-200/70 dark:border-zinc-800/70">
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
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">P95</span>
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
      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{pt.label} UTC</div>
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

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            className="flex items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md"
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
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  metric === key
                    ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {telemetry.grafana_url && (
            <a
              href={telemetry.grafana_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <span>Grafana</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          )}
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
                margin={{ top: 2, right: 16, left: 4, bottom: 2 }}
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
                  width={112}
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
      <div className="border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-[#0D0D10] grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80 dark:divide-zinc-800/80">
        {containers.map((c) => (
          <div
            key={c.name}
            className="px-4 py-2.5 flex items-center justify-between gap-2 border-b border-zinc-200/60 dark:border-zinc-800/60 last:border-b-0 sm:border-b-0"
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

function ProcessorsTooltip({
  active,
  payload,
  metric,
  scope,
}: {
  active?: boolean;
  payload?: Array<{ payload?: ContainerTelemetryPoint }>;
  metric: ProcessorMetric;
  scope: ProcessorScope;
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;

  const unit = metric === 'cpu' ? '%' : ' MB';
  const v1 = metric === 'cpu' ? pt.worker1_cpu_pct.toFixed(1) : `${pt.worker1_memory_mb}`;
  const v2 = metric === 'cpu' ? pt.worker2_cpu_pct.toFixed(1) : `${pt.worker2_memory_mb}`;

  return (
    <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 rounded-md px-3 py-2 shadow-lg text-xs space-y-1 font-mono tabular-nums">
      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">{pt.label} UTC</div>
      {scope !== 'worker2' && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-600 dark:text-zinc-300 font-sans inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" aria-hidden="true" />
            <span>Procesador 1:</span>
          </span>
          <span className="font-bold text-amber-600 dark:text-amber-400">
            {v1}
            {unit}
          </span>
        </div>
      )}
      {scope !== 'worker1' && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-600 dark:text-zinc-300 font-sans inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-sky-500 inline-block" aria-hidden="true" />
            <span>Procesador 2:</span>
          </span>
          <span className="font-bold text-sky-600 dark:text-sky-400">
            {v2}
            {unit}
          </span>
        </div>
      )}
    </div>
  );
}

function ProcessorsPerformancePanel({
  workers,
  series,
  isDark,
  busyWorker,
  onToggleWorker,
  onClose,
}: {
  workers: WorkerReplicaStatus[];
  series: ContainerTelemetryPoint[];
  isDark: boolean;
  busyWorker: string | null;
  onToggleWorker: (workerId: string, index: number) => void;
  onClose: () => void;
}) {
  const [metric, setMetric] = useState<ProcessorMetric>('cpu');
  const [scope, setScope] = useState<ProcessorScope>('both');

  const gridStroke = isDark ? '#27272A' : '#E4E4E7';
  const tickColor = isDark ? '#A1A1AA' : '#52525B';
  const colorP1 = isDark ? '#F59E0B' : '#D97706';
  const colorP2 = isDark ? '#38BDF8' : '#0284C7';

  const totalJobs = workers.reduce((acc, w) => acc + w.jobs_processed, 0);
  const lastPoint = series[series.length - 1];

  const avgP1 = useMemo(() => {
    if (series.length === 0) return 0;
    const sum = series.reduce(
      (acc, p) => acc + (metric === 'cpu' ? p.worker1_cpu_pct : p.worker1_memory_mb),
      0,
    );
    return sum / series.length;
  }, [series, metric]);

  const avgP2 = useMemo(() => {
    if (series.length === 0) return 0;
    const sum = series.reduce(
      (acc, p) => acc + (metric === 'cpu' ? p.worker2_cpu_pct : p.worker2_memory_mb),
      0,
    );
    return sum / series.length;
  }, [series, metric]);

  return (
    <section
      className="surface-panel rounded-lg overflow-hidden"
      aria-label="Rendimiento individual de procesadores"
    >
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Rendimiento de los 2 procesadores
            </h2>
            <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
              · Procesador 1 vs Procesador 2
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mt-0.5">
            <span>
              Prom. P1:{' '}
              <strong className="text-amber-600 dark:text-amber-400">
                {metric === 'cpu' ? `${avgP1.toFixed(1)}%` : `${Math.round(avgP1)} MB`}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Prom. P2:{' '}
              <strong className="text-sky-600 dark:text-sky-400">
                {metric === 'cpu' ? `${avgP2.toFixed(1)}%` : `${Math.round(avgP2)} MB`}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>{totalJobs} escaneos distribuidos</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Scope Selector */}
          <div
            className="flex items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md"
            role="group"
            aria-label="Seleccionar procesador a visualizar"
          >
            {(
              [
                ['both', 'Ambos'],
                ['worker1', 'Procesador 1'],
                ['worker2', 'Procesador 2'],
              ] as Array<[ProcessorScope, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setScope(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  scope === key
                    ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Metric Selector */}
          <div
            className="flex items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md"
            role="group"
            aria-label="Métrica de procesadores"
          >
            {(
              [
                ['cpu', 'CPU (%)'],
                ['memory', 'Memoria (MB)'],
              ] as Array<[ProcessorMetric, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMetric(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  metric === key
                    ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de rendimiento de procesadores"
            className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-md transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Chart + Per-Processor Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800">
        {/* Left: Live Comparison Area Chart */}
        <div className="lg:col-span-7 p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {metric === 'cpu'
                  ? 'Uso de CPU por procesador en tiempo real'
                  : 'Consumo de memoria RAM por procesador'}
              </h3>
              <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
                {metric === 'cpu'
                  ? 'container_cpu_usage_percent{container=~"scanner-worker-[12]"}'
                  : 'container_memory_usage_bytes{container=~"scanner-worker-[12]"} / 1048576'}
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
                  <linearGradient id="lpWorker1Grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={colorP1} stopOpacity={isDark ? 0.25 : 0.18} />
                    <stop offset="95%" stopColor={colorP1} stopOpacity={0.01} />
                  </linearGradient>
                  <linearGradient id="lpWorker2Grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={colorP2} stopOpacity={isDark ? 0.25 : 0.18} />
                    <stop offset="95%" stopColor={colorP2} stopOpacity={0.01} />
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
                  domain={[0, 'auto']}
                  allowDecimals={metric === 'cpu'}
                  tick={{ fontSize: 10, fill: tickColor, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                  width={54}
                  unit={metric === 'cpu' ? '%' : 'M'}
                />
                <Tooltip content={<ProcessorsTooltip metric={metric} scope={scope} />} />
                {scope !== 'worker2' && (
                  <Area
                    type="monotone"
                    dataKey={metric === 'cpu' ? 'worker1_cpu_pct' : 'worker1_memory_mb'}
                    stroke={colorP1}
                    strokeWidth={2}
                    fill="url(#lpWorker1Grad)"
                    isAnimationActive={false}
                  />
                )}
                {scope !== 'worker1' && (
                  <Area
                    type="monotone"
                    dataKey={metric === 'cpu' ? 'worker2_cpu_pct' : 'worker2_memory_mb'}
                    stroke={colorP2}
                    strokeWidth={2}
                    fill="url(#lpWorker2Grad)"
                    isAnimationActive={false}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] text-zinc-500 dark:text-zinc-400 pt-1">
            {scope !== 'worker2' && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-amber-500 inline-block" aria-hidden="true" />
                <span>Procesador 1 (scanner-worker-1)</span>
              </span>
            )}
            {scope !== 'worker1' && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-sky-500 inline-block" aria-hidden="true" />
                <span>Procesador 2 (scanner-worker-2)</span>
              </span>
            )}
          </div>
        </div>

        {/* Right: Side-by-Side Live Telemetry Breakdown */}
        <div className="lg:col-span-5 divide-y divide-zinc-200 dark:divide-zinc-800 bg-zinc-50/50 dark:bg-[#0D0D10]">
          {workers.map((worker, index) => {
            const isFirst = index === 0;
            const liveCpu =
              worker.status === 'up'
                ? isFirst
                  ? (lastPoint?.worker1_cpu_pct ?? worker.cpu_pct)
                  : (lastPoint?.worker2_cpu_pct ?? worker.cpu_pct)
                : 0;
            const liveMem =
              worker.status === 'up'
                ? isFirst
                  ? (lastPoint?.worker1_memory_mb ?? worker.memory_mb)
                  : (lastPoint?.worker2_memory_mb ?? worker.memory_mb)
                : 0;
            const memPct = Math.min(100, Math.round((liveMem / 256) * 100));
            const cpuBarPct = Math.min(100, Math.round(liveCpu * 2));
            const sharePct =
              totalJobs > 0 ? Math.round((worker.jobs_processed / totalJobs) * 100) : 0;

            return (
              <div key={worker.id} className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          worker.status === 'down'
                            ? 'bg-red-500'
                            : isFirst
                              ? 'bg-amber-500'
                              : 'bg-sky-500'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        Procesador {index + 1}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                        {worker.id}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mt-0.5">
                      <span
                        className={
                          worker.status === 'up'
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-red-600 dark:text-red-400 font-semibold'
                        }
                      >
                        {worker.status === 'up' ? 'Activo' : 'Detenido'}
                      </span>
                      {' · '}
                      {worker.active_jobs} en curso · {worker.jobs_processed} completados
                      {totalJobs > 0 ? ` (${sharePct}%)` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyWorker === worker.id}
                    onClick={() => onToggleWorker(worker.id, index)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                      worker.status === 'up'
                        ? 'text-red-700 dark:text-red-400 bg-white dark:bg-[#18181B] border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40'
                        : 'text-emerald-700 dark:text-emerald-400 bg-white dark:bg-[#18181B] border-emerald-200 dark:border-emerald-900/60 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                    }`}
                  >
                    {worker.status === 'up' ? 'Detener' : 'Activar'}
                  </button>
                </div>

                {/* CPU & RAM Progress Bars */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-zinc-500 dark:text-zinc-400 font-sans">CPU</span>
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {liveCpu.toFixed(1)}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isFirst ? 'bg-amber-500' : 'bg-sky-500'
                        }`}
                        style={{ width: `${cpuBarPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-zinc-500 dark:text-zinc-400 font-sans">RAM</span>
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {liveMem}/256 MB
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${memPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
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
  const [rawMetrics, setRawMetrics] = useState<string>('');
  const [busyWorker, setBusyWorker] = useState<string | null>(null);
  const [flushing, setFlushing] = useState(false);
  const [copiedMetrics, setCopiedMetrics] = useState(false);
  const [actionNotice, setActionNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [showProcessorsPerf, setShowProcessorsPerf] = useState(false);
  const [showTechnical, setShowTechnical] = useState(false);
  const [technicalTab, setTechnicalTab] = useState<TechnicalTab>('services');
  const [logLevelFilter, setLogLevelFilter] = useState<LogLevelFilter>('ALL');
  const [logSearch, setLogSearch] = useState('');

  const loadTelemetry = useCallback(async () => {
    try {
      const [sumRes, metRes] = await Promise.all([
        fetch('/api/observability/summary'),
        fetch('/metrics'),
      ]);
      if (sumRes.ok) {
        setSummary(await sumRes.json());
      }
      if (metRes.ok) {
        setRawMetrics(await metRes.text());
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

  const handleToggleWorker = async (workerId: string, index: number) => {
    setBusyWorker(workerId);
    setActionNotice(null);
    const label = `Procesador ${index + 1}`;
    try {
      const res = await fetch(`/api/workers/${encodeURIComponent(workerId)}/toggle`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        setSummary(data.summary);
        const updatedWorker = (data.summary as ObservabilitySummary | undefined)?.workers.find(
          (w) => w.id === workerId,
        );
        setActionNotice({
          type: 'ok',
          text:
            updatedWorker?.status === 'down'
              ? `${label} detenido.`
              : `${label} activado nuevamente.`,
        });
        const metRes = await fetch('/metrics');
        if (metRes.ok) setRawMetrics(await metRes.text());
      } else {
        setActionNotice({
          type: 'err',
          text: `No se pudo cambiar el estado de ${label}.`,
        });
      }
    } catch {
      setActionNotice({
        type: 'err',
        text: 'Error de conexión al actualizar el procesador.',
      });
    } finally {
      setBusyWorker(null);
    }
  };

  const handleFlushCache = async () => {
    setFlushing(true);
    setActionNotice(null);
    try {
      const res = await fetch('/api/cache/flush', { method: 'POST' });
      await loadTelemetry();
      if (res.ok) {
        setActionNotice({
          type: 'ok',
          text: 'Caché limpiada correctamente.',
        });
      } else {
        setActionNotice({
          type: 'err',
          text: 'No se pudo limpiar la caché.',
        });
      }
    } catch {
      setActionNotice({
        type: 'err',
        text: 'Error de conexión al limpiar la caché.',
      });
    } finally {
      setFlushing(false);
    }
  };

  const handleCopyMetrics = async () => {
    try {
      await navigator.clipboard.writeText(rawMetrics);
      setCopiedMetrics(true);
      setTimeout(() => setCopiedMetrics(false), 1800);
    } catch {
      // Clipboard API may be unavailable
    }
  };

  const logCounts = useMemo(() => {
    const logs = summary?.logs ?? [];
    let info = 0;
    let warn = 0;
    let error = 0;
    for (const entry of logs) {
      if (entry.level === 'ERROR') error += 1;
      else if (entry.level === 'WARN') warn += 1;
      else info += 1;
    }
    return { ALL: logs.length, INFO: info, WARN: warn, ERROR: error };
  }, [summary?.logs]);

  const filteredLogs = useMemo(() => {
    const logs = summary?.logs ?? [];
    const q = logSearch.trim().toLowerCase();
    return logs.filter((entry) => {
      if (logLevelFilter !== 'ALL' && entry.level !== logLevelFilter) return false;
      if (!q) return true;
      return (
        entry.service.toLowerCase().includes(q) ||
        entry.message.toLowerCase().includes(q) ||
        entry.level.toLowerCase().includes(q)
      );
    });
  }, [summary?.logs, logLevelFilter, logSearch]);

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
            onClick={() => setShowProcessorsPerf((prev) => !prev)}
            aria-pressed={showProcessorsPerf}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              showProcessorsPerf
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-300'
                : 'text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{showProcessorsPerf ? 'Ocultar procesadores' : 'Rendimiento procesadores'}</span>
          </button>
          <button
            type="button"
            onClick={handleFlushCache}
            disabled={flushing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{flushing ? 'Limpiando...' : 'Limpiar caché'}</span>
          </button>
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
        className="surface-panel rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden"
        aria-label="Indicadores principales"
      >
        <div className="p-4 flex flex-col justify-between gap-2">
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

        <div className="p-4 flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Escaneos</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
            {summary.totals.scans_completed + summary.totals.scans_failed}
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            {summary.totals.broken_links_found} enlaces rotos
          </div>
        </div>

        <div className="p-4 flex flex-col justify-between gap-2">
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

        <div className="p-4 flex flex-col justify-between gap-2">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Respuesta</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
            {summary.totals.p95_duration_ms} ms
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            En cola: {summary.totals.queue_depth}
          </div>
        </div>

        <div className="p-4 flex flex-col justify-between gap-2">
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

      {/* Dedicated 2-Processor Performance Panel (On-demand Option) */}
      {showProcessorsPerf && summary.container_telemetry && (
        <ProcessorsPerformancePanel
          workers={summary.workers}
          series={summary.container_telemetry.series}
          isDark={isDark}
          busyWorker={busyWorker}
          onToggleWorker={(workerId, idx) => void handleToggleWorker(workerId, idx)}
          onClose={() => setShowProcessorsPerf(false)}
        />
      )}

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
                onClick={() => setShowProcessorsPerf((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showProcessorsPerf ? 'Ocultar gráficos' : 'Ver rendimiento'}</span>
              </button>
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
                <button
                  type="button"
                  disabled={busyWorker === worker.id}
                  onClick={() => void handleToggleWorker(worker.id, index)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    worker.status === 'up'
                      ? 'text-red-700 dark:text-red-400 bg-white dark:bg-[#18181B] border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40'
                      : 'text-emerald-700 dark:text-emerald-400 bg-white dark:bg-[#18181B] border-emerald-200 dark:border-emerald-900/60 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                  }`}
                >
                  {worker.status === 'up' ? 'Detener' : 'Activar'}
                </button>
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

      {/* Collapsible Technical Details (Hidden by default) */}
      <section className="surface-panel rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setShowTechnical((prev) => !prev)}
          aria-expanded={showTechnical}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-zinc-50 dark:hover:bg-[#18181B]/70 transition-colors"
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
              Detalles técnicos
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
              {summary.services.length} servicios · {summary.logs.length} registros · /metrics
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 dark:text-zinc-400 whitespace-nowrap shrink-0">
            <span>{showTechnical ? 'Ocultar' : 'Mostrar'}</span>
            {showTechnical ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </span>
        </button>

        {showTechnical && (
          <div className="border-t border-zinc-200 dark:border-zinc-800">
            {/* Sub-tabs */}
            <div className="px-5 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0D0D10] flex flex-wrap items-center justify-between gap-3">
              <div
                className="inline-flex items-center rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] p-0.5 text-xs"
                role="tablist"
                aria-label="Secciones técnicas"
              >
                {(
                  [
                    { id: 'services', label: `Servicios (${summary.services.length})` },
                    { id: 'logs', label: `Registros (${summary.logs.length})` },
                    { id: 'metrics', label: 'Métricas (/metrics)' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={technicalTab === tab.id}
                    onClick={() => setTechnicalTab(tab.id)}
                    className={`px-3 py-1 rounded font-medium transition-colors whitespace-nowrap shrink-0 ${
                      technicalTab === tab.id
                        ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {technicalTab === 'metrics' && (
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopyMetrics()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    {copiedMetrics ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedMetrics ? 'Copiado' : 'Copiar'}</span>
                  </button>
                  <a
                    href="/metrics"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    Abrir /metrics
                  </a>
                </div>
              )}
            </div>

            {technicalTab === 'services' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#0D0D10] text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-2.5 px-5">Servicio</th>
                      <th className="py-2.5 px-4">Red</th>
                      <th className="py-2.5 px-4 text-right">CPU</th>
                      <th className="py-2.5 px-5 text-right">RAM</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70 text-xs font-mono tabular-nums">
                    {summary.services.map((svc) => (
                      <tr
                        key={svc.name}
                        className="hover:bg-zinc-50 dark:hover:bg-[#18181B]/70 transition-colors"
                      >
                        <td className="py-2.5 px-5 font-semibold text-zinc-900 dark:text-zinc-100">
                          {svc.name}
                        </td>
                        <td className="py-2.5 px-4 text-zinc-500 dark:text-zinc-400">
                          {svc.network}
                        </td>
                        <td className="py-2.5 px-4 text-right text-zinc-700 dark:text-zinc-300">
                          {svc.cpu_pct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-5 text-right text-zinc-700 dark:text-zinc-300">
                          {svc.memory_mb} MB
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {technicalTab === 'logs' && (
              <div className="flex flex-col">
                <div className="px-5 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex items-center rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] p-0.5 text-[11px]"
                    role="tablist"
                    aria-label="Filtrar registros por nivel"
                  >
                    {(
                      [
                        { id: 'ALL', label: `Todos (${logCounts.ALL})` },
                        { id: 'INFO', label: `INFO (${logCounts.INFO})` },
                        { id: 'WARN', label: `WARN (${logCounts.WARN})` },
                        { id: 'ERROR', label: `ERROR (${logCounts.ERROR})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={logLevelFilter === tab.id}
                        onClick={() => setLogLevelFilter(tab.id)}
                        className={`px-2 py-0.5 rounded font-mono transition-colors whitespace-nowrap shrink-0 ${
                          logLevelFilter === tab.id
                            ? 'bg-white dark:bg-[#18181B] text-zinc-900 dark:text-zinc-100 font-semibold shadow-2xs'
                            : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative flex-1 min-w-[160px] max-w-sm">
                    <Search
                      className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="Buscar registro..."
                      aria-label="Buscar en los registros"
                      className="w-full pl-8 pr-7 py-1 text-xs bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-amber-500"
                    />
                    {logSearch && (
                      <button
                        type="button"
                        onClick={() => setLogSearch('')}
                        aria-label="Limpiar búsqueda"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-4 bg-[#09090B] text-zinc-200 font-mono text-xs overflow-y-auto max-h-72 space-y-2">
                  {summary.logs.length === 0 ? (
                    <div className="py-8 text-center text-zinc-400">Sin eventos registrados.</div>
                  ) : filteredLogs.length === 0 ? (
                    <div className="py-8 text-center space-y-2">
                      <p className="text-zinc-400">Sin resultados para el filtro actual.</p>
                      <button
                        type="button"
                        onClick={() => {
                          setLogLevelFilter('ALL');
                          setLogSearch('');
                        }}
                        className="px-2.5 py-1 text-xs font-sans font-medium text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 rounded-md transition-colors"
                      >
                        Restablecer
                      </button>
                    </div>
                  ) : (
                    filteredLogs.map((entry, idx) => (
                      <div key={`${entry.timestamp}-${idx}`} className="leading-relaxed">
                        <span className="text-zinc-500">{entry.timestamp.slice(11, 19)}</span>{' '}
                        <span
                          className={
                            entry.level === 'ERROR'
                              ? 'text-red-400 font-semibold'
                              : entry.level === 'WARN'
                                ? 'text-amber-400 font-semibold'
                                : 'text-emerald-400'
                          }
                        >
                          [{entry.level}] [{entry.service}]
                        </span>{' '}
                        <span className="text-zinc-200">{entry.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {technicalTab === 'metrics' && (
              <pre className="p-5 bg-[#09090B] text-zinc-200 font-mono text-xs overflow-x-auto max-h-80 leading-relaxed">
                {rawMetrics || '# Sin métricas disponibles'}
              </pre>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
