import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Globe,
  ListChecks,
  Loader2,
  Radar,
  RefreshCw,
  Search,
  Timer,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  ScanLinkLimitOption,
  ScanMode,
  ScanRecord,
  ScanStatus,
} from '../../back/types/linkpulse';
import { useAuth } from '../contexts/AuthContext';
import { getSpeedRating } from '../lib/scan-summary';
import { ScannerView } from './ScannerView';

interface AuditsListViewProps {
  history: ScanRecord[];
  activeJobId: string | null;
  onRefresh: () => void;
  onClearHistory: (targetUrl?: string) => Promise<boolean>;
  onGoToScanner: () => void;
  onGoToMonitors: () => void;
  onMonitorUrl: (url: string) => void;
  onSendScanToTelegram: (jobId: string) => Promise<{ ok: boolean; message: string }>;
  onDownloadCsv: (jobId: string) => Promise<void>;
  onSubmitScan: (
    url: string,
    overrideLimit?: ScanLinkLimitOption,
    overrideMode?: ScanMode,
  ) => void;
  maxLinks: ScanLinkLimitOption;
  onMaxLinksChange: (limit: ScanLinkLimitOption) => void;
  scanMode: ScanMode;
  onScanModeChange: (mode: ScanMode) => void;
  isSubmitting: boolean;
  isPolling: boolean;
  isDark: boolean;
}

type AuditFilter = 'all' | 'active' | 'completed' | 'failed';
type AuditDetailTab = 'summary' | 'links' | 'timing';

interface SiteAuditGroup {
  url: string;
  latest: ScanRecord;
  runs: ScanRecord[];
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function computeAvgLinkLatency(scan: ScanRecord): number {
  const measured = (scan.links || []).filter((l) => l.response_time_ms > 0);
  if (measured.length === 0) return 0;
  return Math.round(measured.reduce((acc, l) => acc + l.response_time_ms, 0) / measured.length);
}

function statusBadge(status: ScanStatus) {
  if (status === 'COMPLETED') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
        Completado
      </span>
    );
  }
  if (status === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-red-500/15 text-red-700 dark:text-red-300">
        <XCircle className="w-3 h-3" aria-hidden="true" />
        Fallido
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-amber-500/15 text-amber-800 dark:text-amber-300">
      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
      {status === 'RUNNING' ? 'Analizando' : 'En cola'}
    </span>
  );
}

