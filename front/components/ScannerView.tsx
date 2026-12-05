import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Layers,
  Lock,
  Minus,
  Network,
  Radar,
  Search,
  Send,
  ShieldCheck,
  Table2,
  X,
  Zap,
} from 'lucide-react';
import {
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
import { useAuth } from '../contexts/AuthContext';
import type {
  LinkCheckResult,
  ScanDiagnostic,
  ScanLinkLimitOption,
  ScanMode,
  ScanRecord,
} from '../../back/types/linkpulse';
import { resolveScanDiagnostic } from '../../back/lib/scan-diagnostics';
import { isLinkAccessRestricted } from '../../back/lib/scanner-core';
import {
  getHumanOriginLabel,
  getSpeedRating,
  SECURITY_HEADER_META,
} from '../lib/scan-summary';
import { LinkDetailDrawer } from './LinkDetailDrawer';
import { ScanHistoryCharts } from './ScanHistoryCharts';
import { SiteMapView } from './SiteMapView';
import {
  GroupInfiniteRow,
  TableInfiniteFooter,
  type BatchSizeOption,
} from './TableInfiniteLoader';

type LinkFilter = 'all' | 'valid' | 'restricted' | 'broken';
type TagFilter = 'all' | 'a' | 'img' | 'assets' | 'sitemap';
type GroupMode = 'none' | 'status' | 'domain';
type SortField = 'default' | 'url' | 'status' | 'latency';
type SortDir = 'asc' | 'desc';

interface LinkGroup {
  key: string;
  label: string;
  subtitle?: string;
  tone: 'danger' | 'warn' | 'ok' | 'neutral';
  links: LinkCheckResult[];
  brokenCount: number;
  avgLatencyMs: number;
  defaultCollapsed: boolean;
}

function extractHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return 'otros';
  }
}

function formatUrlParts(rawUrl: string): { host: string; path: string } {
  try {
    const parsed = new URL(rawUrl);
    const pathAndQuery = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return {
      host: parsed.hostname,
      path: pathAndQuery === '/' ? '/' : pathAndQuery,
    };
  } catch {
    return { host: rawUrl, path: '' };
  }
}

function getFriendlyTagLabel(tagType: LinkCheckResult['tag_type']): {
  label: string;
  techHint: string;
} {
  switch (tagType) {
    case 'img':
      return { label: 'Imagen', techHint: 'Etiqueta HTML <img>' };
    case 'script':
      return { label: 'Script JS', techHint: 'Etiqueta HTML <script>' };
    case 'link':
      return { label: 'Recurso', techHint: 'Etiqueta HTML <link>' };
    case 'sitemap':
      return { label: 'Sitemap', techHint: 'Ruta descubierta en sitemap.xml' };
    default:
      return { label: 'Enlace', techHint: 'Etiqueta HTML <a>' };
  }
}

function humanizeLinkDiagnosis(
  link: LinkCheckResult,
  restricted: boolean,
  trulyBroken: boolean,
): { summary: string; detailTitle: string } {
  const raw = (link.error_detail || '').trim();
  const lower = raw.toLowerCase();
  const code = link.status_code;

  if (restricted) {
    if (code === 401) {
      return {
        summary: 'Requiere autenticación o sesión activa',
        detailTitle: raw || 'HTTP 401 Unauthorized',
      };
    }
    if (code === 429) {
      return {
        summary: 'Límite temporal de peticiones (rate limit)',
        detailTitle: raw || 'HTTP 429 Too Many Requests',
      };
    }
    return {
      summary: 'Acceso restringido por permisos o anti-bots',
      detailTitle: raw || 'HTTP 403 Forbidden',
    };
  }

  if (trulyBroken) {
    if (code === 404) {
      return {
        summary: 'Página no encontrada (corregir)',
        detailTitle: raw || 'HTTP 404 Not Found',
      };
    }
    if (code === 410) {
      return {
        summary: 'Recurso eliminado permanentemente',
        detailTitle: raw || 'HTTP 410 Gone',
      };
    }
    if (code !== null && code >= 500) {
      return {
        summary: `Error interno del servidor remoto (${code})`,
        detailTitle: raw || `HTTP ${code}`,
      };
    }
    if (code !== null && code >= 400) {
      return {
        summary: `Solicitud rechazada por el servidor (${code})`,
        detailTitle: raw || `HTTP ${code}`,
      };
    }
    if (
      lower.includes('enotfound') ||
      lower.includes('resolver el dominio') ||
      lower.includes('dns')
    ) {
      return {
        summary: 'Dominio inexistente o sin registro DNS',
        detailTitle: raw || 'Error de resolución DNS',
      };
    }
    if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted')) {
      return {
        summary: 'Tiempo de espera agotado al conectar',
        detailTitle: raw || 'Timeout de red',
      };
    }
    if (lower.includes('cert') || lower.includes('ssl') || lower.includes('tls')) {
      return {
        summary: 'Error de certificado SSL/TLS en destino',
        detailTitle: raw || 'Error TLS',
      };
    }
    if (
      lower.includes('fetch failed') ||
      lower.includes('econnrefused') ||
      lower.includes('econnreset') ||
      lower.includes('socket')
    ) {
      return {
        summary: 'Conexión rechazada o bloqueada',
        detailTitle: raw || 'Error de conexión de red',
      };
    }
    return {
      summary: raw || 'Recurso no disponible',
      detailTitle: raw || 'Recurso no disponible',
    };
  }

  if (code !== null && code >= 300 && code < 400) {
    return {
      summary: 'Redirige a otra ubicación',
      detailTitle: raw || `HTTP ${code}`,
    };
  }
  if (link.response_time_ms >= 1000) {
    return {
      summary: 'Operativo, pero con respuesta lenta',
      detailTitle: `Latencia de ${link.response_time_ms} ms`,
    };
  }
  return {
    summary: 'Enlace operativo',
    detailTitle: code ? `HTTP ${code} · ${link.response_time_ms} ms` : 'Enlace operativo',
  };
}

interface ScannerViewProps {
  urlInput: string;
  onUrlInputChange: (val: string) => void;
  maxLinks: ScanLinkLimitOption;
  onMaxLinksChange: (limit: ScanLinkLimitOption) => void;
  scanMode: ScanMode;
  onScanModeChange: (mode: ScanMode) => void;
  onSubmitScan: (
    url: string,
    overrideLimit?: ScanLinkLimitOption,
    overrideMode?: ScanMode,
  ) => void;
  currentScan: ScanRecord | null;
  history: ScanRecord[];
  onSelectScan: (scan: ScanRecord) => void;
  onMonitorUrl: (url: string) => void;
  onSendScanToTelegram: (jobId: string) => Promise<{ ok: boolean; message: string }>;
  onDownloadCsv: (jobId: string) => Promise<void>;
  isSubmitting: boolean;
  isPolling: boolean;
  errorMsg: string | null;
  preflightDiagnostic: ScanDiagnostic | null;
  isDark: boolean;
  hideSearchForm?: boolean;
  sectionMode?: 'full' | 'summary' | 'links';
}

const SECURITY_HEADERS = [
  'Strict-Transport-Security',
  'X-Frame-Options',
  'X-Content-Type-Options',
] as const;

function HealthScoreRing({ score, isDark }: { score: number; isDark: boolean }) {
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const strokeDashoffset = circumference - (clamped / 100) * circumference;
  const strokeColor =
    clamped >= 80
      ? isDark
        ? '#10B981'
        : '#15803D'
      : clamped >= 50
        ? isDark
          ? '#F59E0B'
          : '#D97706'
        : '#EF4444';

  return (
    <svg
      width="54"
      height="54"
      viewBox="0 0 54 54"
      className="shrink-0 -rotate-90"
      aria-hidden="true"
    >
      <circle
        cx="27"
        cy="27"
        r={radius}
        fill="none"
        stroke={isDark ? '#27272A' : '#E4E4E7'}
        strokeWidth="4.5"
      />
      <circle
        cx="27"
        cy="27"
        r={radius}
        fill="none"
        stroke={strokeColor}
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={strokeDashoffset}
        className="transition-all duration-300"
      />
    </svg>
  );
}

