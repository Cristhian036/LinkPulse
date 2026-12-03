import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  CheckCircle2,
  Clock,
  Edit3,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { IncidentRecord, MonitorRecord, ScanRecord } from '../../back/types/linkpulse';

interface MonitorsViewProps {
  prefillUrl: string | null;
  onClearPrefill: () => void;
  onOpenTelegramTab: () => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
  onAuditCompleted: (scan: ScanRecord) => void;
}

type StatusFilter = 'all' | 'up' | 'issues' | 'paused';
type MonitorSortField = 'default' | 'name' | 'status' | 'latency' | 'health';
type IncidentFilter = 'all' | 'critical' | 'sent' | 'failed';

const UPTIME_OPTIONS = [1, 5, 10, 15];
const AUDIT_OPTIONS = [1, 6, 12, 24];

function formatPeruDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })} PET`;
}

function formatPeruClock(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toLocaleTimeString('es-PE', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })} PET`;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Pendiente';
  const diffSec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 0) {
    const abs = Math.abs(diffSec);
    if (abs < 60) return `en ${abs}s`;
    if (abs < 3600) return `en ${Math.round(abs / 60)}m`;
    return `en ${Math.round(abs / 3600)}h`;
  }
  if (diffSec < 60) return `hace ${diffSec}s`;
  if (diffSec < 3600) return `hace ${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `hace ${Math.floor(diffSec / 3600)}h`;
  return formatPeruDateTime(iso) || 'Pendiente';
}

function formatDowntime(seconds: number | null): string | null {
  if (!seconds || seconds <= 0) return null;
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m < 60) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function MonitorsView({
  prefillUrl,
  onClearPrefill,
  onOpenTelegramTab,
  onOpenAuth,
  onAuditCompleted,
}: MonitorsViewProps) {
  const { user, account, authLoading, authError, authorizedFetch } =
    useAuth();

  const [monitors, setMonitors] = useState<MonitorRecord[]>([]);
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [uptimeMin, setUptimeMin] = useState(5);
  const [auditHours, setAuditHours] = useState(6);
  const [sslDays, setSslDays] = useState(15);
  const [submitting, setSubmitting] = useState(false);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<MonitorSortField>('default');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [incidentFilter, setIncidentFilter] = useState<IncidentFilter>('all');
  const [showAllIncidents, setShowAllIncidents] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const handleToggleSort = (field: Exclude<MonitorSortField, 'default'>) => {
    if (sortField !== field) {
      setSortField(field);
      setSortDir(field === 'latency' || field === 'health' ? 'desc' : 'asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortField('default');
    }
  };

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [monRes, incRes] = await Promise.all([
        authorizedFetch('/api/monitors'),
        authorizedFetch('/api/incidents'),
      ]);
      if (monRes.ok) {
        const data = await monRes.json();
        setMonitors(data.monitors || []);
      }
      if (incRes.ok) {
        const data = await incRes.json();
        setIncidents(data.incidents || []);
      }
    } catch {
      setFeedback({ type: 'err', text: 'No se pudieron cargar los sitios monitoreados.' });
    } finally {
      setLoading(false);
    }
  }, [authorizedFetch, user]);

  useEffect(() => {
    if (user) {
      void loadData();
    } else {
      setMonitors([]);
      setIncidents([]);
    }
  }, [user, loadData]);

  useEffect(() => {
    if (prefillUrl) {
      let defaultName = prefillUrl;
      try {
        defaultName = new URL(prefillUrl).hostname;
      } catch {
        // keep raw
      }
      setEditingId(null);
      setNameInput(defaultName);
      setUrlInput(prefillUrl);
      setUptimeMin(5);
      setAuditHours(6);
      setSslDays(15);
      setShowForm(true);
      onClearPrefill();
    }
  }, [prefillUrl, onClearPrefill]);

  const resetForm = () => {
    setEditingId(null);
    setNameInput('');
    setUrlInput('');
    setUptimeMin(5);
    setAuditHours(6);
    setSslDays(15);
    setShowForm(false);
  };

  const openEdit = (m: MonitorRecord) => {
    setEditingId(m.id);
    setNameInput(m.name);
    setUrlInput(m.url);
    setUptimeMin(m.uptime_interval_min);
    setAuditHours(m.audit_interval_hours);
    setSslDays(m.ssl_alert_days);
    setShowForm(true);
    setFeedback(null);
  };

  const handleSubmitForm = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);

    try {
      const payload = {
        name: nameInput.trim(),
        url: urlInput.trim(),
        uptime_interval_min: uptimeMin,
        audit_interval_hours: auditHours,
        ssl_alert_days: sslDays,
      };

      const endpoint = editingId ? `/api/monitors/${editingId}` : '/api/monitors';
      const method = editingId ? 'PATCH' : 'POST';

      const res = await authorizedFetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo guardar el monitor.' });
        return;
      }

      setFeedback({
        type: 'ok',
        text: editingId
          ? `Monitor "${data.monitor.name}" actualizado.`
          : `Monitor "${data.monitor.name}" creado y verificado inicialmente.`,
      });
      resetForm();
      await loadData();
    } catch {
      setFeedback({ type: 'err', text: 'Error de conexión al guardar el monitor.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckNow = async (monitor: MonitorRecord) => {
    setBusyAction(`check-${monitor.id}`);
    setFeedback(null);
    try {
      const res = await authorizedFetch(`/api/monitors/${monitor.id}/check`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo verificar el sitio.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Verificación de ${monitor.name}: estado ${data.monitor.status}${data.monitor.last_latency_ms ? ` (${data.monitor.last_latency_ms} ms)` : ''}.`,
      });
      await loadData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleAuditNow = async (monitor: MonitorRecord) => {
    setBusyAction(`audit-${monitor.id}`);
    setFeedback(null);
    try {
      const res = await authorizedFetch(`/api/monitors/${monitor.id}/audit`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo ejecutar la auditoría.' });
        return;
      }
      if (data.scan) {
        onAuditCompleted(data.scan);
      }
      setFeedback({
        type: 'ok',
        text: `Auditoría completa de ${monitor.name} finalizada${data.monitor.last_health_score !== null ? ` · Salud ${data.monitor.last_health_score}/100` : ''}.`,
      });
      await loadData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePause = async (monitor: MonitorRecord) => {
    setBusyAction(`pause-${monitor.id}`);
    setFeedback(null);
    try {
      const res = await authorizedFetch(`/api/monitors/${monitor.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_paused: !monitor.is_paused }),
      });
      if (res.ok) {
        await loadData();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async (monitorId: number) => {
    setBusyAction(`delete-${monitorId}`);
    setFeedback(null);
    try {
      const res = await authorizedFetch(`/api/monitors/${monitorId}`, { method: 'DELETE' });
      if (res.ok) {
        setConfirmDeleteId(null);
        setFeedback({ type: 'ok', text: 'Sitio eliminado del monitoreo continuo.' });
        await loadData();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const kpis = useMemo(() => {
    const up = monitors.filter((m) => m.status === 'UP').length;
    const down = monitors.filter((m) => m.status === 'DOWN').length;
    const degraded = monitors.filter((m) => m.status === 'DEGRADED').length;
    const withUptime = monitors.filter((m) => m.uptime_pct !== null);
    const avgUptime =
      withUptime.length > 0
        ? (
            withUptime.reduce((acc, m) => acc + (m.uptime_pct ?? 0), 0) / withUptime.length
          ).toFixed(1)
        : null;
    return { total: monitors.length, up, down, degraded, avgUptime };
  }, [monitors]);

  const filteredMonitors = useMemo(() => {
    const matched = monitors.filter((m) => {
      if (statusFilter === 'up' && m.status !== 'UP') return false;
      if (statusFilter === 'issues' && m.status !== 'DOWN' && m.status !== 'DEGRADED') return false;
      if (statusFilter === 'paused' && !m.is_paused) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return m.name.toLowerCase().includes(q) || m.url.toLowerCase().includes(q);
      }
      return true;
    });

    if (sortField === 'default') return matched;
    const mult = sortDir === 'asc' ? 1 : -1;
    const statusWeight: Record<string, number> = { DOWN: 0, DEGRADED: 1, UNKNOWN: 2, PAUSED: 3, UP: 4 };
    return [...matched].sort((a, b) => {
      if (sortField === 'name') return a.name.localeCompare(b.name) * mult;
      if (sortField === 'status') {
        return ((statusWeight[a.status] ?? 9) - (statusWeight[b.status] ?? 9)) * mult;
      }
      if (sortField === 'latency') {
        return ((a.last_latency_ms ?? -1) - (b.last_latency_ms ?? -1)) * mult;
      }
      return ((a.last_health_score ?? -1) - (b.last_health_score ?? -1)) * mult;
    });
  }, [monitors, statusFilter, search, sortField, sortDir]);

  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      if (incidentFilter === 'critical') {
        return inc.severity === 'critical' || inc.severity === 'warning';
      }
      if (incidentFilter === 'sent') return inc.telegram_status === 'sent';
      if (incidentFilter === 'failed') return inc.telegram_status === 'failed';
      return true;
    });
  }, [incidents, incidentFilter]);

  const visibleIncidents = showAllIncidents
    ? filteredIncidents
    : filteredIncidents.slice(0, 10);

  const hasMonitorFilters = statusFilter !== 'all' || search.trim().length > 0;

  if (authLoading) {
    return (
      <div className="max-w-6xl mx-auto space-y-6" aria-busy="true">
        <div className="space-y-2">
          <div className="h-7 w-56 bg-zinc-200 dark:bg-zinc-800 rounded animate-pulse" />
          <div className="h-4 w-96 max-w-full bg-zinc-200/70 dark:bg-zinc-800/70 rounded animate-pulse" />
        </div>
        <div className="surface-panel rounded-lg p-6 h-48 animate-pulse" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight text-balance">
            Monitoreo continuo de sitios web
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
            Registra tus páginas para vigilar caídas cada 1–15 min, ejecutar auditorías periódicas y recibir alertas en Telegram.
          </p>
        </div>

        <section className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
          <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-2.5">
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Inicia sesión para gestionar tus monitores
              </h2>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-xl">
                Tus sitios monitoreados, frecuencias personalizadas, historial de incidentes y vínculo de Telegram se guardan de forma privada en tu cuenta para mantenerse activos entre sesiones.
              </p>
            </div>

            {authError && (
              <div
                role="alert"
                className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md px-3.5 py-2.5"
              >
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap"
              >
                <span>Iniciar sesión</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
              >
                <span>Crear cuenta</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 p-6 sm:p-8 bg-zinc-50/70 dark:bg-[#0D0D10] space-y-4">
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Cómo funciona el monitoreo continuo
            </h3>
            <ul className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80 text-xs">
              <li className="py-3 first:pt-0 flex items-start gap-2.5">
                <Radar className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                    Detección sin falsos positivos
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                    Verifica caídas con doble fallo consecutivo y mide el tiempo exacto de recuperación.
                  </p>
                </div>
              </li>
              <li className="py-3 flex items-start gap-2.5">
                <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                    Frecuencia configurable por sitio
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                    Ajusta chequeos de disponibilidad (1–15 min) y auditorías de enlaces/SSL (1–24 h).
                  </p>
                </div>
              </li>
              <li className="py-3 last:pb-0 flex items-start gap-2.5">
                <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                    Alertas automáticas a tu Telegram
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                    Recibe avisos de caída, recuperación, SSL por vencer y nuevos enlaces rotos.
                  </p>
                </div>
              </li>
            </ul>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight text-balance">
            Monitores continuos
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
            Vigilancia periódica con doble verificación anti-falsos positivos, auditorías programadas de enlaces/SSL y alertas automáticas a Telegram.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (showForm && !editingId) {
                resetForm();
              } else {
                setEditingId(null);
                setNameInput('');
                setUrlInput('');
                setUptimeMin(5);
                setAuditHours(6);
                setSslDays(15);
                setShowForm(true);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Agregar sitio</span>
          </button>
        </div>
      </div>

      {/* Telegram Link Prompt Banner if not yet linked */}
      {account && !account.telegram.linked && (
        <div className="rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/60">
          <div className="text-xs text-zinc-700 dark:text-zinc-300">
            <strong className="font-semibold text-zinc-900 dark:text-zinc-100">
              Canal de Telegram sin vincular:
            </strong>{' '}
            conecta tu bot o Chat ID para recibir avisos instantáneos cuando alguno de tus sitios sufra una caída o presente nuevos enlaces rotos.
          </div>
          <button
            type="button"
            onClick={onOpenTelegramTab}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 rounded-md transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Configurar Telegram</span>
          </button>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`text-xs sm:text-sm rounded-md px-4 py-3 border flex items-center justify-between gap-3 ${
            feedback.type === 'err'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/70 text-red-900 dark:text-red-200'
              : 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Cerrar aviso"
            className="text-current opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Unified 4-Column KPI Grid */}
      <section className="surface-panel rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
        <div className="p-4 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2">
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Sitios operativos (UP)
          </span>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {kpis.up}
            <span className="text-sm font-normal text-zinc-400 dark:text-zinc-500">
              /{kpis.total}
            </span>
          </div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            {kpis.degraded > 0 ? `${kpis.degraded} degradado(s)` : 'Sin advertencias activas'}
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2">
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Caídas activas (DOWN)
          </span>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              kpis.down > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-zinc-900 dark:text-zinc-100'
            }`}
          >
            {kpis.down}
          </div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Validación por doble fallo consecutivo
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2">
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Disponibilidad promedio
          </span>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {kpis.avgUptime !== null ? `${kpis.avgUptime}%` : '—'}
          </div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Sobre chequeos registrados
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2">
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Alertas Telegram
          </span>
          <div
            className={`text-lg font-bold font-mono ${
              account?.telegram.linked
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {account?.telegram.linked ? 'CONECTADO' : 'PENDIENTE'}
          </div>
          <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate font-mono">
            {account?.telegram.linked
              ? account.telegram.username
                ? `@${account.telegram.username}`
                : `Chat ${account.telegram.chat_id}`
              : 'Sin destino vinculado'}
          </span>
        </div>
      </section>

      {/* Add / Edit Monitor Form */}
      {showForm && (
        <form onSubmit={handleSubmitForm} className="surface-panel rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {editingId ? 'Editar sitio monitoreado' : 'Registrar nuevo sitio para monitoreo continuo'}
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Define frecuencias independientes para detección de caídas y auditorías completas de enlaces y SSL.
              </p>
            </div>
            <button
              type="button"
              onClick={resetForm}
              aria-label="Cerrar formulario"
              className="p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 space-y-1.5">
              <label
                htmlFor="monitor-name"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Nombre del sitio
              </label>
              <input
                id="monitor-name"
                type="text"
                required
                maxLength={80}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Ej. Portal Producción"
                className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="lg:col-span-8 space-y-1.5">
              <label
                htmlFor="monitor-url"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                URL a monitorear
              </label>
              <input
                id="monitor-url"
                type="text"
                inputMode="url"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://tusitio.com"
                className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="lg:col-span-4 space-y-1.5">
              <label
                htmlFor="monitor-uptime"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Chequeo de caídas (uptime)
              </label>
              <select
                id="monitor-uptime"
                value={uptimeMin}
                onChange={(e) => setUptimeMin(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-amber-500"
              >
                {UPTIME_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    Cada {m} minuto{m === 1 ? '' : 's'}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-4 space-y-1.5">
              <label
                htmlFor="monitor-audit"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Auditoría completa (enlaces y SSL)
              </label>
              <select
                id="monitor-audit"
                value={auditHours}
                onChange={(e) => setAuditHours(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-amber-500"
              >
                {AUDIT_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    Cada {h} hora{h === 1 ? '' : 's'}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-4 space-y-1.5">
              <label
                htmlFor="monitor-ssl"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Alertar SSL cuando resten menos de (días)
              </label>
              <input
                id="monitor-ssl"
                type="number"
                min={1}
                max={90}
                value={sslDays}
                onChange={(e) => setSslDays(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0D0D10] flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={resetForm}
              className="px-3.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-md"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md transition-colors"
            >
              {submitting
                ? 'Guardando...'
                : editingId
                  ? 'Guardar cambios'
                  : 'Crear y verificar ahora'}
            </button>
          </div>
        </form>
      )}

      {/* Monitors Table (Sortable + Filter Reset + Clear Human Labels + Confirm/Cancel Delete) */}
      <section className="surface-panel rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Sitios registrados
              <span className="ml-2 font-mono text-xs font-normal text-zinc-500 dark:text-zinc-400 tabular-nums">
                {hasMonitorFilters
                  ? `Mostrando ${filteredMonitors.length} de ${monitors.length}`
                  : `(${monitors.length})`}
              </span>
            </h2>
            <div className="relative w-full sm:w-auto">
              <Search
                className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar sitio o URL..."
                aria-label="Buscar sitios monitoreados"
                className="pl-8 pr-3 py-1.5 text-xs bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-amber-500 w-full sm:w-52"
              />
            </div>
            {hasMonitorFilters && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setSearch('');
                }}
                className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap"
              >
                Limpiar filtros
              </button>
            )}
          </div>

          <div
            className="flex flex-wrap items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md self-start md:self-auto max-w-full"
            role="group"
            aria-label="Filtrar sitios por estado"
          >
            {(
              [
                ['all', `Todos (${monitors.length})`],
                ['up', `Operativos (${kpis.up})`],
                ['issues', `Incidentes (${kpis.down + kpis.degraded})`],
                ['paused', `Pausados (${monitors.filter((m) => m.is_paused).length})`],
              ] as Array<[StatusFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  statusFilter === key
                    ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading && monitors.length === 0 ? (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="px-5 py-4 flex items-center justify-between gap-4">
                <div className="space-y-1.5 flex-1">
                  <div className="h-3.5 w-40 bg-zinc-200 dark:bg-zinc-800 rounded animate-pulse" />
                  <div className="h-3 w-64 bg-zinc-200/70 dark:bg-zinc-800/70 rounded animate-pulse" />
                </div>
                <div className="h-6 w-28 bg-zinc-200 dark:bg-zinc-800 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : monitors.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Todavía no tienes sitios en monitoreo continuo
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto leading-relaxed">
              Agrega tu primera página web para detectar caídas automáticamente y auditar enlaces rotos y vigencia SSL según tu horario.
            </p>
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Registrar primer sitio</span>
            </button>
          </div>
        ) : filteredMonitors.length === 0 ? (
          <div className="p-8 text-center space-y-2.5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Ningún sitio coincide con los filtros actuales.
            </p>
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setSearch('');
              }}
              className="inline-flex items-center px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded-md transition-colors"
            >
              Restablecer filtros
            </button>
          </div>
        ) : (
          <>
            {/* Mobile Monitor Cards (< md) */}
            <div className="md:hidden divide-y divide-zinc-200 dark:divide-zinc-800">
              {filteredMonitors.map((m) => (
                <div key={`m-${m.id}`} className="p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {m.name}
                      </div>
                      <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                        {m.url}
                      </div>
                      {m.last_error && (
                        <div className="text-[11px] text-red-600 dark:text-red-400 break-words mt-0.5">
                          {m.last_error}
                        </div>
                      )}
                    </div>
                    <div className="text-right font-mono shrink-0">
                      <span
                        className={`font-semibold ${
                          m.status === 'UP'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : m.status === 'DOWN'
                              ? 'text-red-600 dark:text-red-400'
                              : m.status === 'DEGRADED'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        {m.status === 'UP'
                          ? 'OPERATIVO'
                          : m.status === 'DOWN'
                            ? 'CAÍDO'
                            : m.status === 'DEGRADED'
                              ? 'DEGRADADO'
                              : m.status === 'PAUSED'
                                ? 'PAUSADO'
                                : 'PENDIENTE'}
                      </span>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                        {m.last_http_status ? `HTTP ${m.last_http_status}` : 'Pendiente'}
                        {formatPeruClock(m.last_checked_at) ? ` · ${formatPeruClock(m.last_checked_at)}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 p-2.5 rounded-md bg-zinc-50 dark:bg-[#0D0D10] border border-zinc-200/80 dark:border-zinc-800 font-mono tabular-nums text-[11px]">
                    <div>
                      <div className="text-zinc-500 dark:text-zinc-400 font-sans">Latencia</div>
                      <div className="text-zinc-900 dark:text-zinc-100 font-semibold mt-0.5">
                        {m.last_latency_ms !== null ? `${m.last_latency_ms} ms` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-zinc-500 dark:text-zinc-400 font-sans">Salud / SSL</div>
                      <div className="text-zinc-900 dark:text-zinc-100 font-semibold mt-0.5">
                        {m.last_health_score !== null ? `${m.last_health_score}/100` : '—'}
                        {m.last_ssl_days !== null ? ` · ${m.last_ssl_days}d` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-zinc-500 dark:text-zinc-400 font-sans">Frecuencia</div>
                      <div className="text-zinc-900 dark:text-zinc-100 font-semibold mt-0.5">
                        {m.uptime_interval_min}m / {m.audit_interval_hours}h
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCheckNow(m)}
                        disabled={busyAction !== null}
                        className="px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded transition-colors"
                      >
                        {busyAction === `check-${m.id}` ? 'Probando...' : 'Comprobar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAuditNow(m)}
                        disabled={busyAction !== null}
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded transition-colors"
                      >
                        {busyAction === `audit-${m.id}` ? 'Auditando...' : 'Auditar'}
                      </button>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleTogglePause(m)}
                        disabled={busyAction !== null}
                        aria-label={m.is_paused ? 'Reanudar monitor' : 'Pausar monitor'}
                        className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 rounded transition-colors"
                      >
                        {m.is_paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(m)}
                        aria-label="Editar monitor"
                        className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 rounded transition-colors"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      {confirmDeleteId === m.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDelete(m.id)}
                            disabled={busyAction !== null}
                            className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-500 rounded transition-colors"
                          >
                            Eliminar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 rounded"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(m.id)}
                          aria-label="Eliminar monitor"
                          className="p-1.5 text-zinc-500 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop & Tablet Table (>= md) */}
            <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#0D0D10] text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <th className="py-2.5 px-5">
                    <button
                      type="button"
                      onClick={() => handleToggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                    >
                      <span>Sitio</span>
                      {sortField === 'name' ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-50" />
                      )}
                    </button>
                  </th>
                  <th className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => handleToggleSort('status')}
                      className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                    >
                      <span>Estado</span>
                      {sortField === 'status' ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-50" />
                      )}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleSort('latency')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                    >
                      <span>Latencia / Uptime</span>
                      {sortField === 'latency' ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-50" />
                      )}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleSort('health')}
                      className="inline-flex items-center justify-end gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                    >
                      <span>Salud / SSL</span>
                      {sortField === 'health' ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-50" />
                      )}
                    </button>
                  </th>
                  <th className="py-2.5 px-3">Frecuencia</th>
                  <th className="py-2.5 px-5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70 text-xs">
                {filteredMonitors.map((m) => (
                  <tr
                    key={m.id}
                    className="hover:bg-zinc-50 dark:hover:bg-[#18181B]/60 transition-colors"
                  >
                    <td className="py-3.5 px-5 max-w-xs">
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {m.name}
                      </div>
                      <div
                        className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5"
                        title={m.url}
                      >
                        {m.url}
                      </div>
                      {m.last_error && (
                        <div className="text-[11px] text-red-600 dark:text-red-400 truncate mt-0.5">
                          {m.last_error}
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-3 whitespace-nowrap font-mono">
                      <span
                        className={`font-semibold ${
                          m.status === 'UP'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : m.status === 'DOWN'
                              ? 'text-red-600 dark:text-red-400'
                              : m.status === 'DEGRADED'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        {m.status === 'UP'
                          ? 'OPERATIVO'
                          : m.status === 'DOWN'
                            ? 'CAÍDO'
                            : m.status === 'DEGRADED'
                              ? 'DEGRADADO'
                              : m.status === 'PAUSED'
                                ? 'PAUSADO'
                                : 'PENDIENTE'}
                      </span>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums mt-0.5">
                        {m.last_http_status ? `HTTP ${m.last_http_status}` : 'Pendiente'}
                        {formatPeruClock(m.last_checked_at) ? ` · ${formatPeruClock(m.last_checked_at)}` : ''}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="text-zinc-900 dark:text-zinc-100">
                        {m.last_latency_ms !== null ? `${m.last_latency_ms} ms` : '—'}
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        {m.uptime_pct !== null ? `${m.uptime_pct}% disp.` : 'Sin datos'}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="text-zinc-900 dark:text-zinc-100">
                        {m.last_health_score !== null ? `${m.last_health_score}/100` : 'Sin auditar'}
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        {m.last_broken_links !== null ? `${m.last_broken_links} rotos` : '—'}
                        {m.last_ssl_days !== null ? ` · SSL ${m.last_ssl_days}d` : ''}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 tabular-nums whitespace-nowrap text-[11px] text-zinc-600 dark:text-zinc-400">
                      <div>
                        Uptime: cada {m.uptime_interval_min} min
                        {formatPeruClock(m.next_check_at) ? ` (${formatPeruClock(m.next_check_at)})` : ''}
                      </div>
                      <div className="mt-0.5">
                        Auditoría: cada {m.audit_interval_hours} h
                        {formatPeruClock(m.last_audited_at) ? ` · últ. ${formatPeruClock(m.last_audited_at)}` : ''}
                      </div>
                    </td>

                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleCheckNow(m)}
                          disabled={busyAction !== null}
                          title="Comprobar disponibilidad ahora"
                          className="px-2.5 py-1 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded transition-colors"
                        >
                          {busyAction === `check-${m.id}` ? 'Probando...' : 'Comprobar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAuditNow(m)}
                          disabled={busyAction !== null}
                          title="Ejecutar auditoría completa (enlaces y SSL)"
                          className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded transition-colors"
                        >
                          {busyAction === `audit-${m.id}` ? 'Auditando...' : 'Auditar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleTogglePause(m)}
                          disabled={busyAction !== null}
                          title={m.is_paused ? 'Reanudar monitor' : 'Pausar monitor'}
                          aria-label={m.is_paused ? 'Reanudar monitor' : 'Pausar monitor'}
                          className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 rounded transition-colors"
                        >
                          {m.is_paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(m)}
                          title="Editar monitor"
                          aria-label="Editar monitor"
                          className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 rounded transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteId === m.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDelete(m.id)}
                              disabled={busyAction !== null}
                              className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-500 rounded transition-colors"
                            >
                              Eliminar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 rounded transition-colors"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(m.id)}
                            title="Eliminar monitor"
                            aria-label="Eliminar monitor"
                            className="p-1.5 text-zinc-500 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      {/* Recent Incidents & Alert Delivery Timeline (Filterable + Expandable) */}
      <section className="surface-panel rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Incidentes y alertas recientes
              <span className="ml-2 font-mono text-xs font-normal text-zinc-500 dark:text-zinc-400 tabular-nums">
                ({filteredIncidents.length})
              </span>
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Registro cronológico de caídas, recuperaciones, avisos SSL, enlaces rotos y entregas a Telegram.
            </p>
          </div>

          {incidents.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md self-start sm:self-auto max-w-full"
              role="group"
              aria-label="Filtrar incidentes"
            >
              {(
                [
                  ['all', 'Todos'],
                  ['critical', 'Alertas'],
                  ['sent', 'Enviados'],
                  ['failed', 'Con error'],
                ] as Array<[IncidentFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setIncidentFilter(key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    incidentFilter === key
                      ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {incidents.length === 0 ? (
          <div className="p-6 text-xs text-zinc-500 dark:text-zinc-400 text-center">
            Aún no se registran incidentes ni envíos de alertas en tu cuenta.
          </div>
        ) : filteredIncidents.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No hay registros que coincidan con este filtro.
            </p>
            <button
              type="button"
              onClick={() => setIncidentFilter('all')}
              className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
            >
              Ver todos los incidentes
            </button>
          </div>
        ) : (
          <>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {visibleIncidents.map((inc) => {
                const dt = formatDowntime(inc.downtime_seconds);
                return (
                  <div
                    key={inc.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-zinc-50/70 dark:hover:bg-[#18181B]/40 transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {inc.severity === 'critical' ? (
                        <ShieldAlert className="w-4 h-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
                      ) : inc.severity === 'resolved' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" aria-hidden="true" />
                      ) : inc.severity === 'warning' ? (
                        <Activity className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <Clock className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {inc.title}
                          {dt && (
                            <span className="ml-2 font-mono text-[11px] font-normal text-zinc-500 dark:text-zinc-400">
                              (caída: {dt})
                            </span>
                          )}
                        </div>
                        <p className="text-zinc-600 dark:text-zinc-400 mt-0.5 break-words">
                          {inc.detail}
                        </p>
                        {inc.telegram_error && inc.telegram_status === 'failed' && (
                          <p className="text-[11px] text-red-600 dark:text-red-400 font-mono mt-0.5">
                            Telegram: {inc.telegram_error}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] tabular-nums pl-6 sm:pl-0">
                      <span
                        className={
                          inc.telegram_status === 'sent'
                            ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                            : inc.telegram_status === 'failed'
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : 'text-zinc-500 dark:text-zinc-400'
                        }
                      >
                        Telegram:{' '}
                        {inc.telegram_status === 'sent'
                          ? 'Enviado'
                          : inc.telegram_status === 'failed'
                            ? 'Error'
                            : 'Omitido'}
                      </span>
                      <span
                        className="text-zinc-400 dark:text-zinc-500"
                        title={formatRelativeTime(inc.created_at)}
                      >
                        {formatPeruDateTime(inc.created_at) ?? formatRelativeTime(inc.created_at)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            {filteredIncidents.length > 10 && (
              <div className="px-5 py-2.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-[#0D0D10] text-center">
                <button
                  type="button"
                  onClick={() => setShowAllIncidents((v) => !v)}
                  className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                >
                  {showAllIncidents
                    ? 'Mostrar menos'
                    : `Ver todos los incidentes (${filteredIncidents.length})`}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