export function AuditsListView({
  history,
  activeJobId,
  onRefresh,
  onClearHistory,
  onGoToScanner,
  onGoToMonitors,
  onMonitorUrl,
  onSendScanToTelegram,
  onDownloadCsv,
  onSubmitScan,
  maxLinks,
  onMaxLinksChange,
  scanMode,
  onScanModeChange,
  isSubmitting,
  isPolling,
  isDark,
}: AuditsListViewProps) {
  const { user } = useAuth();
  const [filter, setFilter] = useState<AuditFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedUrl, setSelectedUrl] = useState<string | null>(null);
  const [selectedRunJobId, setSelectedRunJobId] = useState<string | null>(null);
  const [selectedDetailMode, setSelectedDetailMode] = useState<ScanMode | null>(null);
  const [detailTab, setDetailTab] = useState<AuditDetailTab>('summary');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [busyClear, setBusyClear] = useState(false);

  // Agrupar por URL única (1 fila por sitio, priorizando ejecuciones activas o la más reciente)
  const siteGroups = useMemo<SiteAuditGroup[]>(() => {
    const map = new Map<string, ScanRecord[]>();
    for (const scan of history) {
      const key = scan.target_url.trim();
      const list = map.get(key) ?? [];
      list.push(scan);
      map.set(key, list);
    }

    const groups: SiteAuditGroup[] = [];
    for (const [url, runs] of map.entries()) {
      const sorted = [...runs].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
      const activeRun = sorted.find((r) => r.status === 'RUNNING' || r.status === 'PENDING');
      groups.push({
        url,
        latest: activeRun ?? sorted[0],
        runs: sorted,
      });
    }

    return groups.sort(
      (a, b) =>
        new Date(b.latest.created_at).getTime() - new Date(a.latest.created_at).getTime(),
    );
  }, [history]);

  const stats = useMemo(() => {
    const active = siteGroups.filter(
      (g) => g.latest.status === 'PENDING' || g.latest.status === 'RUNNING',
    ).length;
    const completed = siteGroups.filter((g) => g.latest.status === 'COMPLETED');
    const failed = siteGroups.filter((g) => g.latest.status === 'FAILED').length;
    const avgScore =
      completed.length > 0
        ? Math.round(
            completed.reduce((acc, g) => acc + (g.latest.metrics?.health_score ?? 0), 0) /
              completed.length,
          )
        : null;
    return {
      uniqueSites: siteGroups.length,
      totalRuns: history.length,
      active,
      completed: completed.length,
      failed,
      avgScore,
    };
  }, [siteGroups, history.length]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return siteGroups.filter((group) => {
      const st = group.latest.status;
      if (filter === 'active' && st !== 'PENDING' && st !== 'RUNNING') return false;
      if (filter === 'completed' && st !== 'COMPLETED') return false;
      if (filter === 'failed' && st !== 'FAILED') return false;
      if (q) {
        return (
          group.url.toLowerCase().includes(q) ||
          group.runs.some((r) => r.job_id.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [siteGroups, filter, query]);

  const activeGroup = useMemo(
    () => (selectedUrl ? siteGroups.find((g) => g.url === selectedUrl) ?? null : null),
    [siteGroups, selectedUrl],
  );

  const quickRuns = useMemo(
    () => (activeGroup ? activeGroup.runs.filter((r) => (r.metrics?.scan_mode ?? 'quick') === 'quick') : []),
    [activeGroup],
  );

  const deepRuns = useMemo(
    () => (activeGroup ? activeGroup.runs.filter((r) => r.metrics?.scan_mode === 'deep') : []),
    [activeGroup],
  );

  const effectiveDetailMode: ScanMode = useMemo(() => {
    if (selectedDetailMode === 'quick' && quickRuns.length > 0) return 'quick';
    if (selectedDetailMode === 'deep' && deepRuns.length > 0) return 'deep';
    return (activeGroup?.latest.metrics?.scan_mode ?? 'quick') === 'deep' && deepRuns.length > 0
      ? 'deep'
      : quickRuns.length > 0
        ? 'quick'
        : 'deep';
  }, [activeGroup, deepRuns.length, quickRuns.length, selectedDetailMode]);

  const modeRuns = effectiveDetailMode === 'deep' ? deepRuns : quickRuns;

  const activeRun = useMemo(() => {
    if (!activeGroup) return null;
    if (selectedRunJobId) {
      const found = modeRuns.find((r) => r.job_id === selectedRunJobId);
      if (found) return found;
    }
    return modeRuns[0] ?? activeGroup.latest;
  }, [activeGroup, modeRuns, selectedRunJobId]);

  // --- Vista de detalle al entrar a una URL (muestra tiempos + reporte, sin input de URL) ---
  if (activeGroup && activeRun) {
    const measuredLatencies = (activeRun.links || [])
      .map((l) => l.response_time_ms)
      .filter((ms) => ms > 0);
    const avgLinkMs = computeAvgLinkLatency(activeRun);
    const minLinkMs = measuredLatencies.length > 0 ? Math.min(...measuredLatencies) : 0;
    const maxLinkMs = measuredLatencies.length > 0 ? Math.max(...measuredLatencies) : 0;

    const timingChartData = [...modeRuns]
      .reverse()
      .map((run) => ({
        label: formatDate(run.created_at),
        totalSec: Number(((run.metrics?.scan_duration_ms ?? 0) / 1000).toFixed(2)),
        avgLinkMs: computeAvgLinkLatency(run),
      }));

    const isRunActive = activeRun.status === 'PENDING' || activeRun.status === 'RUNNING';

    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                setSelectedUrl(null);
                setSelectedRunJobId(null);
                setSelectedDetailMode(null);
                setDetailTab('summary');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Volver a la lista
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-mono font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                {activeGroup.url}
              </h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {modeRuns.length}{' '}
                {modeRuns.length === 1 ? 'auditoría' : 'auditorías'} en modo{' '}
                {effectiveDetailMode === 'deep' ? 'profundo' : 'rápido'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <div className="inline-flex items-center rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#0D0D10] p-0.5 text-xs">
              <button
                type="button"
                disabled={quickRuns.length === 0}
                onClick={() => {
                  setSelectedDetailMode('quick');
                  setSelectedRunJobId(quickRuns[0]?.job_id ?? null);
                }}
                title="Revisa la página principal y los enlaces visibles"
                className={`px-2.5 py-1 rounded transition-colors disabled:opacity-40 ${
                  effectiveDetailMode === 'quick'
                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                Rápido ({quickRuns.length})
              </button>
              <button
                type="button"
                disabled={deepRuns.length === 0}
                onClick={() => {
                  setSelectedDetailMode('deep');
                  setSelectedRunJobId(deepRuns[0]?.job_id ?? null);
                }}
                title="Explora subpáginas internas y sitemaps completos"
                className={`px-2.5 py-1 rounded transition-colors disabled:opacity-40 ${
                  effectiveDetailMode === 'deep'
                    ? 'bg-amber-500 text-zinc-950 font-semibold'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                Profundo ({deepRuns.length})
              </button>
            </div>

            {modeRuns.length > 1 && (
              <label className="inline-flex items-center gap-2 text-xs w-full sm:w-auto max-w-full shrink-0">
                <span className="text-zinc-500 dark:text-zinc-400 shrink-0">Ejecución:</span>
                <select
                  value={activeRun.job_id}
                  onChange={(e) => setSelectedRunJobId(e.target.value)}
                  className="flex-1 sm:flex-none min-w-0 max-w-full px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-[#141418] border border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-amber-500"
                >
                  {modeRuns.map((run) => (
                    <option key={run.job_id} value={run.job_id}>
                      #{run.job_id.slice(0, 8)} • {formatDate(run.created_at)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>

        {activeRun.status === 'COMPLETED' && (
          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-[#141418]"
            role="tablist"
            aria-label="Secciones del reporte"
          >
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === 'summary'}
              onClick={() => setDetailTab('summary')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                detailTab === 'summary'
                  ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              Resumen
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === 'links'}
              onClick={() => setDetailTab('links')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                detailTab === 'links'
                  ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              Enlaces ({(activeRun.links || []).length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === 'timing'}
              onClick={() => setDetailTab('timing')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                detailTab === 'timing'
                  ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              Velocidad e historial
            </button>
          </div>
        )}

        {/* Resumen principal primero (para cualquier persona) */}
        {(activeRun.status !== 'COMPLETED' || detailTab !== 'timing') && (
          <ScannerView
            urlInput={activeRun.target_url}
            onUrlInputChange={() => undefined}
            maxLinks={maxLinks}
            onMaxLinksChange={onMaxLinksChange}
            scanMode={scanMode}
            onScanModeChange={onScanModeChange}
            onSubmitScan={onSubmitScan}
            currentScan={activeRun}
            history={modeRuns}
            onSelectScan={(run) => setSelectedRunJobId(run.job_id)}
            onMonitorUrl={onMonitorUrl}
            onSendScanToTelegram={onSendScanToTelegram}
            onDownloadCsv={onDownloadCsv}
            isSubmitting={isSubmitting}
            isPolling={isRunActive || isPolling}
            errorMsg={activeRun.error_message}
            preflightDiagnostic={null}
            isDark={isDark}
            hideSearchForm
            sectionMode={
              activeRun.status !== 'COMPLETED'
                ? 'full'
                : detailTab === 'links'
                  ? 'links'
                  : 'summary'
            }
          />
        )}

        {/* Resumen rápido de velocidad al pie de la pestaña Resumen */}
        {activeRun.status === 'COMPLETED' && detailTab === 'summary' && (
          <div className="surface-panel rounded-lg px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-zinc-600 dark:text-zinc-300">
              <span className="inline-flex items-center gap-1.5 font-medium text-zinc-900 dark:text-zinc-100">
                <Timer className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                Velocidad de respuesta:
              </span>
              <span className="tabular-nums">
                Duración real:{' '}
                <strong>
                  {activeRun.metrics?.scan_duration_ms
                    ? `${(activeRun.metrics.scan_duration_ms / 1000).toFixed(2)}s`
                    : '—'}
                </strong>
              </span>
              <span className="tabular-nums">
                Promedio por enlace:{' '}
                <strong>
                  {avgLinkMs > 0 ? `${avgLinkMs} ms (${getSpeedRating(avgLinkMs).label})` : '—'}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setDetailTab('links')}
                className="px-3 py-1.5 font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181B] text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
              >
                Ver {(activeRun.links || []).length} enlaces
              </button>
              <button
                type="button"
                onClick={() => setDetailTab('timing')}
                className="px-3 py-1.5 font-medium rounded-md text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 transition-colors"
              >
                Ver velocidad e historial
              </button>
            </div>
          </div>
        )}

        {/* Panel de Tiempos y Latencias de la URL (solo en pestaña Velocidad e historial) */}
        {activeRun.status === 'COMPLETED' && detailTab === 'timing' && (
        <section className="surface-panel rounded-lg p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Timer className="w-4 h-4 text-amber-500" aria-hidden="true" />
              <span>Tiempos y latencias</span>
            </h2>
            <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
              {activeRun.metrics?.scan_mode === 'deep' ? 'Modo profundo' : 'Modo rápido'} • #
              {activeRun.job_id.slice(0, 8)}
            </span>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#0D0D10] border border-zinc-200 dark:border-zinc-800">
              <div className="text-zinc-500 dark:text-zinc-400">Duración real del escaneo</div>
              <div className="text-lg font-mono font-semibold text-zinc-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                {activeRun.metrics?.scan_duration_ms
                  ? `${(activeRun.metrics.scan_duration_ms / 1000).toFixed(2)}s`
                  : '—'}
              </div>
              <div className="text-[11px] text-zinc-500 tabular-nums">
                Carga + SSL + análisis en paralelo
              </div>
            </div>
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#0D0D10] border border-zinc-200 dark:border-zinc-800">
              <div className="text-zinc-500 dark:text-zinc-400">Velocidad prom. / enlace</div>
              <div className="text-lg font-mono font-semibold text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                {avgLinkMs > 0 ? `${avgLinkMs} ms` : '—'}
              </div>
              <div className="text-[11px] text-zinc-500">
                {avgLinkMs > 0 ? `${getSpeedRating(avgLinkMs).label} (por petición)` : 'Sin medición'}
              </div>
            </div>
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#0D0D10] border border-zinc-200 dark:border-zinc-800">
              <div className="text-zinc-500 dark:text-zinc-400">Enlace más rápido</div>
              <div className="text-lg font-mono font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                {minLinkMs > 0 ? `${minLinkMs} ms` : '—'}
              </div>
              <div className="text-[11px] text-zinc-500">Mínimo medido</div>
            </div>
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#0D0D10] border border-zinc-200 dark:border-zinc-800">
              <div className="text-zinc-500 dark:text-zinc-400">Enlace más lento</div>
              <div className="text-lg font-mono font-semibold text-zinc-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                {maxLinkMs > 0 ? `${maxLinkMs} ms` : '—'}
              </div>
              <div className="text-[11px] text-zinc-500">Máximo medido</div>
            </div>
          </div>

          {timingChartData.length > 1 ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
              <div>
                <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-2">
                  Duración por auditoría (segundos)
                </div>
                <div className="h-40 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={timingChartData} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={isDark ? '#27272A' : '#E4E4E7'}
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: isDark ? '#A1A1AA' : '#52525B' }}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: isDark ? '#A1A1AA' : '#52525B' }}
                        unit="s"
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isDark ? '#18181B' : '#FFFFFF',
                          borderColor: isDark ? '#27272A' : '#E4E4E7',
                          fontSize: '12px',
                        }}
                      />
                      <Bar
                        dataKey="totalSec"
                        name="Duración total (s)"
                        fill="#F59E0B"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={56}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-2">
                  Velocidad promedio por enlace (ms)
                </div>
                <div className="h-40 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={timingChartData} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={isDark ? '#27272A' : '#E4E4E7'}
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: isDark ? '#A1A1AA' : '#52525B' }}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: isDark ? '#A1A1AA' : '#52525B' }}
                        unit=" ms"
                        allowDecimals={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: isDark ? '#18181B' : '#FFFFFF',
                          borderColor: isDark ? '#27272A' : '#E4E4E7',
                          fontSize: '12px',
                        }}
                      />
                      <Bar
                        dataKey="avgLinkMs"
                        name="Velocidad prom. (ms)"
                        fill="#10B981"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={56}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 pt-1">
              Solo hay 1 auditoría registrada en este modo. Ejecuta al menos una segunda revisión para ver los gráficos comparativos de evolución.
            </p>
          )}
        </section>
        )}
      </div>
    );
  }

  // --- Vista de lista única por URL ---
  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <ListChecks className="w-5 h-5 text-amber-500" aria-hidden="true" />
            <span>Listas de auditorías</span>
          </h1>
          <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">
            {user
              ? 'Sitios auditados guardados en PostgreSQL. Entra a cualquiera para ver sus tiempos, latencias y enlaces.'
              : 'Sitios auditados en esta sesión. Inicia sesión para guardar en BD, analizar todo el sitio y vigilar 24/7.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Actualizar
          </button>
          {history.length > 0 && (
            confirmClearAll ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyClear}
                  onClick={async () => {
                    setBusyClear(true);
                    await onClearHistory();
                    setBusyClear(false);
                    setConfirmClearAll(false);
                    setQuery('');
                  }}
                  className="px-3 py-2 text-xs font-semibold rounded-md bg-red-600 hover:bg-red-500 text-white transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {busyClear ? 'Limpiando...' : 'Confirmar limpieza'}
                </button>
                <button
                  type="button"
                  disabled={busyClear}
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2.5 py-2 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#141418] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/60 bg-white dark:bg-[#141418] text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Limpiar historial
              </button>
            )
          )}
          <button
            type="button"
            onClick={onGoToMonitors}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#141418] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
          >
            <Radar className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
            Monitores 24/7
          </button>
          <button
            type="button"
            onClick={onGoToScanner}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors whitespace-nowrap"
          >
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            Nuevo escaneo
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="surface-panel rounded-lg p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Sitios auditados
          </div>
          <div className="text-2xl font-mono font-semibold text-zinc-900 dark:text-zinc-100 mt-1 tabular-nums">
            {stats.uniqueSites}
          </div>
          <div className="text-[11px] text-zinc-500 mt-0.5">{stats.totalRuns} ejecuciones</div>
        </div>
        <div className="surface-panel rounded-lg p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            En curso (segundo plano)
          </div>
          <div className="text-2xl font-mono font-semibold text-amber-600 dark:text-amber-400 mt-1 tabular-nums flex items-center gap-2">
            {stats.active}
            {stats.active > 0 && <Activity className="w-4 h-4 animate-pulse" aria-hidden="true" />}
          </div>
        </div>
        <div className="surface-panel rounded-lg p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Completados
          </div>
          <div className="text-2xl font-mono font-semibold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {stats.completed}
          </div>
        </div>
        <div className="surface-panel rounded-lg p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Score promedio
          </div>
          <div className="text-2xl font-mono font-semibold text-zinc-900 dark:text-zinc-100 mt-1 tabular-nums">
            {stats.avgScore !== null ? `${stats.avgScore}/100` : '—'}
          </div>
        </div>
      </div>

      {/* Filters + Search */}
      <div className="surface-panel rounded-lg overflow-hidden">
        <div className="p-3.5 sm:px-5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'all', label: `Todos (${stats.uniqueSites})` },
                { id: 'active', label: `En curso (${stats.active})` },
                { id: 'completed', label: `Completados (${stats.completed})` },
                { id: 'failed', label: `Fallidos (${stats.failed})` },
              ] as Array<{ id: AuditFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  filter === tab.id
                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por URL..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {filteredGroups.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <AlertTriangle className="w-6 h-6 text-zinc-400 mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
              No hay sitios que coincidan con el filtro actual
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Ejecuta un escaneo desde el Escáner para que aparezca aquí automáticamente.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Cards (< md) */}
            <div className="md:hidden divide-y divide-zinc-200 dark:divide-zinc-800">
              {filteredGroups.map((group) => {
                const scan = group.latest;
                const isRunning = scan.status === 'PENDING' || scan.status === 'RUNNING';
                const isSelected = activeJobId === scan.job_id;
                const pct = scan.progress?.percent ?? (scan.status === 'COMPLETED' ? 100 : 0);
                const avgMs = computeAvgLinkLatency(scan);
                return (
                  <button
                    key={`m-${group.url}`}
                    type="button"
                    onClick={() => {
                      setSelectedUrl(group.url);
                      setSelectedRunJobId(scan.job_id);
                    }}
                    className={`w-full text-left p-4 space-y-2 transition-colors ${
                      isSelected
                        ? 'bg-amber-500/5'
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-mono text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {group.url}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                          <span>{group.runs.length} análisis</span>
                          <span>•</span>
                          <span>{scan.metrics?.scan_mode === 'deep' ? 'Profundo' : 'Rápido'}</span>
                          <span>•</span>
                          <span className="font-mono">{formatDate(scan.created_at)}</span>
                        </div>
                      </div>
                      <div className="shrink-0">{statusBadge(scan.status)}</div>
                    </div>

                    {isRunning && scan.progress && (
                      <div className="space-y-1">
                        <div className="h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-amber-500 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="text-[10px] font-mono text-zinc-500 tabular-nums">
                          {scan.progress.processed_links}/{scan.progress.total_links || '?'} ({pct}%)
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums pt-0.5">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px]">
                        <span className="text-zinc-700 dark:text-zinc-300">
                          {scan.metrics?.total_links ?? 0} enlaces /{' '}
                          <span
                            className={
                              (scan.metrics?.broken_links ?? 0) > 0
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }
                          >
                            {scan.metrics?.broken_links ?? 0} rotos
                          </span>
                        </span>
                        {scan.metrics?.scan_duration_ms ? (
                          <span className="text-zinc-500 dark:text-zinc-400">
                            {(scan.metrics.scan_duration_ms / 1000).toFixed(2)}s
                            {avgMs > 0 ? ` (${avgMs}ms)` : ''}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {scan.status === 'COMPLETED' && (
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {scan.metrics.health_score}/100
                          </span>
                        )}
                        <span className="inline-flex items-center gap-0.5 font-sans font-medium text-amber-700 dark:text-amber-400">
                          Ver
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Desktop & Tablet Table (>= md) */}
            <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0D0D10] text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  <th className="py-2.5 px-5">Sitio / URL</th>
                  <th className="py-2.5 px-4">Estado</th>
                  <th className="py-2.5 px-4">Enlaces</th>
                  <th className="py-2.5 px-4">Tiempo / Latencia</th>
                  <th className="py-2.5 px-4">Salud</th>
                  <th className="py-2.5 px-4">Última</th>
                  <th className="py-2.5 px-5 text-right">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 text-xs">
                {filteredGroups.map((group) => {
                  const scan = group.latest;
                  const isRunning = scan.status === 'PENDING' || scan.status === 'RUNNING';
                  const isSelected = activeJobId === scan.job_id;
                  const pct = scan.progress?.percent ?? (scan.status === 'COMPLETED' ? 100 : 0);
                  const avgMs = computeAvgLinkLatency(scan);
                  return (
                    <tr
                      key={group.url}
                      onClick={() => {
                        setSelectedUrl(group.url);
                        setSelectedRunJobId(scan.job_id);
                      }}
                      className={`cursor-pointer transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-900/60 ${
                        isSelected ? 'bg-amber-500/5' : ''
                      }`}
                    >
                      <td className="py-3 px-5 max-w-[300px]">
                        <div className="font-mono font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {group.url}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-2 mt-0.5">
                          <span className="font-medium text-zinc-700 dark:text-zinc-300">
                            {group.runs.length}{' '}
                            {group.runs.length === 1 ? 'análisis' : 'análisis'}
                          </span>
                          <span>•</span>
                          <span>{scan.metrics?.scan_mode === 'deep' ? 'Profundo' : 'Rápido'}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {statusBadge(scan.status)}
                        {isRunning && scan.progress && (
                          <div className="mt-1.5 w-32">
                            <div className="h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-amber-500 transition-all duration-300"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className="text-[10px] font-mono text-zinc-500 mt-0.5 tabular-nums">
                              {scan.progress.processed_links}/{scan.progress.total_links || '?'} ({pct}%)
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                        <span className="text-zinc-700 dark:text-zinc-300">
                          {scan.metrics?.total_links ?? 0} total /{' '}
                          <span
                            className={
                              (scan.metrics?.broken_links ?? 0) > 0
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }
                          >
                            {scan.metrics?.broken_links ?? 0} rotos
                          </span>
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                        {scan.metrics?.scan_duration_ms
                          ? `${(scan.metrics.scan_duration_ms / 1000).toFixed(2)}s`
                          : '—'}
                        {avgMs > 0 && (
                          <span className="text-[11px] text-zinc-400 ml-1">({avgMs} ms/link)</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                        {scan.status === 'COMPLETED' ? (
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {scan.metrics.health_score}/100
                          </span>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {formatDate(scan.created_at)}
                        </span>
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2">
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                            Ver tiempos
                            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onClearHistory(group.url);
                            }}
                            title={`Eliminar auditorías de ${group.url}`}
                            aria-label={`Eliminar auditorías de ${group.url}`}
                            className="p-1 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
    </div>
  );
}