function ScanDiagnosticBanner({
  diagnostic,
  targetUrl,
  onRetry,
  isBusy,
}: {
  diagnostic: ScanDiagnostic;
  targetUrl?: string;
  onRetry?: () => void;
  isBusy?: boolean;
}) {
  const isError = diagnostic.severity === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`rounded-lg border overflow-hidden ${
        isError
          ? 'bg-red-50/75 dark:bg-red-950/30 border-red-200 dark:border-red-900/60'
          : 'bg-amber-50/75 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/60'
      }`}
    >
      <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          {isError ? (
            <AlertCircle
              className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
          ) : (
            <AlertTriangle
              className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span
                className={`text-xs font-semibold ${
                  isError
                    ? 'text-red-950 dark:text-red-100'
                    : 'text-amber-950 dark:text-amber-100'
                }`}
              >
                {diagnostic.title}
              </span>
              <span
                className={`text-[11px] font-medium ${
                  isError
                    ? 'text-red-700 dark:text-red-300'
                    : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                · {isError ? 'No se pudo leer la página' : 'Lectura limitada'}
              </span>
            </div>

            <p
              className={`text-xs leading-relaxed ${
                isError
                  ? 'text-red-900/90 dark:text-red-200/90'
                  : 'text-amber-950/90 dark:text-amber-200/90'
              }`}
            >
              {diagnostic.summary}
            </p>

            <div
              className={`text-[11px] font-mono tabular-nums ${
                isError
                  ? 'text-red-700/90 dark:text-red-300/80'
                  : 'text-amber-800/90 dark:text-amber-300/80'
              }`}
            >
              {targetUrl ? `${targetUrl} · ` : ''}
              {diagnostic.evidence}
            </div>
          </div>
        </div>

        {isError && onRetry && (
          <button
            type="button"
            disabled={isBusy}
            onClick={onRetry}
            className="px-3 py-1.5 text-xs font-semibold text-red-900 dark:text-red-100 bg-white dark:bg-[#18181B] border border-red-200 dark:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 self-start"
          >
            Reintentar
          </button>
        )}
      </div>

      <div
        className={`px-4 sm:px-5 py-2.5 border-t text-xs leading-relaxed ${
          isError
            ? 'border-red-200/80 dark:border-red-900/50 bg-white/60 dark:bg-[#09090B]/40 text-zinc-700 dark:text-zinc-300'
            : 'border-amber-200/80 dark:border-amber-900/50 bg-white/60 dark:bg-[#09090B]/40 text-zinc-700 dark:text-zinc-300'
        }`}
      >
        <span className="font-semibold text-zinc-900 dark:text-zinc-100">Recomendación: </span>
        {diagnostic.recommendation}
      </div>
    </div>
  );
}

export function ScannerView({
  urlInput,
  onUrlInputChange,
  maxLinks,
  onMaxLinksChange,
  scanMode,
  onScanModeChange,
  onSubmitScan,
  currentScan,
  history,
  onSelectScan,
  onMonitorUrl,
  onSendScanToTelegram,
  onDownloadCsv,
  isSubmitting,
  isPolling,
  errorMsg,
  preflightDiagnostic,
  isDark,
  hideSearchForm = false,
  sectionMode = 'full',
}: ScannerViewProps) {
  const { user } = useAuth();
  const [filter, setFilter] = useState<LinkFilter>('all');
  const [tagFilter, setTagFilter] = useState<TagFilter>('all');
  const [linksViewMode, setLinksViewMode] = useState<'table' | 'map'>('table');
  const [groupMode, setGroupMode] = useState<GroupMode>('status');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('default');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [selectedLink, setSelectedLink] = useState<LinkCheckResult | null>(null);
  const [copiedRowKey, setCopiedRowKey] = useState<string | null>(null);
  const [sendingTelegram, setSendingTelegram] = useState(false);
  const [telegramNotice, setTelegramNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [batchSize, setBatchSize] = useState<BatchSizeOption>(50);
  const [visibleFlatCount, setVisibleFlatCount] = useState<number>(50);
  const [visibleGroupsCount, setVisibleGroupsCount] = useState<number>(25);
  const [groupVisibleCounts, setGroupVisibleCounts] = useState<Record<string, number>>({});
  const tableSectionRef = useRef<HTMLDivElement | null>(null);

  const handleCopyRowUrl = useCallback(async (rowKey: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedRowKey(rowKey);
      window.setTimeout(() => {
        setCopiedRowKey((prev) => (prev === rowKey ? null : prev));
      }, 1500);
    } catch {
      // Clipboard unavailable
    }
  }, []);

  useEffect(() => {
    setSelectedLink(null);
    setTelegramNotice(null);
    setCollapsedGroups({});
    setTagFilter('all');
    setFilter('all');
  }, [currentScan?.job_id]);

  useEffect(() => {
    setCollapsedGroups({});
  }, [groupMode]);

  useEffect(() => {
    setVisibleFlatCount(batchSize);
    setVisibleGroupsCount(batchSize);
    setGroupVisibleCounts({});
  }, [currentScan?.job_id, filter, tagFilter, searchQuery, sortField, sortDir, groupMode, batchSize]);

  const handleLoadMoreFlat = useCallback(() => {
    setVisibleFlatCount((prev) => prev + batchSize);
  }, [batchSize]);

  const handleLoadMoreGroups = useCallback(() => {
    setVisibleGroupsCount((prev) => prev + batchSize);
  }, [batchSize]);

  const handleLoadMoreInGroup = useCallback(
    (groupKey: string) => {
      setGroupVisibleCounts((prev) => ({
        ...prev,
        [groupKey]: (prev[groupKey] ?? batchSize) + batchSize,
      }));
    },
    [batchSize],
  );

  const handleShowAllInGroup = useCallback((groupKey: string, total: number) => {
    setGroupVisibleCounts((prev) => ({
      ...prev,
      [groupKey]: total,
    }));
  }, []);

  const scrollToTableTop = useCallback(() => {
    tableSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleToggleSort = (field: Exclude<SortField, 'default'>) => {
    if (sortField !== field) {
      setSortField(field);
      setSortDir(field === 'latency' ? 'desc' : 'asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortField('default');
    }
  };

  const resetTableFilters = () => {
    setFilter('all');
    setTagFilter('all');
    setSearchQuery('');
    setSortField('default');
  };

  const handleSendTelegram = async () => {
    if (!currentScan) return;
    setSendingTelegram(true);
    setTelegramNotice(null);
    try {
      const result = await onSendScanToTelegram(currentScan.job_id);
      setTelegramNotice({ ok: result.ok, text: result.message });
    } finally {
      setSendingTelegram(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmitScan(urlInput.trim());
  };

  const links = currentScan?.links ?? [];
  const filteredLinks = useMemo(() => {
    const matching = links.filter((link) => {
      const restricted = isLinkAccessRestricted(link);
      const trulyBroken = link.is_broken && !restricted;
      if (filter === 'valid' && (trulyBroken || restricted)) return false;
      if (filter === 'restricted' && !restricted) return false;
      if (filter === 'broken' && !trulyBroken) return false;
      if (tagFilter === 'assets') {
        if (link.tag_type !== 'script' && link.tag_type !== 'link') return false;
      } else if (tagFilter !== 'all' && link.tag_type !== tagFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          link.url.toLowerCase().includes(q) ||
          String(link.status_code ?? '').includes(q) ||
          (link.error_detail ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });

    if (sortField === 'default') return matching;
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...matching].sort((a, b) => {
      if (sortField === 'url') {
        return a.url.localeCompare(b.url) * mult;
      }
      if (sortField === 'status') {
        const sa = a.status_code ?? (a.is_broken ? 999 : 0);
        const sb = b.status_code ?? (b.is_broken ? 999 : 0);
        return (sa - sb) * mult;
      }
      return (a.response_time_ms - b.response_time_ms) * mult;
    });
  }, [links, filter, tagFilter, searchQuery, sortField, sortDir]);

  const hasActiveFilters = filter !== 'all' || tagFilter !== 'all' || searchQuery.trim().length > 0;
  const restrictedCount = links.filter((l) => isLinkAccessRestricted(l)).length;
  const brokenCount = links.filter((l) => l.is_broken && !isLinkAccessRestricted(l)).length;
  const validCount = links.length - brokenCount - restrictedCount;
  const hasSitemapLinks = links.some((l) => l.tag_type === 'sitemap');
  const maxLatencyMs = Math.max(1, ...links.map((l) => l.response_time_ms));
  const targetHost = currentScan?.target_url ? extractHostname(currentScan.target_url) : '';
  const scanDiagnostic = useMemo(() => resolveScanDiagnostic(currentScan), [currentScan]);
  const activeErrorDiagnostic =
    preflightDiagnostic ??
    (currentScan?.status === 'FAILED' ? scanDiagnostic : null);
  const completedWarningDiagnostic =
    currentScan?.status === 'COMPLETED' && scanDiagnostic?.severity === 'warning'
      ? scanDiagnostic
      : null;

  const groupedLinks = useMemo<LinkGroup[]>(() => {
    if (groupMode === 'none' || filteredLinks.length === 0) return [];

    const avgLatency = (items: LinkCheckResult[]) => {
      const measured = items.filter((l) => l.response_time_ms > 0);
      if (measured.length === 0) return 0;
      return Math.round(
        measured.reduce((sum, l) => sum + l.response_time_ms, 0) / measured.length,
      );
    };

    if (groupMode === 'status') {
      const buckets: Array<{
        key: string;
        label: string;
        subtitle: string;
        tone: LinkGroup['tone'];
        items: LinkCheckResult[];
      }> = [
        {
          key: 'status-5xx',
          label: 'Errores de servidor (5xx) y sin respuesta',
          subtitle: 'Fallos críticos de red, timeout o servidor',
          tone: 'danger',
          items: [],
        },
        {
          key: 'status-4xx',
          label: 'Enlaces rotos (4xx)',
          subtitle: 'Recursos no encontrados (404, 410 u otros errores de cliente)',
          tone: 'danger',
          items: [],
        },
        {
          key: 'status-restricted',
          label: 'Acceso restringido (401 / 403 / 429)',
          subtitle: 'Requieren permisos o protección anti-bots — no se cuentan como rotos',
          tone: 'warn',
          items: [],
        },
        {
          key: 'status-3xx',
          label: 'Redirecciones (3xx)',
          subtitle: 'Enlaces redirigidos a otra ubicación',
          tone: 'warn',
          items: [],
        },
        {
          key: 'status-slow',
          label: 'Operativos lentos (≥ 1000 ms)',
          subtitle: 'Responden correctamente pero con latencia elevada',
          tone: 'warn',
          items: [],
        },
        {
          key: 'status-2xx',
          label: 'Operativos (2xx)',
          subtitle: 'Enlaces y recursos en buen estado',
          tone: 'ok',
          items: [],
        },
      ];

      for (const link of filteredLinks) {
        const code = link.status_code;
        if (isLinkAccessRestricted(link)) {
          buckets[2].items.push(link);
        } else if (link.is_broken) {
          if (code !== null && code >= 400 && code < 500) {
            buckets[1].items.push(link);
          } else {
            buckets[0].items.push(link);
          }
        } else if (code !== null && code >= 300 && code < 400) {
          buckets[3].items.push(link);
        } else if (link.response_time_ms >= 1000) {
          buckets[4].items.push(link);
        } else {
          buckets[5].items.push(link);
        }
      }

      const hasAttentionItems =
        buckets[0].items.length > 0 ||
        buckets[1].items.length > 0 ||
        buckets[2].items.length > 0 ||
        buckets[3].items.length > 0 ||
        buckets[4].items.length > 0;

      return buckets
        .filter((b) => b.items.length > 0)
        .map((b) => ({
          key: b.key,
          label: b.label,
          subtitle: b.subtitle,
          tone: b.tone,
          links: b.items,
          brokenCount: b.items.filter((i) => i.is_broken && !isLinkAccessRestricted(i)).length,
          avgLatencyMs: avgLatency(b.items),
          defaultCollapsed:
            (b.key === 'status-2xx' && (hasAttentionItems || b.items.length > 15)) ||
            (b.key === 'status-restricted' && b.items.length > 10),
        }));
    }

    // Group by domain
    const map = new Map<string, LinkCheckResult[]>();
    for (const link of filteredLinks) {
      const host = extractHostname(link.url);
      const list = map.get(host);
      if (list) list.push(link);
      else map.set(host, [link]);
    }

    const totalGroups = map.size;
    return Array.from(map.entries())
      .map(([host, items]) => {
        const broken = items.filter((i) => i.is_broken && !isLinkAccessRestricted(i)).length;
        const restricted = items.filter((i) => isLinkAccessRestricted(i)).length;
        const isInternal = Boolean(targetHost && host === targetHost);
        return {
          key: `domain-${host}`,
          label: host,
          subtitle: isInternal ? 'Dominio interno' : 'Dominio externo',
          tone: broken > 0 ? ('danger' as const) : restricted > 0 ? ('warn' as const) : ('ok' as const),
          links: items,
          brokenCount: broken,
          avgLatencyMs: avgLatency(items),
          defaultCollapsed:
            broken === 0 && restricted === 0 && (totalGroups > 3 || items.length > 15),
        };
      })
      .sort((a, b) => {
        if (b.brokenCount !== a.brokenCount) return b.brokenCount - a.brokenCount;
        if (b.links.length !== a.links.length) return b.links.length - a.links.length;
        return a.label.localeCompare(b.label);
      });
  }, [filteredLinks, groupMode, targetHost]);

  const isGroupCollapsed = (group: LinkGroup): boolean => {
    if (group.key in collapsedGroups) {
      return collapsedGroups[group.key];
    }
    return group.defaultCollapsed;
  };

  const toggleGroup = (group: LinkGroup) => {
    const currentlyCollapsed = isGroupCollapsed(group);
    setCollapsedGroups((prev) => ({ ...prev, [group.key]: !currentlyCollapsed }));
  };

  const allGroupsExpanded =
    groupedLinks.length > 0 && groupedLinks.every((g) => !isGroupCollapsed(g));

  const toggleAllGroups = () => {
    const nextCollapsed = allGroupsExpanded;
    const nextState: Record<string, boolean> = {};
    for (const g of groupedLinks) {
      nextState[g.key] = nextCollapsed;
    }
    setCollapsedGroups(nextState);
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header & Target Input Frame */}
      <section className="space-y-4">
        {!hideSearchForm && (
          <>
            <div className="space-y-1">
              <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight text-balance">
                Auditoría de enlaces rotos y certificados SSL/TLS
              </h1>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl leading-relaxed">
                Inspección asíncrona Producer–Worker con caché Redis de 1 minuto, hasta 100 enlaces sin cuenta o todo el sitio con cuenta, y análisis TLS en puerto 443.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="surface-panel rounded-lg overflow-hidden">
          <div className="p-4 sm:p-5 space-y-2.5">
            <label
              htmlFor="scan-url-input"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              URL objetivo a analizar
            </label>
            <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Globe
                  className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="scan-url-input"
                  type="text"
                  inputMode="url"
                  value={urlInput}
                  onChange={(e) => onUrlInputChange(e.target.value)}
                  placeholder="https://tusitio.com"
                  className="w-full pl-9 pr-9 py-2 text-sm font-mono bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:bg-white dark:focus:bg-[#09090B] focus:outline-none focus:border-amber-500 transition-colors"
                />
                {urlInput && (
                  <button
                    type="button"
                    onClick={() => onUrlInputChange('')}
                    aria-label="Limpiar URL"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                <div
                  role="group"
                  aria-label="Modo de escaneo"
                  className="inline-flex items-center p-0.5 bg-zinc-100 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md shrink-0 flex-1 sm:flex-none"
                >
                  <button
                    type="button"
                    disabled={isSubmitting || isPolling}
                    onClick={() => onScanModeChange('quick')}
                    aria-pressed={scanMode === 'quick'}
                    title="Escaneo rápido de la página actual (2–4 s)"
                    className={`flex-1 sm:flex-none px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap disabled:opacity-50 ${
                      scanMode === 'quick'
                        ? 'bg-white dark:bg-[#222227] text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    Rápido
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting || isPolling}
                    onClick={() => onScanModeChange('deep')}
                    aria-pressed={scanMode === 'deep'}
                    title="Rastreo multipágina (hasta 12 subpáginas internas + sitemap.xml + srcset/data-src)"
                    className={`flex-1 sm:flex-none px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap disabled:opacity-50 ${
                      scanMode === 'deep'
                        ? 'bg-amber-500 text-zinc-950 font-semibold shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    Profundo
                  </button>
                </div>
                <span
                  className="px-3 py-2 text-xs font-medium bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-600 dark:text-zinc-300 whitespace-nowrap shrink-0"
                  title={
                    user
                      ? 'Con sesión iniciada se analizan todos los enlaces detectados'
                      : 'Sin cuenta se analizan hasta 100 enlaces; inicia sesión para analizar todos'
                  }
                >
                  {user ? 'Todos los enlaces' : 'Máx. 100 (sin cuenta)'}
                </span>
                <button
                  type="submit"
                  disabled={isSubmitting || isPolling || !urlInput.trim()}
                  className="flex-1 sm:flex-none px-5 py-2 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {isSubmitting || isPolling ? 'Escaneando...' : 'Escanear'}
                </button>
              </div>
            </div>
          </div>

          <div className="px-4 sm:px-5 py-2.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0D0D10] text-xs text-zinc-500 dark:text-zinc-400">
            {scanMode === 'deep' ? (
              <span>
                <strong className="font-semibold text-amber-800 dark:text-amber-400">
                  Modo profundo:
                </strong>{' '}
                rastrea hasta 12 subpáginas internas,{' '}
                <span className="font-mono">sitemap.xml</span> y recursos{' '}
                <span className="font-mono">srcset/data-src</span> (
                <strong className="text-zinc-700 dark:text-zinc-300">
                  {user ? 'todos los enlaces del sitio' : 'hasta 100 enlaces sin cuenta'}
                </strong>
                ).
              </span>
            ) : (
              <span>
                Ingresa cualquier URL pública <span className="font-mono">http://</span> o{' '}
                <span className="font-mono">https://</span> para analizar enlaces rotos, certificado SSL/TLS y cabeceras de seguridad.
              </span>
            )}
          </div>
        </form>
          </>
        )}

        {activeErrorDiagnostic ? (
          <ScanDiagnosticBanner
            diagnostic={activeErrorDiagnostic}
            targetUrl={currentScan?.status === 'FAILED' ? currentScan.target_url : urlInput.trim() || undefined}
            isBusy={isSubmitting || isPolling}
            onRetry={
              (currentScan?.target_url || urlInput.trim())
                ? () => onSubmitScan(currentScan?.target_url || urlInput.trim())
                : undefined
            }
          />
        ) : (
          errorMsg && (
            <div
              role="alert"
              className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 text-red-900 dark:text-red-200 text-xs sm:text-sm rounded-md px-4 py-3"
            >
              {errorMsg}
            </div>
          )
        )}

        {isPolling && currentScan && (() => {
          const progress = currentScan.progress;
          const pct = progress?.percent ?? (currentScan.status === 'RUNNING' ? 5 : 1);
          const phaseLabel =
            progress?.phase === 'verifying'
              ? `Verificando enlaces (${progress.processed_links}/${progress.total_links})`
              : progress?.phase === 'discovering'
                ? `Descubriendo enlaces y sitemap.xml (${progress.total_links} detectados)`
                : progress?.phase === 'fetching'
                  ? 'Descargando HTML inicial y certificado TLS...'
                  : currentScan.metrics.scan_mode === 'deep'
                    ? 'Iniciando rastreo profundo multipágina...'
                    : 'Iniciando análisis...';
          const chartData = (progress?.timeline ?? [])
            .filter((pt) => (pt.latency_ms ?? 0) > 0 || pt.status === 'broken')
            .map((pt) => ({
              label: pt.label || `#${pt.processed}`,
              latencyMs: pt.latency_ms ?? 0,
              status: pt.status ?? 'ok',
            }));
          const avgLiveMs = progress?.avg_latency_ms ?? 0;
          const recentLinks = progress?.recent_links ?? [];

          return (
            <div className="space-y-4" aria-busy="true">
              <div
                role="status"
                className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-950 dark:text-amber-200 text-xs sm:text-sm rounded-md px-4 py-3 space-y-2.5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span>
                    Estado <strong className="font-mono">{currentScan.status}</strong> — {phaseLabel}
                  </span>
                  <span className="font-mono text-xs text-amber-700 dark:text-amber-400 tabular-nums">
                    Trabajo #{currentScan.job_id.slice(0, 8)} • {pct}%
                  </span>
                </div>
                <div className="h-2 w-full bg-amber-200/70 dark:bg-amber-950 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${Math.max(2, pct)}%` }}
                  />
                </div>
              </div>

              <div className="surface-panel rounded-lg p-4 sm:p-5 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-2.5 rounded-md bg-zinc-50 dark:bg-[#0D0D10] border border-zinc-200 dark:border-zinc-800">
                    <div className="text-zinc-500 dark:text-zinc-400">Verificados</div>
                    <div className="font-mono text-base font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">
                      {progress?.processed_links ?? 0} / {progress?.total_links ?? '—'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-md bg-emerald-500/5 border border-emerald-500/20">
                    <div className="text-emerald-700 dark:text-emerald-400">Válidos</div>
                    <div className="font-mono text-base font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      {progress?.valid_links ?? 0}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-md bg-red-500/5 border border-red-500/20">
                    <div className="text-red-700 dark:text-red-400">Rotos</div>
                    <div className="font-mono text-base font-semibold text-red-700 dark:text-red-300 tabular-nums">
                      {progress?.broken_links ?? 0}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-md bg-zinc-50 dark:bg-[#0D0D10] border border-zinc-200 dark:border-zinc-800">
                    <div className="text-zinc-500 dark:text-zinc-400">Tiempo transcurrido</div>
                    <div className="font-mono text-base font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">
                      {((progress?.elapsed_ms ?? 0) / 1000).toFixed(1)}s
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-7">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Latencia HTTP en vivo por enlace (ms)
                      </span>
                      {avgLiveMs > 0 && (
                        <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
                          Prom. actual: {avgLiveMs} ms
                        </span>
                      )}
                    </div>
                    <div className="h-48 w-full">
                      {chartData.length > 0 ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={chartData} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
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
                              formatter={(value: unknown) => [`${value} ms`, 'Latencia HTTP']}
                            />
                            {avgLiveMs > 0 && (
                              <ReferenceLine
                                y={avgLiveMs}
                                stroke="#F59E0B"
                                strokeDasharray="4 4"
                              />
                            )}
                            <Bar
                              dataKey="latencyMs"
                              radius={[3, 3, 0, 0]}
                              isAnimationActive={false}
                            >
                              {chartData.map((entry, idx) => (
                                <Cell
                                  key={`${entry.label}-${idx}`}
                                  fill={
                                    entry.status === 'broken'
                                      ? '#EF4444'
                                      : entry.status === 'slow' || entry.status === 'restricted'
                                        ? '#F59E0B'
                                        : '#10B981'
                                  }
                                />
                              ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="h-full flex items-center justify-center text-xs text-zinc-500 dark:text-zinc-400 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-md">
                          Esperando primeros resultados de enlaces...
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="lg:col-span-5">
                    <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                      Últimos enlaces verificados
                    </div>
                    <div className="h-48 overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800 bg-zinc-50/50 dark:bg-[#0D0D10]">
                      {recentLinks.length > 0 ? (
                        recentLinks.map((item, idx) => (
                          <div
                            key={`${item.url}-${idx}`}
                            className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="font-mono text-zinc-700 dark:text-zinc-300 truncate min-w-0">
                              {item.url}
                            </span>
                            <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  item.is_broken
                                    ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                                    : item.access_restricted
                                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {item.status_code ?? 'ERR'}
                              </span>
                              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 w-14 text-right">
                                {item.response_time_ms} ms
                              </span>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="h-full flex items-center justify-center text-xs text-zinc-500 dark:text-zinc-400 px-3 text-center">
                          Los enlaces aparecerán aquí conforme se verifiquen...
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </section>

      {/* Empty State */}
      {!currentScan && !isPolling && (
        <section className="surface-panel rounded-lg overflow-hidden">
          <div className="p-6 border-b border-zinc-200 dark:border-zinc-800 space-y-1">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Listo para auditar tu primer sitio web
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-2xl">
              Escribe la dirección de tu sitio en la barra superior y pulsa <strong>Escanear</strong> para verificar enlaces rotos, vigencia del certificado SSL/TLS y cabeceras HTTP de seguridad.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-zinc-200 dark:divide-zinc-800 bg-zinc-50/60 dark:bg-[#0D0D10]">
            <div className="p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100 font-semibold text-xs">
                <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span>Rastreo paralelo asíncrono</span>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Audita enlaces <span className="font-mono">&lt;a&gt;</span>, imágenes{' '}
                <span className="font-mono">&lt;img&gt;</span>, recursos JS/CSS y respaldo automático por{' '}
                <span className="font-mono">sitemap.xml</span> para sitios SPA.
              </p>
            </div>

            <div className="p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100 font-semibold text-xs">
                <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span>Inspección TLS en puerto 443</span>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Verifica el emisor del certificado, vigencia restante en días y evalúa alertas preventivas si faltan menos de 15 días.
              </p>
            </div>

            <div className="p-5 space-y-1.5">
              <div className="flex items-center gap-2 text-zinc-900 dark:text-zinc-100 font-semibold text-xs">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span>Cabeceras y caché Redis 5m</span>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Audita HSTS, X-Frame-Options y X-Content-Type-Options, persistiendo resultados y acelerando repeticiones desde caché.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Completed Scan Results */}
      {currentScan && currentScan.status === 'COMPLETED' && (
        <section className="space-y-5" aria-label="Resultados del escaneo">
          {sectionMode !== 'links' && (
            <>
          {/* Result Header Strip */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-zinc-200 dark:border-zinc-800">
            <div className="min-w-0">
              {!hideSearchForm && (
                <h2 className="text-base sm:text-lg font-bold text-zinc-900 dark:text-zinc-100 font-mono truncate">
                  {currentScan.target_url}
                </h2>
              )}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
                <span
                  title={`Origen técnico: ${currentScan.worker_id || 'scanner-worker'} · Job ${currentScan.job_id}`}
                  className={
                    currentScan.cache_hit
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-amber-700 dark:text-amber-400 font-semibold'
                  }
                >
                  {getHumanOriginLabel(currentScan)}
                </span>
                <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">
                  ·
                </span>
                <span>
                  {new Date(currentScan.created_at).toLocaleString('es-PE', {
                    timeZone: 'America/Lima',
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })}
                </span>
                {!hideSearchForm && (
                  <>
                    <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">
                      ·
                    </span>
                    <span title="Duración real de toda la auditoría en paralelo (descarga, SSL y verificación)">
                      Duración total:{' '}
                      {currentScan.metrics.scan_duration_ms
                        ? `${(currentScan.metrics.scan_duration_ms / 1000).toFixed(2)}s`
                        : '0 ms'}
                    </span>
                    {links.length > 0 && (() => {
                      const measured = links.filter((l) => l.response_time_ms > 0);
                      if (measured.length === 0) return null;
                      const avgMs = Math.round(
                        measured.reduce((s, l) => s + l.response_time_ms, 0) / measured.length,
                      );
                      return (
                        <>
                          <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">
                            ·
                          </span>
                          <span title="Promedio de tiempo de respuesta HTTP individual por cada enlace verificado">
                            Velocidad enlace: {avgMs} ms ({getSpeedRating(avgMs).label})
                          </span>
                        </>
                      );
                    })()}
                  </>
                )}
                {currentScan.metrics.scan_mode === 'deep' && (
                  <>
                    <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">
                      /
                    </span>
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      Modo profundo
                      {typeof currentScan.metrics.pages_crawled === 'number' &&
                      currentScan.metrics.pages_crawled > 0
                        ? ` · ${currentScan.metrics.pages_crawled} ${
                            currentScan.metrics.pages_crawled === 1 ? 'página' : 'páginas'
                          }`
                        : ''}
                    </span>
                  </>
                )}
                {currentScan.metrics.discovery_sources &&
                  currentScan.metrics.discovery_sources.length > 1 && (
                    <>
                      <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">
                        /
                      </span>
                      <span>
                        Fuentes: {currentScan.metrics.discovery_sources.join(' · ')}
                      </span>
                    </>
                  )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onMonitorUrl(currentScan.target_url)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded-md transition-colors whitespace-nowrap"
              >
                <Radar className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Monitorear sitio</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSendTelegram()}
                disabled={sendingTelegram}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{sendingTelegram ? 'Enviando...' : 'Enviar a Telegram'}</span>
              </button>
              <button
                type="button"
                onClick={() => void onDownloadCsv(currentScan.job_id)}
                title="Descargar reporte completo para Excel o CSV"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Descargar CSV</span>
              </button>
            </div>
          </div>

          {telegramNotice && (
            <div
              role={telegramNotice.ok ? 'status' : 'alert'}
              className={`text-xs rounded-md px-4 py-2.5 border ${
                telegramNotice.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/70 text-red-900 dark:text-red-200'
              }`}
            >
              {telegramNotice.text}
            </div>
          )}

          {/* Unified 4-Column Architectural Metric Grid (No Floating Cards) */}
          <div className="surface-panel rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-px bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
            {/* Cell 1: Health Score */}
            <div className="p-4 sm:p-5 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2.5">
              <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Salud general del sitio
              </div>
              <div className="flex items-center justify-between gap-3">
                <div
                  className={`text-3xl font-bold font-mono tabular-nums ${
                    currentScan.metrics.health_score >= 80
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : currentScan.metrics.health_score >= 50
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {currentScan.metrics.health_score}
                  <span className="text-sm font-medium text-zinc-400 dark:text-zinc-500">/100</span>
                </div>
                <HealthScoreRing score={currentScan.metrics.health_score} isDark={isDark} />
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 whitespace-nowrap truncate">
                Enlaces 60% · Candado HTTPS 25% · Seguridad 15%
              </div>
            </div>

            {/* Cell 2: Broken Links Ratio */}
            {(() => {
              const displayBrokenRatio =
                links.length > 0
                  ? Number(((brokenCount / links.length) * 100).toFixed(1))
                  : currentScan.metrics.broken_ratio_pct;
              const restrictedPct =
                links.length > 0 ? (restrictedCount / links.length) * 100 : 0;
              const validPct = Math.max(0, 100 - displayBrokenRatio - restrictedPct);
              return (
                <div className="p-4 sm:p-5 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2.5">
                  <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    Enlaces con error
                  </div>
                  <div>
                    <div
                      className={`text-3xl font-bold font-mono tabular-nums ${
                        displayBrokenRatio === 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : displayBrokenRatio <= 20
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {displayBrokenRatio.toFixed(1)}%
                    </div>
                    <div className="mt-3 h-1.5 w-full rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${validPct}%` }}
                      />
                      {restrictedPct > 0 && (
                        <div
                          className="h-full bg-amber-500 transition-all duration-300"
                          style={{ width: `${restrictedPct}%` }}
                        />
                      )}
                      <div
                        className="h-full bg-red-500 transition-all duration-300"
                        style={{ width: `${Math.min(100, displayBrokenRatio)}%` }}
                      />
                    </div>
                  </div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                    {restrictedCount > 0
                      ? `${brokenCount} rotos · ${restrictedCount} restringidos de ${links.length}`
                      : `${brokenCount} rotos de ${currentScan.metrics.total_links} analizados`}
                  </div>
                </div>
              );
            })()}

            {/* Cell 3: SSL/TLS */}
            <div className="p-4 sm:p-5 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2.5">
              <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Candado HTTPS (SSL)
              </div>
              {!currentScan.ssl || !currentScan.ssl.is_https ? (
                <>
                  <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    Solo HTTP
                  </div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400 leading-snug">
                    Conexión sin cifrado HTTPS
                  </div>
                </>
              ) : currentScan.ssl.is_valid && currentScan.ssl.days_remaining !== null ? (
                <>
                  <div
                    className={`text-2xl font-bold font-mono tabular-nums ${
                      currentScan.ssl.days_remaining < 15
                        ? 'text-red-600 dark:text-red-400'
                        : currentScan.ssl.days_remaining < 30
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {currentScan.ssl.days_remaining} días
                  </div>
                  <div
                    className="text-xs text-zinc-500 dark:text-zinc-400 truncate"
                    title={`Emisor: ${currentScan.ssl.issuer ?? 'Desconocido'}`}
                  >
                    {currentScan.ssl.days_remaining < 15
                      ? 'Vence pronto · renovar certificado'
                      : `Activo · ${currentScan.ssl.issuer ?? 'Certificado válido'}`}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
                    Inválido
                  </div>
                  <div
                    className="text-xs text-zinc-500 dark:text-zinc-400 truncate"
                    title={currentScan.ssl.error_message ?? ''}
                  >
                    {currentScan.ssl.error_message ?? 'Error TLS'}
                  </div>
                </>
              )}
            </div>

            {/* Cell 4: HTTP Security Headers */}
            <div className="p-4 sm:p-5 bg-white dark:bg-[#111114] flex flex-col justify-between gap-2.5">
              <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Protecciones extra (HTTP)
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                {SECURITY_HEADERS.filter((h) => Boolean(currentScan.security_headers[h])).length}
                <span className="text-sm font-medium text-zinc-400 dark:text-zinc-500">/3</span>
              </div>
              <ul className="space-y-1 text-[11px]">
                {SECURITY_HEADERS.map((header) => {
                  const present = Boolean(currentScan.security_headers[header]);
                  const info = SECURITY_HEADER_META[header];
                  return (
                    <li
                      key={header}
                      title={`${header}: ${currentScan.security_headers[header] ?? 'No configurada'} — ${info.hint}`}
                      className={`flex items-center gap-1.5 truncate ${
                        present
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {present ? (
                        <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <Minus className="w-3 h-3 shrink-0 opacity-60" aria-hidden="true" />
                      )}
                      <span className="font-mono font-medium shrink-0">{info.short}</span>
                      <span className="text-[10px] opacity-80 truncate">· {info.plainTitle}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          {/* Compact Timing & Latency Strip (only in main Scanner view; AuditsListView has its own chart panel) */}
          {!hideSearchForm && (() => {
            const measured = links.map((l) => l.response_time_ms).filter((ms) => ms > 0);
            const avgMs =
              measured.length > 0
                ? Math.round(measured.reduce((a, b) => a + b, 0) / measured.length)
                : 0;
            const minMs = measured.length > 0 ? Math.min(...measured) : 0;
            const maxMs = measured.length > 0 ? Math.max(...measured) : 0;
            return (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="surface-panel rounded-lg p-3.5">
                  <div className="text-zinc-500 dark:text-zinc-400">Duración real del escaneo</div>
                  <div className="text-lg font-mono font-semibold text-zinc-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                    {currentScan.metrics.scan_duration_ms
                      ? `${(currentScan.metrics.scan_duration_ms / 1000).toFixed(2)}s`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-zinc-500">Carga + SSL + análisis paralelo</div>
                </div>
                <div className="surface-panel rounded-lg p-3.5">
                  <div className="text-zinc-500 dark:text-zinc-400">Velocidad prom. / enlace</div>
                  <div className="text-lg font-mono font-semibold text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                    {avgMs > 0 ? `${avgMs} ms` : '—'}
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    {avgMs > 0 ? getSpeedRating(avgMs).label : 'Sin medición'}
                  </div>
                </div>
                <div className="surface-panel rounded-lg p-3.5">
                  <div className="text-zinc-500 dark:text-zinc-400">Enlace más rápido</div>
                  <div className="text-lg font-mono font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                    {minMs > 0 ? `${minMs} ms` : '—'}
                  </div>
                  <div className="text-[11px] text-zinc-500">Mínimo medido</div>
                </div>
                <div className="surface-panel rounded-lg p-3.5">
                  <div className="text-zinc-500 dark:text-zinc-400">Enlace más lento</div>
                  <div className="text-lg font-mono font-semibold text-zinc-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                    {maxMs > 0 ? `${maxMs} ms` : '—'}
                  </div>
                  <div className="text-[11px] text-zinc-500">Máximo medido</div>
                </div>
              </div>
            );
          })()}

          {completedWarningDiagnostic && (
            <ScanDiagnosticBanner
              diagnostic={completedWarningDiagnostic}
              targetUrl={currentScan.target_url}
            />
          )}
            </>
          )}

          {/* Interactive Inspected Links Table (Sortable + Multi-Filter + Intersection Observer Infinite Load) */}
          {sectionMode !== 'summary' && (
          <div ref={tableSectionRef} className="surface-panel rounded-lg overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col gap-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Enlaces inspeccionados
                      <span className="ml-2 font-mono text-xs font-normal text-zinc-500 dark:text-zinc-400 tabular-nums">
                        {hasActiveFilters
                          ? `Mostrando ${filteredLinks.length} de ${links.length}`
                          : currentScan.metrics.links_truncated &&
                              typeof currentScan.metrics.detected_links === 'number'
                            ? `(${links.length} de ${currentScan.metrics.detected_links} detectados)`
                            : `(${links.length})`}
                      </span>
                    </h3>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                      #{currentScan.job_id.slice(0, 8)} •{' '}
                      {new Date(currentScan.created_at).toLocaleString('es-PE', {
                        timeZone: 'America/Lima',
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                      })}{' '}
                      •{' '}
                      {history.length === 0 || history[0]?.job_id === currentScan.job_id
                        ? 'Más reciente'
                        : 'Ejecución anterior'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Haz clic en los encabezados para ordenar o selecciona cualquier fila para ver el diagnóstico completo.
                    {currentScan.metrics.links_truncated &&
                      (currentScan.metrics.max_links_applied ?? 100) <= 100 &&
                      !user &&
                      ' (Límite de 100 sin cuenta; inicia sesión para analizar todo el sitio).'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full md:w-auto shrink-0">
                  <div
                    className="inline-flex items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md"
                    role="group"
                    aria-label="Modo de visualización de enlaces"
                  >
                    <button
                      type="button"
                      onClick={() => setLinksViewMode('table')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                        linksViewMode === 'table'
                          ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Tabla</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLinksViewMode('map')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                        linksViewMode === 'map'
                          ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      <Network className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Mapa del sitio</span>
                    </button>
                  </div>

                  {linksViewMode === 'table' && hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetTableFilters}
                      className="px-2.5 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap"
                    >
                      Limpiar filtros
                    </button>
                  )}

                  {linksViewMode === 'table' && (
                  <div className="relative flex-1 sm:flex-none w-full sm:w-56">
                    <Search
                      className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar URL, estado o error..."
                      aria-label="Filtrar enlaces por URL o código HTTP"
                      className="pl-8 pr-3 py-1.5 text-xs bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:border-amber-500 w-full transition-colors"
                    />
                  </div>
                  )}
                </div>
              </div>

              {linksViewMode === 'table' && (
              <>
              {/* Row 1: Status filter (left) + Grouping selector (right) */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  className="flex flex-wrap items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md max-w-full"
                  role="group"
                  aria-label="Filtrar enlaces por estado"
                >
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      filter === 'all'
                        ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    Todos ({links.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilter('valid')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      filter === 'valid'
                        ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    Operativos ({validCount})
                  </button>
                  {restrictedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilter('restricted')}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        filter === 'restricted'
                          ? 'bg-white dark:bg-[#27272A] text-amber-700 dark:text-amber-400 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      Restringidos ({restrictedCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFilter('broken')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      filter === 'broken'
                        ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    Rotos / Error ({brokenCount})
                  </button>
                </div>

                <div
                  className="flex flex-wrap items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md max-w-full"
                  role="group"
                  aria-label="Agrupar enlaces inspeccionados"
                >
                  <span className="pl-2 pr-1 text-zinc-400 dark:text-zinc-500 hidden sm:inline-flex items-center">
                    <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                  {(
                    [
                      ['status', 'Por estado'],
                      ['domain', 'Por dominio'],
                      ['none', 'Sin agrupar'],
                    ] as Array<[GroupMode, string]>
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setGroupMode(mode)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        groupMode === mode
                          ? 'bg-white dark:bg-[#27272A] text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Row 2: Resource type filter (left) + Fixed-width Expand/Collapse control (right) */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  className="flex flex-wrap items-center gap-0.5 p-0.5 bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md max-w-full"
                  role="group"
                  aria-label="Filtrar por tipo de recurso"
                >
                  {(
                    [
                      ['all', 'Todos'],
                      ['a', 'Enlaces'],
                      ['img', 'Imágenes'],
                      ['assets', 'JS / CSS'],
                      ...(hasSitemapLinks ? ([['sitemap', 'Sitemap']] as Array<[TagFilter, string]>) : []),
                    ] as Array<[TagFilter, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTagFilter(val)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        tagFilter === val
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
                  onClick={toggleAllGroups}
                  disabled={groupMode === 'none' || groupedLinks.length <= 1}
                  className="min-w-[106px] px-2.5 py-1 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-100 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none rounded-md transition-colors whitespace-nowrap text-center"
                >
                  {allGroupsExpanded ? 'Colapsar todo' : 'Expandir todo'}
                </button>
              </div>
              </>
              )}
            </div>

            {linksViewMode === 'map' ? (
              <SiteMapView
                scan={currentScan}
                links={links}
                selectedLink={selectedLink}
                onSelectLink={setSelectedLink}
              />
            ) : (
            <>
            {/* Mobile Cards List (< md) */}
            <div className="md:hidden divide-y divide-zinc-200 dark:divide-zinc-800">
              {filteredLinks.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2.5">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    No hay enlaces que coincidan con los criterios seleccionados.
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetTableFilters}
                      className="inline-flex items-center px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded-md transition-colors"
                    >
                      Restablecer filtros
                    </button>
                  )}
                </div>
              ) : (() => {
                const renderMobileCard = (link: LinkCheckResult) => {
                  const rowKey = `m-${link.tag_type}-${link.url}`;
                  const restricted = isLinkAccessRestricted(link);
                  const trulyBroken = link.is_broken && !restricted;
                  const hasMeasuredLatency =
                    link.response_time_ms > 0 || link.status_code !== null;
                  const { host, path } = formatUrlParts(link.url);
                  const isInternal = Boolean(targetHost && host.toLowerCase() === targetHost);
                  const tagMeta = getFriendlyTagLabel(link.tag_type);
                  const diagnosis = humanizeLinkDiagnosis(link, restricted, trulyBroken);
                  const isRowSelected =
                    selectedLink?.url === link.url &&
                    selectedLink?.tag_type === link.tag_type;

                  return (
                    <button
                      key={rowKey}
                      type="button"
                      onClick={() => setSelectedLink(link)}
                      className={`w-full text-left px-4 py-3 space-y-1.5 transition-colors ${
                        isRowSelected
                          ? 'bg-amber-500/10 dark:bg-amber-500/12'
                          : 'bg-white dark:bg-[#0D0D10] active:bg-zinc-50 dark:active:bg-[#18181B]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                              {host}
                            </span>
                            <span className="text-[10px] font-medium text-zinc-400 dark:text-zinc-500 shrink-0">
                              {isInternal ? 'Interno' : 'Externo'}
                            </span>
                          </div>
                          {path && (
                            <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                              {path}
                            </div>
                          )}
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-mono font-semibold tabular-nums shrink-0 ${
                            restricted
                              ? 'text-amber-600 dark:text-amber-400'
                              : trulyBroken
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {link.status_code !== null
                            ? restricted
                              ? `${link.status_code} Restr.`
                              : trulyBroken
                                ? `${link.status_code}`
                                : `${link.status_code} OK`
                            : 'Sin resp.'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                        <span className="truncate">{diagnosis.summary}</span>
                        <span className="font-mono tabular-nums shrink-0">
                          {tagMeta.label} · {hasMeasuredLatency ? `${link.response_time_ms} ms` : '—'}
                        </span>
                      </div>
                    </button>
                  );
                };

                if (groupMode === 'none') {
                  return filteredLinks.slice(0, visibleFlatCount).map((link) => renderMobileCard(link));
                }

                return groupedLinks.slice(0, visibleGroupsCount).map((group) => {
                  const collapsed = isGroupCollapsed(group);
                  const groupLimit = groupVisibleCounts[group.key] ?? batchSize;
                  const visibleGroupLinks = collapsed ? [] : group.links.slice(0, groupLimit);
                  const remaining = Math.max(0, group.links.length - visibleGroupLinks.length);

                  return (
                    <div key={`m-${group.key}`}>
                      <button
                        type="button"
                        onClick={() => toggleGroup(group)}
                        aria-expanded={!collapsed}
                        className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left bg-zinc-50 dark:bg-[#141418] text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {collapsed ? (
                            <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" aria-hidden="true" />
                          )}
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {group.label}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0 tabular-nums">
                          {group.links.length} · {collapsed ? 'Mostrar' : 'Ocultar'}
                        </span>
                      </button>
                      {!collapsed && (
                        <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                          {visibleGroupLinks.map((link) => renderMobileCard(link))}
                          {remaining > 0 && (
                            <div className="px-4 py-2.5 bg-zinc-50/70 dark:bg-[#101013] flex items-center justify-between gap-2 text-xs">
                              <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                                {visibleGroupLinks.length}/{group.links.length}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleLoadMoreInGroup(group.key)}
                                className="px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/12 rounded"
                              >
                                Cargar {Math.min(batchSize, remaining)} más
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>

            {/* Desktop & Tablet Table (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#0D0D10] text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    <th className="py-2.5 px-5">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('url')}
                        className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                      >
                        <span>URL del recurso</span>
                        {sortField === 'url' ? (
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
                    <th className="py-2.5 px-4">Tipo</th>
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('status')}
                        className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                      >
                        <span>Estado HTTP</span>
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
                    <th className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort('latency')}
                        title="Tiempo de respuesta HTTP individual por enlace (incluye TLS y redirecciones), distinto al tiempo total de la auditoría"
                        className="inline-flex items-center justify-end gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                      >
                        <span>Latencia HTTP</span>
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
                    <th className="py-2.5 pl-6 pr-4">Diagnóstico</th>
                    <th className="py-2.5 pr-4 w-24 text-right" aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70 text-xs">
                  {filteredLinks.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 px-5 text-center space-y-2.5">
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          No hay enlaces que coincidan con los criterios seleccionados.
                        </p>
                        {hasActiveFilters && (
                          <button
                            type="button"
                            onClick={resetTableFilters}
                            className="inline-flex items-center px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded-md transition-colors"
                          >
                            Restablecer filtros
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : (() => {
                    const renderLinkRow = (link: LinkCheckResult, isNested = false) => {
                      const rowKey = `${link.tag_type}-${link.url}`;
                      const restricted = isLinkAccessRestricted(link);
                      const trulyBroken = link.is_broken && !restricted;
                      const hasMeasuredLatency =
                        link.response_time_ms > 0 || link.status_code !== null;
                      const barPct = hasMeasuredLatency
                        ? Math.max(8, Math.round((link.response_time_ms / maxLatencyMs) * 100))
                        : 0;
                      const latencyBarColor =
                        trulyBroken || link.response_time_ms >= 1000
                          ? 'bg-red-500'
                          : restricted || link.response_time_ms >= 400
                            ? 'bg-amber-500'
                            : 'bg-emerald-500';
                      const { host, path } = formatUrlParts(link.url);
                      const isInternal = Boolean(targetHost && host.toLowerCase() === targetHost);
                      const tagMeta = getFriendlyTagLabel(link.tag_type);
                      const diagnosis = humanizeLinkDiagnosis(link, restricted, trulyBroken);
                      const isCopied = copiedRowKey === rowKey;
                      const isRowSelected =
                        selectedLink?.url === link.url &&
                        selectedLink?.tag_type === link.tag_type;

                      return (
                        <tr
                          key={rowKey}
                          tabIndex={0}
                          onClick={() => setSelectedLink(link)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedLink(link);
                            }
                          }}
                          className={`group cursor-pointer transition-colors ${
                            isRowSelected
                              ? 'bg-amber-500/10 dark:bg-amber-500/12'
                              : 'bg-white dark:bg-[#0D0D10] hover:bg-zinc-50 dark:hover:bg-[#18181B]/70'
                          }`}
                        >
                          <td
                            className={`py-3 pr-4 max-w-[280px] xl:max-w-[380px] ${
                              isNested ? 'pl-11' : 'pl-5'
                            }`}
                            title={link.url}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-mono font-medium text-zinc-900 dark:text-zinc-100 truncate">
                                {host}
                              </span>
                              <span className="text-[10px] font-medium text-zinc-400 dark:text-zinc-500 shrink-0">
                                {isInternal ? 'Interno' : 'Externo'}
                              </span>
                            </div>
                            {path && (
                              <span className="block font-mono text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                                {path}
                              </span>
                            )}
                          </td>
                          <td
                            className="py-3 px-4 text-zinc-600 dark:text-zinc-400 whitespace-nowrap"
                            title={tagMeta.techHint}
                          >
                            {tagMeta.label}
                          </td>
                          <td className="py-3 px-4 font-mono font-semibold tabular-nums whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 ${
                                restricted
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : trulyBroken
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {restricted ? (
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              ) : trulyBroken ? (
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              )}
                              <span>
                                {link.status_code !== null
                                  ? restricted
                                    ? `${link.status_code} ${link.status_code === 429 ? 'Límite' : 'Restringido'}`
                                    : trulyBroken
                                      ? `${link.status_code}`
                                      : `${link.status_code} OK`
                                  : 'Sin respuesta'}
                              </span>
                            </span>
                          </td>
                          <td
                            className="py-3 px-4 font-mono text-zinc-700 dark:text-zinc-300 text-right tabular-nums whitespace-nowrap"
                            title={
                              hasMeasuredLatency
                                ? `Tiempo de respuesta: ${link.response_time_ms} ms`
                                : 'No se recibió respuesta del servidor'
                            }
                          >
                            {hasMeasuredLatency ? (
                              <div className="inline-flex items-center justify-end gap-2">
                                <div
                                  className="hidden lg:block w-12 h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden"
                                  aria-hidden="true"
                                >
                                  <div
                                    className={`h-full rounded-full ${latencyBarColor}`}
                                    style={{ width: `${barPct}%` }}
                                  />
                                </div>
                                <span>{link.response_time_ms} ms</span>
                              </div>
                            ) : (
                              <span className="text-zinc-400 dark:text-zinc-600">—</span>
                            )}
                          </td>
                          <td
                            className="py-3 pl-6 pr-4 text-zinc-600 dark:text-zinc-400 max-w-[300px]"
                            title={diagnosis.detailTitle}
                          >
                            <span className="block truncate">{diagnosis.summary}</span>
                          </td>
                          <td className="py-3 pr-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleCopyRowUrl(rowKey, link.url);
                                }}
                                title={isCopied ? 'URL copiada' : 'Copiar URL completa'}
                                aria-label="Copiar URL completa"
                                className="p-1 rounded text-zinc-400 hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all"
                              >
                                {isCopied ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <a
                                href={link.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                title="Abrir enlace en nueva pestaña"
                                aria-label="Abrir enlace en nueva pestaña"
                                className="p-1 rounded text-zinc-400 hover:text-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                              <span
                                className="p-1 text-zinc-400 group-hover:text-amber-600 dark:text-zinc-600 dark:group-hover:text-amber-400 transition-colors"
                                title="Ver diagnóstico completo"
                              >
                                <ChevronRight className="w-3.5 h-3.5 inline-block" aria-hidden="true" />
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    };

                    if (groupMode === 'none') {
                      return filteredLinks
                        .slice(0, visibleFlatCount)
                        .map((link) => renderLinkRow(link, false));
                    }

                    return groupedLinks.slice(0, visibleGroupsCount).map((group) => {
                      const collapsed = isGroupCollapsed(group);
                      const groupLimit = groupVisibleCounts[group.key] ?? batchSize;
                      const visibleGroupLinks = collapsed
                        ? []
                        : group.links.slice(0, groupLimit);
                      const groupSharePct =
                        filteredLinks.length > 0
                          ? Math.round((group.links.length / filteredLinks.length) * 100)
                          : 0;

                      const headerRowClasses = !collapsed
                        ? group.tone === 'danger'
                          ? 'bg-red-50/90 dark:bg-red-950/35 border-y border-red-200/90 dark:border-red-900/60'
                          : group.tone === 'warn'
                            ? 'bg-amber-50/90 dark:bg-amber-950/30 border-y border-amber-200/90 dark:border-amber-900/60'
                            : group.tone === 'ok'
                              ? 'bg-emerald-50/85 dark:bg-emerald-950/30 border-y border-emerald-200/90 dark:border-emerald-900/60'
                              : 'bg-zinc-100 dark:bg-[#18181B] border-y border-zinc-200 dark:border-zinc-700'
                        : 'bg-zinc-100/75 dark:bg-[#141418] border-y border-zinc-200/90 dark:border-zinc-800';

                      const headerTitleColor = !collapsed
                        ? group.tone === 'danger'
                          ? 'text-red-950 dark:text-red-100'
                          : group.tone === 'warn'
                            ? 'text-amber-950 dark:text-amber-100'
                            : group.tone === 'ok'
                              ? 'text-emerald-950 dark:text-emerald-100'
                              : 'text-zinc-900 dark:text-zinc-100'
                        : 'text-zinc-800 dark:text-zinc-200';

                      const headerCountColor = !collapsed
                        ? group.tone === 'danger'
                          ? 'text-red-800 dark:text-red-200'
                          : group.tone === 'warn'
                            ? 'text-amber-800 dark:text-amber-200'
                            : group.tone === 'ok'
                              ? 'text-emerald-800 dark:text-emerald-200'
                              : 'text-zinc-800 dark:text-zinc-200'
                        : 'text-zinc-700 dark:text-zinc-300';

                      return (
                        <Fragment key={group.key}>
                          <tr className={headerRowClasses}>
                            <td colSpan={6} className="p-0">
                              <button
                                type="button"
                                onClick={() => toggleGroup(group)}
                                aria-expanded={!collapsed}
                                className="w-full px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:brightness-[0.98] dark:hover:brightness-110 transition-all"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  {collapsed ? (
                                    <ChevronRight
                                      className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <ChevronDown
                                      className={`w-4 h-4 shrink-0 ${
                                        group.tone === 'danger'
                                          ? 'text-red-700 dark:text-red-300'
                                          : group.tone === 'warn'
                                            ? 'text-amber-700 dark:text-amber-300'
                                            : 'text-emerald-700 dark:text-emerald-300'
                                      }`}
                                      aria-hidden="true"
                                    />
                                  )}

                                  {group.tone === 'danger' ? (
                                    <AlertCircle
                                      className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0"
                                      aria-hidden="true"
                                    />
                                  ) : group.tone === 'warn' ? (
                                    <AlertTriangle
                                      className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <CheckCircle2
                                      className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}

                                  <span
                                    className={`font-bold text-[13px] truncate ${
                                      groupMode === 'domain' ? 'font-mono' : ''
                                    } ${headerTitleColor}`}
                                  >
                                    {group.label}
                                  </span>

                                  {group.subtitle && (
                                    <span className="hidden lg:inline text-[11px] text-zinc-600 dark:text-zinc-400 truncate">
                                      · {group.subtitle}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums shrink-0">
                                  <span className={`font-bold ${headerCountColor}`}>
                                    {group.links.length}{' '}
                                    {group.links.length === 1 ? 'enlace' : 'enlaces'}
                                    <span className="text-zinc-500 dark:text-zinc-400 font-normal ml-1">
                                      ({groupSharePct}%)
                                    </span>
                                  </span>
                                  {groupMode === 'domain' && (
                                    <span
                                      className={
                                        group.brokenCount > 0
                                          ? 'text-red-600 dark:text-red-400 font-semibold'
                                          : 'text-emerald-700 dark:text-emerald-400'
                                      }
                                    >
                                      {group.brokenCount > 0
                                        ? `${group.brokenCount} ${group.brokenCount === 1 ? 'roto' : 'rotos'}`
                                        : 'Todo OK'}
                                    </span>
                                  )}
                                  {group.avgLatencyMs > 0 && (
                                    <span className="text-zinc-600 dark:text-zinc-400 hidden sm:inline">
                                      prom. {group.avgLatencyMs} ms
                                    </span>
                                  )}
                                  <span className="text-zinc-700 dark:text-zinc-300 font-sans font-semibold">
                                    {collapsed ? 'Mostrar' : 'Ocultar'}
                                  </span>
                                </div>
                              </button>
                            </td>
                          </tr>
                          {!collapsed &&
                            visibleGroupLinks.map((link) => renderLinkRow(link, true))}
                          {!collapsed && group.links.length > groupLimit && (
                            <GroupInfiniteRow
                              colSpan={6}
                              visibleCount={groupLimit}
                              totalCount={group.links.length}
                              batchSize={batchSize}
                              onLoadMore={() => handleLoadMoreInGroup(group.key)}
                              onShowAll={() =>
                                handleShowAllInGroup(group.key, group.links.length)
                              }
                            />
                          )}
                        </Fragment>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>

            {groupMode === 'none' && filteredLinks.length > 0 && (
              <TableInfiniteFooter
                visibleCount={visibleFlatCount}
                totalCount={filteredLinks.length}
                itemLabelSingular="enlace"
                itemLabelPlural="enlaces"
                batchSize={batchSize}
                onBatchSizeChange={setBatchSize}
                onLoadMore={handleLoadMoreFlat}
                onShowAll={() => setVisibleFlatCount(filteredLinks.length)}
                onScrollToTop={scrollToTableTop}
              />
            )}

            {groupMode !== 'none' && groupedLinks.length > batchSize && (
              <TableInfiniteFooter
                visibleCount={visibleGroupsCount}
                totalCount={groupedLinks.length}
                itemLabelSingular="grupo"
                itemLabelPlural="grupos"
                batchSize={batchSize}
                onBatchSizeChange={setBatchSize}
                onLoadMore={handleLoadMoreGroups}
                onShowAll={() => setVisibleGroupsCount(groupedLinks.length)}
                onScrollToTop={scrollToTableTop}
              />
            )}
            </>
            )}
          </div>
          )}
        </section>
      )}

      {/* Recharts Historical Charts (solo en Escáner principal) */}
      {!hideSearchForm && (
        <ScanHistoryCharts
          history={history}
          currentScan={currentScan}
          activeJobId={currentScan?.job_id ?? null}
          onSelectScan={onSelectScan}
          isDark={isDark}
        />
      )}

      {/* Slide-Over Link Detail Drawer */}
      <LinkDetailDrawer
        link={selectedLink}
        scan={currentScan}
        onClose={() => setSelectedLink(null)}
        onRescanUrl={(url) => {
          onUrlInputChange(url);
          onSubmitScan(url);
        }}
      />
    </div>
  );
}
