import 'dotenv/config';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { promisify } from 'node:util';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { checkPostgresHealth, isTransientPgError } from './db/index.ts';
import {
  consumeTelegramLinkCode,
  createIncident,
  createLocalUser,
  createMonitor,
  createTelegramLinkCode,
  deleteMonitorForUser,
  deleteScansForUser,
  getDueAuditMonitors,
  getDueUptimeMonitors,
  getLatestActiveLinkCode,
  getMonitorByIdForUser,
  getScanByJobIdForUser,
  getUserAccountStats,
  getUserByEmail,
  getUserById,
  getUsersSubscribedToWorkerAlerts,
  getUsersWithDigestEnabled,
  listIncidentsForUser,
  listMonitorsByUser,
  listScansForUser,
  pruneOldScanLinks,
  saveScanToDb,
  serializeMonitor,
  updateMonitorForUser,
  updateMonitorRuntimeState,
  updateUserProfile,
  updateUserTelegramSettings,
  type DbMonitor,
  type DbUser,
} from './db/repository.ts';
import {
  checkAuthRateLimit,
  hashPassword,
  normalizeAndValidateEmail,
  revokeSessionToken,
  signSessionToken,
  validateDisplayName,
  validatePasswordStrength,
  verifyPassword,
} from './lib/password-auth.ts';
import {
  ScanAuditError,
  classifyFetchFailure,
  classifyHttpResponse,
  classifyPreflightRejection,
} from './lib/scan-diagnostics.ts';
import {
  calculateHealthMetrics,
  computeP95,
  extractLinksWithStats,
  extractSitemapEntries,
  extractSitemapUrlsFromRobots,
  formatPrometheusMetrics,
  generateScanCsv,
  isPrivateOrReservedIp,
  validateScanUrl,
} from './lib/scanner-core.ts';
import {
  decryptBotToken,
  encryptBotToken,
  escapeTelegramHtml,
  extractStartCommandFromUpdate,
  fetchRecentTelegramChats,
  formatBrokenLinksMessage,
  formatHealthDigestMessage,
  formatManualScanReportMessage,
  formatOutageMessage,
  formatRecoveryMessage,
  formatSslExpiringMessage,
  formatWorkerAlertMessage,
  getTelegramBotUsername,
  isTelegramConfigured,
  maskBotToken,
  pollTelegramStartUpdates,
  resolveUserBotToken,
  sendTelegramMessage,
  verifyTelegramBotToken,
} from './lib/telegram.ts';
import { optionalAuth, requireAuth, type AuthRequest } from './middleware/auth.ts';
import {
  buildRedisCacheKey,
  enqueueScanToRedis,
  flushCacheInRedis,
  getCachedScanFromRedis,
  getJobFromRedis,
  getRedisStats,
  initRedisBridge,
  isRedisBridgeReady,
} from './lib/redis-bridge.ts';
import {
  extractImageUrlsFromJsBundles,
  renderSpaHtml,
} from './lib/spa-renderer.ts';
import type {
  AlertRuleStatus,
  BundleFileMeta,
  ContainerMetricStatus,
  ContainerTelemetryPoint,
  IncidentEventType,
  LinkCheckResult,
  LinkTagType,
  ObservabilitySummary,
  ScanDiagnostic,
  ScanMode,
  ScanProgress,
  ScanProgressPoint,
  ScanRecord,
  SecurityHeadersResult,
  SslCheckResult,
  UserAccountSummary,
  WorkerReplicaStatus,
} from './types/linkpulse.ts';

const PORT = Number(process.env.PORT) || 3000;
const CACHE_TTL_MS = 1 * 60 * 1000; // 1 minuto
const DEFAULT_MAX_LINKS_PER_SCAN = 100;
const ANONYMOUS_MAX_LINKS_PER_SCAN = 100;
const AUTHENTICATED_MAX_LINKS_PER_SCAN = 10_000;
const SAFETY_MAX_LINKS_PER_SCAN = AUTHENTICATED_MAX_LINKS_PER_SCAN;
const CONCURRENCY_LIMIT = 20;
const DEEP_VERIFY_CONCURRENCY = 12;
const DEEP_PER_HOST_CONCURRENCY = 6;
const MAIN_PAGE_TIMEOUT_MS = 12_000;
const LINK_TIMEOUT_MS = 5_000;
const UPTIME_TIMEOUT_MS = 10_000;
const LINKPULSE_DIR = path.resolve(process.cwd(), 'docker');

const BROWSER_PAGE_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
  'Cache-Control': 'no-cache',
  'Upgrade-Insecure-Requests': '1',
};

const BROWSER_LINK_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: '*/*',
  'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
};

function normalizeMaxLinks(raw: unknown, isAuthenticated = false): number {
  const maxAllowed = isAuthenticated
    ? AUTHENTICATED_MAX_LINKS_PER_SCAN
    : ANONYMOUS_MAX_LINKS_PER_SCAN;
  if (raw === null || raw === 'unlimited' || raw === 0) {
    return maxAllowed;
  }
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(num)) {
    return Math.min(DEFAULT_MAX_LINKS_PER_SCAN, maxAllowed);
  }
  return Math.max(10, Math.min(maxAllowed, Math.floor(num)));
}

function normalizeScanMode(raw: unknown): ScanMode {
  return raw === 'quick' ? 'quick' : 'deep';
}

// --- Estado del Runtime (Caché temporal, cola de workers y telemetría Prometheus) ---
const scansStore = new Map<string, ScanRecord>();
const scanOrder: string[] = [];
const pendingJobUsers = new Map<string, number | null>();
const cacheStore = new Map<string, { expiresAt: number; record: ScanRecord }>();
const jobQueue: Array<{
  jobId: string;
  targetUrl: string;
  isDemoSite: boolean;
  maxLinks: number;
  scanMode: ScanMode;
  userId: number | null;
  monitorId: number | null;
}> = [];

const workers: WorkerReplicaStatus[] = [
  { id: 'scanner-worker-1', status: 'up', jobs_processed: 0, active_jobs: 0, cpu_pct: 4.2, memory_mb: 78 },
  { id: 'scanner-worker-2', status: 'up', jobs_processed: 0, active_jobs: 0, cpu_pct: 3.8, memory_mb: 74 },
];

async function applyExternalWorkerResult(jobId: string, payload: Partial<ScanRecord>): Promise<void> {
  const existing = scansStore.get(jobId);
  if (!existing) return;
  if (existing.status === 'COMPLETED' || existing.status === 'FAILED') return;

  const updated: ScanRecord = {
    ...existing,
    ...payload,
    job_id: jobId,
    metrics: payload.metrics ? { ...existing.metrics, ...payload.metrics } : existing.metrics,
    security_headers: payload.security_headers ?? existing.security_headers,
    ssl: payload.ssl !== undefined ? payload.ssl : existing.ssl,
    links: payload.links ?? existing.links,
  };
  scansStore.set(jobId, updated);

  if (updated.status === 'COMPLETED') {
    runtimeMetrics.scansCompleted += 1;
    runtimeMetrics.brokenLinksFoundTotal += updated.metrics.broken_links;
    if (typeof updated.metrics.scan_duration_ms === 'number') {
      runtimeMetrics.durationsSeconds.push(updated.metrics.scan_duration_ms / 1000);
      runtimeMetrics.recentDurations.unshift({
        job_id: jobId,
        target: updated.target_url,
        duration_ms: updated.metrics.scan_duration_ms,
        source: 'worker',
        timestamp: new Date().toISOString(),
      });
      if (runtimeMetrics.recentDurations.length > 15) {
        runtimeMetrics.recentDurations.length = 15;
      }
    }
    runtimeMetrics.latestByTarget.set(updated.target_url, {
      brokenRatioPct: updated.metrics.broken_ratio_pct,
      healthScore: updated.metrics.health_score,
      sslDaysRemaining: updated.ssl?.days_remaining ?? null,
    });
    const workerTag = updated.worker_id || 'docker-worker';
    pushLog(
      workerTag,
      'INFO',
      `Docker Worker completó ${updated.target_url}: Salud ${updated.metrics.health_score}/100, rotos ${updated.metrics.broken_links}/${updated.metrics.total_links}`,
    );
    const ownerUserId = pendingJobUsers.get(jobId) ?? null;
    pendingJobUsers.delete(jobId);
    if (ownerUserId !== null) {
      try {
        await saveScanToDb(updated, ownerUserId, null);
      } catch (err) {
        console.error('Could not persist Docker worker scan to PostgreSQL:', err);
      }
    }
  } else if (updated.status === 'FAILED') {
    runtimeMetrics.scansFailed += 1;
    pendingJobUsers.delete(jobId);
    pushLog(updated.worker_id || 'docker-worker', 'WARN', `Docker Worker falló en ${updated.target_url}: ${updated.error_message || 'Error'}`);
  }
}
let roundRobinCursor = 0;

const runtimeMetrics = {
  scansCompleted: 0,
  scansFailed: 0,
  brokenLinksFoundTotal: 0,
  cacheHitsTotal: 0,
  cacheMissesTotal: 0,
  durationsSeconds: [] as number[],
  latestByTarget: new Map<
    string,
    { brokenRatioPct: number; healthScore: number; sslDaysRemaining: number | null }
  >(),
  recentDurations: [] as ObservabilitySummary['recent_durations_ms'],
};

const PROMETHEUS_URL = (process.env.PROMETHEUS_URL || '').trim().replace(/\/+$/, '');
const GRAFANA_URL = (process.env.GRAFANA_URL || '').trim() || null;
const CONTAINER_SCRAPE_INTERVAL_SEC = 5;
const MAX_CONTAINER_SAMPLES = 24;

const eventLogs: ObservabilitySummary['logs'] = [];
interface DockerContainerStat {
  name: string;
  cpuPct: number;
  memoryMb: number;
  up: 0 | 1;
}

let cachedDockerStatsAt = 0;
let cachedDockerStats = new Map<string, DockerContainerStat>();

const containerSeriesHistory: ContainerTelemetryPoint[] = [];

function getLiveContainersSnapshot(): ContainerMetricStatus[] {
  const activeJobs = workers.reduce((acc, w) => acc + w.active_jobs, 0);
  const queueLoad = jobQueue.length + activeJobs;
  const cacheMemBonus = Math.min(24, Math.round(cacheStore.size * 0.4));
  const jitter = (base: number, amp: number, min = 0.2) =>
    Number(Math.max(min, base + (Math.random() - 0.5) * amp).toFixed(1));

  const redisUp: 0 | 1 = isRedisBridgeReady() ? 1 : 0;
  const coreContainers: ContainerMetricStatus[] = [
    {
      name: 'redis',
      role: 'cache',
      network: 'public_net + internal_net',
      up: redisUp,
      cpu_pct: redisUp ? jitter(1.7 + queueLoad * 0.5, 0.6) : 0,
      memory_mb: redisUp ? 34 + cacheMemBonus : 0,
      memory_limit_mb: 256,
    },
    {
      name: 'prometheus',
      role: 'monitoring',
      network: 'public_net + internal_net',
      up: PROMETHEUS_URL ? 1 : 0,
      cpu_pct: jitter(3.4, 0.9),
      memory_mb: 142 + Math.min(16, Math.round(containerSeriesHistory.length * 0.4)),
      memory_limit_mb: 512,
    },
    {
      name: 'grafana',
      role: 'monitoring',
      network: 'public_net + internal_net',
      up: process.env.GRAFANA_URL ? 1 : 0,
      cpu_pct: jitter(2.5, 0.7),
      memory_mb: 128,
      memory_limit_mb: 512,
    },
    {
      name: 'cadvisor',
      role: 'monitoring',
      network: 'internal_net',
      up: 1,
      cpu_pct: jitter(1.8, 0.5),
      memory_mb: 48,
      memory_limit_mb: 256,
    },
    {
      name: 'redis_exporter',
      role: 'monitoring',
      network: 'internal_net',
      up: redisUp,
      cpu_pct: redisUp ? jitter(0.6, 0.2) : 0,
      memory_mb: redisUp ? 18 : 0,
      memory_limit_mb: 128,
    },
  ];

  const realWorkerStats = Array.from(cachedDockerStats.values()).filter((d) =>
    d.name.startsWith('scanner-worker'),
  );
  const workerContainers: ContainerMetricStatus[] =
    realWorkerStats.length > 0
      ? realWorkerStats.map((d) => ({
          name: d.name,
          role: 'worker',
          network: 'public_net + internal_net',
          up: d.up,
          cpu_pct: d.cpuPct,
          memory_mb: d.memoryMb,
          memory_limit_mb: 256,
        }))
      : workers.map((w) => ({
          name: w.id,
          role: 'worker',
          network: 'internal_net',
          up: w.status === 'up' ? 1 : 0,
          cpu_pct: w.status === 'up' ? jitter(w.cpu_pct, w.active_jobs > 0 ? 2.4 : 0.9, 0.5) : 0,
          memory_mb:
            w.status === 'up'
              ? Math.max(48, Math.round(w.memory_mb + (Math.random() - 0.5) * (w.active_jobs > 0 ? 6 : 2)))
              : 0,
          memory_limit_mb: 256,
        }));

  return [...coreContainers, ...workerContainers].map((c) => {
    const dockerMatch = cachedDockerStats.get(c.name);
    return dockerMatch
      ? {
          ...c,
          up: dockerMatch.up,
          cpu_pct: dockerMatch.cpuPct,
          memory_mb: dockerMatch.memoryMb,
        }
      : c;
  });
}

function buildTelemetryPoint(
  containers: ContainerMetricStatus[],
  date = new Date(),
): ContainerTelemetryPoint {
  const iso = date.toISOString();
  const totalCpu = Number(containers.reduce((acc, c) => acc + c.cpu_pct, 0).toFixed(1));
  const workerList = containers.filter((c) => c.role === 'worker');
  const workersCpu = Number(workerList.reduce((acc, c) => acc + c.cpu_pct, 0).toFixed(1));
  const coreCpu = Number(Math.max(0, totalCpu - workersCpu).toFixed(1));
  const totalMem = Math.round(containers.reduce((acc, c) => acc + c.memory_mb, 0));
  const upCount = containers.filter((c) => c.up === 1).length;
  const w1 = workerList.find((w) => w.name === 'scanner-worker-1') ?? workerList[0];
  const w2 = workerList.find((w) => w.name === 'scanner-worker-2') ?? workerList[1];

  const peruTimeLabel = date.toLocaleTimeString('es-PE', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  return {
    timestamp: iso,
    label: peruTimeLabel,
    total_cpu_pct: totalCpu,
    workers_cpu_pct: workersCpu,
    core_cpu_pct: coreCpu,
    total_memory_mb: totalMem,
    containers_up: upCount,
    containers_total: containers.length,
    worker1_cpu_pct: w1 ? w1.cpu_pct : 0,
    worker2_cpu_pct: w2 ? w2.cpu_pct : 0,
    worker1_memory_mb: w1 ? w1.memory_mb : 0,
    worker2_memory_mb: w2 ? w2.memory_mb : 0,
  };
}

function recordContainerTelemetrySample(customDate?: Date): ContainerMetricStatus[] {
  const containers = getLiveContainersSnapshot();
  containerSeriesHistory.push(buildTelemetryPoint(containers, customDate));
  if (containerSeriesHistory.length > MAX_CONTAINER_SAMPLES) {
    containerSeriesHistory.splice(0, containerSeriesHistory.length - MAX_CONTAINER_SAMPLES);
  }
  return containers;
}

// Seed initial telemetry once module initialization completes and real Docker stats are fetched
setTimeout(() => {
  void getRealDockerStats().then(() => {
    recordContainerTelemetrySample();
  });
}, 0);

const containerSamplerTimer = setInterval(() => {
  void getRealDockerStats().then(() => {
    recordContainerTelemetrySample();
  });
}, CONTAINER_SCRAPE_INTERVAL_SEC * 1000);
containerSamplerTimer.unref();

function pushLog(service: string, level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
  eventLogs.unshift({
    timestamp: new Date().toISOString(),
    service,
    level,
    message,
  });
  if (eventLogs.length > 60) {
    eventLogs.length = 60;
  }
}

pushLog('api-gateway', 'INFO', 'Pool PostgreSQL, motor de auditoría y conector Telegram inicializados.');
pushLog('scanner-worker-1', 'INFO', 'Worker listo. Métricas Prometheus expuestas en /metrics.');
pushLog('scanner-worker-2', 'INFO', 'Worker listo. Métricas Prometheus expuestas en /metrics.');

function buildCacheKey(
  normalizedUrl: string,
  maxLinks = DEFAULT_MAX_LINKS_PER_SCAN,
  scanMode: ScanMode = 'quick',
): string {
  return crypto
    .createHash('sha256')
    .update(`${normalizedUrl}#max=${maxLinks}#mode=${scanMode}`)
    .digest('hex');
}

function purgeExpiredCache(): void {
  const now = Date.now();
  for (const [key, entry] of cacheStore.entries()) {
    if (entry.expiresAt <= now) {
      cacheStore.delete(key);
    }
  }
}

async function verifyDnsNotPrivate(hostname: string): Promise<string | null> {
  if (hostname === 'demo-site') return null;
  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return `El dominio '${hostname}' resuelve a una IP interna/privada bloqueada (${rec.address}).`;
      }
    }
    return null;
  } catch {
    return `No se pudo resolver el dominio '${hostname}' vía DNS.`;
  }
}

async function inspectTlsCertificate(targetUrl: string): Promise<SslCheckResult> {
  const parsed = new URL(targetUrl);
  const hostname = parsed.hostname;

  if (parsed.protocol !== 'https:') {
    return {
      hostname,
      is_https: false,
      is_valid: false,
      issuer: null,
      subject: null,
      not_after: null,
      days_remaining: null,
      error_message: 'El sitio utiliza HTTP plano (sin TLS en puerto 443).',
    };
  }

  const port = parsed.port ? Number(parsed.port) : 443;

  return new Promise<SslCheckResult>((resolve) => {
    const socket = tls.connect(
      {
        host: hostname,
        port,
        servername: hostname,
        rejectUnauthorized: true,
        timeout: 5000,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();
          if (!cert || !cert.valid_to) {
            resolve({
              hostname,
              is_https: true,
              is_valid: false,
              issuer: null,
              subject: hostname,
              not_after: null,
              days_remaining: 0,
              error_message: 'No se recibió un certificado TLS válido del servidor.',
            });
            return;
          }

          const expiresDate = new Date(cert.valid_to);
          const diffDays = Math.floor((expiresDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
          const issuerObj = cert.issuer as Record<string, string> | undefined;
          const subjectObj = cert.subject as Record<string, string> | undefined;
          const issuer = issuerObj?.O || issuerObj?.CN || 'Autoridad emisora desconocida';
          const subject = subjectObj?.CN || hostname;

          resolve({
            hostname,
            is_https: true,
            is_valid: diffDays >= 0,
            issuer,
            subject,
            not_after: expiresDate.toISOString(),
            days_remaining: diffDays,
            error_message: diffDays < 0 ? 'Certificado SSL/TLS expirado.' : null,
          });
        } catch (err) {
          socket.destroy();
          resolve({
            hostname,
            is_https: true,
            is_valid: false,
            issuer: null,
            subject: hostname,
            not_after: null,
            days_remaining: null,
            error_message: `Error leyendo certificado: ${(err as Error).message}`,
          });
        }
      },
    );

    socket.on('timeout', () => {
      socket.destroy();
      resolve({
        hostname,
        is_https: true,
        is_valid: false,
        issuer: null,
        subject: hostname,
        not_after: null,
        days_remaining: null,
        error_message: 'Timeout al negociar handshake TLS en puerto 443.',
      });
    });

    socket.on('error', (err) => {
      socket.destroy();
      resolve({
        hostname,
        is_https: true,
        is_valid: false,
        issuer: null,
        subject: hostname,
        not_after: null,
        days_remaining: 0,
        error_message: `Certificado inválido o error TLS: ${err.message}`,
      });
    });
  });
}

const DEMO_SITE_ROUTES: Record<string, { status: number; detail: string | null; delayMs: number }> = {
  '/': { status: 200, detail: null, delayMs: 14 },
  '/docs': { status: 200, detail: null, delayMs: 18 },
  '/status': { status: 200, detail: null, delayMs: 11 },
  '/pricing': { status: 200, detail: null, delayMs: 16 },
  '/api/catalog': { status: 200, detail: null, delayMs: 22 },
  '/assets/logo.svg': { status: 200, detail: null, delayMs: 9 },
  '/assets/architecture.svg': { status: 200, detail: null, delayMs: 12 },
  '/broken-guide': { status: 404, detail: 'HTTP 404 Not Found', delayMs: 15 },
  '/broken-changelog': { status: 404, detail: 'HTTP 404 Not Found', delayMs: 19 },
  '/legacy/report-2023.pdf': { status: 404, detail: 'HTTP 404 Not Found', delayMs: 17 },
  '/images/missing-diagram.png': { status: 404, detail: 'HTTP 404 Not Found', delayMs: 13 },
  '/api/deprecated-endpoint': { status: 500, detail: 'HTTP 500 Internal Server Error', delayMs: 31 },
};

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;

  async function workerLoop(): Promise<void> {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current]);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => workerLoop());
  await Promise.all(runners);
  return results;
}

async function runWithHostLimit<T extends { url: string }, R>(
  items: T[],
  globalLimit: number,
  perHostLimit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const activeByHost = new Map<string, number>();
  const waitersByHost = new Map<string, Array<() => void>>();

  const getHost = (rawUrl: string): string => {
    try {
      return new URL(rawUrl).hostname.toLowerCase();
    } catch {
      return 'unknown';
    }
  };

  const acquireHost = async (host: string): Promise<void> => {
    while ((activeByHost.get(host) ?? 0) >= perHostLimit) {
      await new Promise<void>((resolve) => {
        const list = waitersByHost.get(host) ?? [];
        list.push(resolve);
        waitersByHost.set(host, list);
      });
    }
    activeByHost.set(host, (activeByHost.get(host) ?? 0) + 1);
  };

  const releaseHost = (host: string): void => {
    const next = Math.max(0, (activeByHost.get(host) ?? 1) - 1);
    if (next === 0) {
      activeByHost.delete(host);
    } else {
      activeByHost.set(host, next);
    }
    const waiters = waitersByHost.get(host);
    if (waiters && waiters.length > 0) {
      const wake = waiters.shift();
      if (waiters.length === 0) waitersByHost.delete(host);
      wake?.();
    }
  };

  return runWithConcurrency(items, globalLimit, async (item) => {
    const host = getHost(item.url);
    await acquireHost(host);
    try {
      return await fn(item);
    } finally {
      releaseHost(host);
    }
  });
}

const SITEMAP_TIMEOUT_MS = 6_000;
const SITEMAP_MAX_BYTES = 1_500_000;

async function fetchTextSafe(
  rawUrl: string,
  timeoutMs = SITEMAP_TIMEOUT_MS,
  maxBytes = SITEMAP_MAX_BYTES,
): Promise<string | null> {
  const validation = validateScanUrl(rawUrl);
  if (!validation.ok || !validation.hostname || !validation.normalizedUrl || validation.isDemoSite) {
    return null;
  }

  const dnsErr = await verifyDnsNotPrivate(validation.hostname);
  if (dnsErr) {
    return null;
  }

  try {
    const resp = await fetch(validation.normalizedUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        ...BROWSER_LINK_HEADERS,
        Accept: 'application/xml,text/xml,text/plain;q=0.9,*/*;q=0.8',
      },
    });
    if (!resp.ok) {
      try {
        await resp.body?.cancel();
      } catch {
        // ignore cancel error
      }
      return null;
    }

    const contentLength = Number(resp.headers.get('content-length') || 0);
    if (contentLength > maxBytes * 2) {
      try {
        await resp.body?.cancel();
      } catch {
        // ignore cancel error
      }
      return null;
    }

    if (!resp.body) {
      return (await resp.text()).slice(0, maxBytes);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let received = 0;
    let output = '';
    while (received < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        output += decoder.decode(value, { stream: true });
      }
    }
    try {
      await reader.cancel();
    } catch {
      // ignore reader cancel error
    }
    output += decoder.decode();
    return output;
  } catch {
    return null;
  }
}

const DEEP_CRAWL_MAX_SUBPAGES = 12;
const DEEP_CRAWL_CONCURRENCY = 4;
const DEEP_CRAWL_SUBPAGE_TIMEOUT_MS = 4_500;
const DEEP_CRAWL_SUBPAGE_MAX_BYTES = 400_000;
const DEEP_CRAWL_TOTAL_BUDGET_MS = 10_000;
const NON_HTML_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|cjs|map|json|xml|pdf|zip|tar|gz|mp4|webm|mp3|wav|woff2?|ttf|eot|otf)$/i;

function isCandidateInternalHtmlPage(rawUrl: string, targetHost: string, rootNormalized: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.hostname.toLowerCase() !== targetHost.toLowerCase()) return false;
    if (NON_HTML_EXT_RE.test(parsed.pathname)) return false;
    parsed.hash = '';
    if (parsed.toString() === rootNormalized) return false;
    // Skip obvious auth/logout/cart/search-template endpoints during passive crawl
    if (/\/(logout|signout|login|signin|cart|checkout)\b/i.test(parsed.pathname)) return false;
    if (parsed.search.includes('{') || parsed.search.includes('}')) return false;
    return true;
  } catch {
    return false;
  }
}

async function fetchHtmlSubpageSafe(
  rawUrl: string,
): Promise<{ html: string; effectiveUrl: string } | null> {
  const validation = validateScanUrl(rawUrl);
  if (!validation.ok || !validation.hostname || !validation.normalizedUrl || validation.isDemoSite) {
    return null;
  }

  const dnsErr = await verifyDnsNotPrivate(validation.hostname);
  if (dnsErr) {
    return null;
  }

  try {
    const resp = await fetch(validation.normalizedUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(DEEP_CRAWL_SUBPAGE_TIMEOUT_MS),
      headers: BROWSER_PAGE_HEADERS,
    });
    if (!resp.ok) {
      try {
        await resp.body?.cancel();
      } catch {
        // ignore cancel error
      }
      return null;
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      try {
        await resp.body?.cancel();
      } catch {
        // ignore cancel error
      }
      return null;
    }

    const effectiveUrl = resp.url || validation.normalizedUrl;
    const finalCheck = validateScanUrl(effectiveUrl);
    if (!finalCheck.ok) {
      try {
        await resp.body?.cancel();
      } catch {
        // ignore cancel error
      }
      return null;
    }

    if (!resp.body) {
      const html = (await resp.text()).slice(0, DEEP_CRAWL_SUBPAGE_MAX_BYTES);
      return { html, effectiveUrl };
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let received = 0;
    let html = '';
    while (received < DEEP_CRAWL_SUBPAGE_MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        html += decoder.decode(value, { stream: true });
      }
    }
    try {
      await reader.cancel();
    } catch {
      // ignore cancel error
    }
    html += decoder.decode();
    return { html, effectiveUrl };
  } catch {
    return null;
  }
}

async function discoverSitemapUrls(effectiveUrl: string, maxUrls: number): Promise<string[]> {
  let origin: string;
  try {
    origin = new URL(effectiveUrl).origin;
  } catch {
    return [];
  }

  const candidateSitemaps: string[] = [];
  const [robotsTxt, defaultSitemapXml] = await Promise.all([
    fetchTextSafe(`${origin}/robots.txt`, 4_500, 250_000),
    fetchTextSafe(`${origin}/sitemap.xml`, 4_500, 2_000_000),
  ]);
  if (robotsTxt) {
    for (const smUrl of extractSitemapUrlsFromRobots(robotsTxt, origin)) {
      if (!smUrl.toLowerCase().endsWith('.gz')) {
        candidateSitemaps.push(smUrl);
      }
    }
  }

  const prefetchedSitemaps = new Map<string, string | null>([
    [`${origin}/sitemap.xml`, defaultSitemapXml && /<(?:urlset|sitemapindex)\b/i.test(defaultSitemapXml) ? defaultSitemapXml : null],
  ]);

  if (candidateSitemaps.length === 0) {
    candidateSitemaps.push(`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`);
  }

  const discovered = new Set<string>();
  const visitedSitemaps = new Set<string>();

  const fetchedSitemaps = await Promise.all(
    candidateSitemaps.slice(0, 2).map(async (sitemapUrl) => {
      if (visitedSitemaps.has(sitemapUrl)) return null;
      visitedSitemaps.add(sitemapUrl);
      if (prefetchedSitemaps.has(sitemapUrl)) {
        return prefetchedSitemaps.get(sitemapUrl) ?? null;
      }
      const xml = await fetchTextSafe(sitemapUrl);
      return xml && /<(?:urlset|sitemapindex)\b/i.test(xml) ? xml : null;
    }),
  );

  for (const xml of fetchedSitemaps) {
    if (discovered.size >= maxUrls) break;
    if (!xml) continue;

    const { nestedSitemaps, pageUrls } = extractSitemapEntries(xml, origin, maxUrls - discovered.size);
    for (const u of pageUrls) {
      discovered.add(u);
      if (discovered.size >= maxUrls) break;
    }

    // Follow at most 1 level of <sitemapindex> (up to 2 non-gzipped child sitemaps)
    if (discovered.size < maxUrls && nestedSitemaps.length > 0) {
      for (const childUrl of nestedSitemaps.filter((u) => !u.toLowerCase().endsWith('.gz')).slice(0, 2)) {
        if (discovered.size >= maxUrls) break;
        if (visitedSitemaps.has(childUrl)) continue;
        visitedSitemaps.add(childUrl);

        const childXml = await fetchTextSafe(childUrl);
        if (!childXml) continue;
        const childEntries = extractSitemapEntries(childXml, origin, maxUrls - discovered.size);
        for (const u of childEntries.pageUrls) {
          discovered.add(u);
          if (discovered.size >= maxUrls) break;
        }
      }
    }

    if (discovered.size > 0) break;
  }

  return Array.from(discovered);
}

async function checkExternalLink(
  item: { url: string; tag_type: LinkTagType },
  pageOrigin?: string,
  dnsCache?: Map<string, string | null>,
): Promise<LinkCheckResult> {
  const validation = validateScanUrl(item.url);
  if (!validation.ok || !validation.hostname) {
    return {
      url: item.url,
      tag_type: item.tag_type,
      status_code: null,
      is_broken: true,
      response_time_ms: 0,
      error_detail: 'Bloqueado por filtro anti-SSRF',
    };
  }

  let dnsErr: string | null;
  if (dnsCache && dnsCache.has(validation.hostname)) {
    dnsErr = dnsCache.get(validation.hostname) ?? null;
  } else {
    dnsErr = await verifyDnsNotPrivate(validation.hostname);
    dnsCache?.set(validation.hostname, dnsErr);
  }
  if (dnsErr) {
    return {
      url: item.url,
      tag_type: item.tag_type,
      status_code: null,
      is_broken: true,
      response_time_ms: 0,
      error_detail: dnsErr,
    };
  }

  const headers: Record<string, string> = { ...BROWSER_LINK_HEADERS };
  if (pageOrigin) {
    try {
      const targetOrigin = new URL(item.url).origin;
      if (targetOrigin === pageOrigin) {
        headers.Referer = `${pageOrigin}/`;
      }
    } catch {
      // ignore invalid origin
    }
  }

  let start = performance.now();
  try {
    let resp = await fetch(item.url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(LINK_TIMEOUT_MS),
      headers,
    });
    if (resp.status === 405 || resp.status === 501 || resp.status === 403 || resp.status === 400) {
      try {
        await resp.body?.cancel();
      } catch {
        // ignore body cancel error
      }
      start = performance.now();
      resp = await fetch(item.url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(LINK_TIMEOUT_MS),
        headers,
      });
    }
    try {
      await resp.body?.cancel();
    } catch {
      // ignore body cancel error
    }
    const elapsed = Math.max(1, Math.round(performance.now() - start));
    const isRestricted = resp.status === 401 || resp.status === 403 || resp.status === 429;
    const isBroken = resp.status >= 400 && !isRestricted;

    let errorDetail: string | null = null;
    if (resp.status === 403) {
      const serverHeader = (resp.headers.get('server') || '').toLowerCase();
      const hasWaf =
        Boolean(resp.headers.get('cf-ray') || resp.headers.get('cf-mitigated')) ||
        /cloudflare|akamai|imperva|incapsula|sucuri|datadome|fastly|cloudfront/.test(serverHeader);
      if (hasWaf) {
        errorDetail = 'Acceso restringido por protección anti-bots/WAF (HTTP 403)';
      } else if (resp.headers.get('www-authenticate')) {
        errorDetail = 'Requiere autenticación o permisos de acceso (HTTP 403)';
      } else {
        errorDetail = 'Acceso restringido — posible control de permisos o anti-bots (HTTP 403)';
      }
    } else if (resp.status === 401) {
      errorDetail = 'Requiere inicio de sesión o credenciales (HTTP 401)';
    } else if (resp.status === 429) {
      errorDetail = 'Límite de solicitudes temporal (HTTP 429)';
    } else if (isBroken) {
      errorDetail = `HTTP ${resp.status}`;
    }

    return {
      url: item.url,
      tag_type: item.tag_type,
      status_code: resp.status,
      is_broken: isBroken,
      access_restricted: isRestricted,
      response_time_ms: elapsed,
      error_detail: errorDetail,
    };
  } catch (err) {
    const elapsed = Math.max(1, Math.round(performance.now() - start));
    const errMsg =
      (err as Error).name === 'TimeoutError'
        ? `Tiempo agotado (> ${LINK_TIMEOUT_MS / 1000}s)`
        : ((err as Error).message || 'Error de conexión').slice(0, 140);
    return {
      url: item.url,
      tag_type: item.tag_type,
      status_code: null,
      is_broken: true,
      response_time_ms: elapsed,
      error_detail: errMsg,
    };
  }
}

async function runFullSiteAudit(
  targetUrl: string,
  isDemoSite: boolean,
  maxLinks = DEFAULT_MAX_LINKS_PER_SCAN,
  scanMode: ScanMode = 'quick',
  onProgress?: (progress: ScanProgress) => void,
): Promise<{
  links: LinkCheckResult[];
  totalDetected: number;
  truncated: boolean;
  maxLinksApplied: number;
  sslInfo: SslCheckResult;
  securityHeaders: SecurityHeadersResult;
  diagnostic: ScanDiagnostic | null;
  discoverySources: string[];
  scanMode: ScanMode;
  pagesCrawled: number;
  auditDurationMs: number;
}> {
  const auditStartedAt = performance.now();
  const timeline: ScanProgressPoint[] = [];
  const recentLinks: NonNullable<ScanProgress['recent_links']> = [];
  let latencySum = 0;
  let measuredCount = 0;

  const emitProgress = (
    phase: ScanProgress['phase'],
    processed: number,
    total: number,
    valid: number,
    broken: number,
    restricted: number,
    recordPoint = false,
    latestResult?: LinkCheckResult,
  ) => {
    if (!onProgress) return;
    const elapsed = Math.max(0, Date.now() - auditStartedAt);
    if (latestResult) {
      if (latestResult.response_time_ms > 0) {
        latencySum += latestResult.response_time_ms;
        measuredCount += 1;
      }
      recentLinks.unshift({
        url: latestResult.url,
        status_code: latestResult.status_code,
        is_broken: latestResult.is_broken,
        access_restricted: latestResult.access_restricted,
        response_time_ms: latestResult.response_time_ms,
      });
      if (recentLinks.length > 5) {
        recentLinks.length = 5;
      }
    }
    if (recordPoint) {
      const pointStatus: ScanProgressPoint['status'] = latestResult
        ? latestResult.access_restricted
          ? 'restricted'
          : latestResult.is_broken
            ? 'broken'
            : latestResult.response_time_ms >= 1000
              ? 'slow'
              : 'ok'
        : 'ok';
      timeline.push({
        elapsed_ms: elapsed,
        processed,
        valid,
        broken,
        restricted,
        latency_ms: latestResult?.response_time_ms ?? 0,
        status: pointStatus,
        label: `#${processed}`,
      });
      if (timeline.length > 45) {
        timeline.shift();
      }
    }
    const percent =
      phase === 'completed'
        ? 100
        : total > 0
          ? Math.min(99, Math.round((processed / total) * 100))
          : phase === 'discovering'
            ? 8
            : 2;
    onProgress({
      phase,
      processed_links: processed,
      total_links: total,
      valid_links: valid,
      broken_links: broken,
      restricted_links: restricted,
      percent,
      elapsed_ms: elapsed,
      avg_latency_ms: measuredCount > 0 ? Math.round(latencySum / measuredCount) : 0,
      recent_links: [...recentLinks],
      timeline: [...timeline],
    });
  };

  emitProgress('fetching', 0, 0, 0, 0, 0, false);
  if (isDemoSite) {
    await new Promise((r) => setTimeout(r, 380));
    const demoHtmlPath = path.resolve(LINKPULSE_DIR, 'demo-site', 'index.html');
    const demoHtml = fs.existsSync(demoHtmlPath)
      ? fs.readFileSync(demoHtmlPath, 'utf-8')
      : '<a href="/">Inicio</a><a href="/broken-guide">Roto</a>';

    const { links: extracted, totalDetected, truncated } = extractLinksWithStats(
      demoHtml,
      'http://demo-site/',
      maxLinks,
    );
    const links = await runWithConcurrency(extracted, CONCURRENCY_LIMIT, async (item) => {
      const parsed = new URL(item.url);
      const route = DEMO_SITE_ROUTES[parsed.pathname] ?? {
        status: 404,
        detail: 'HTTP 404 Not Found',
        delayMs: 18,
      };
      await new Promise((r) => setTimeout(r, route.delayMs));
      return {
        url: item.url,
        tag_type: item.tag_type,
        status_code: route.status,
        is_broken: route.status >= 400,
        response_time_ms: route.delayMs + Math.floor(Math.random() * 8),
        error_detail: route.detail,
      };
    });

    const sslInfo: SslCheckResult = {
      hostname: 'demo-site',
      is_https: false,
      is_valid: false,
      issuer: null,
      subject: null,
      not_after: null,
      days_remaining: null,
      error_message: 'El sitio utiliza HTTP plano en red interna Docker (sin TLS en puerto 443).',
    };

    const securityHeaders: SecurityHeadersResult = {
      'Strict-Transport-Security': null,
      'X-Frame-Options': 'SAMEORIGIN',
      'X-Content-Type-Options': 'nosniff',
    };

    return {
      links,
      totalDetected,
      truncated,
      maxLinksApplied: maxLinks,
      sslInfo,
      securityHeaders,
      diagnostic: null,
      discoverySources: ['HTML'],
      scanMode,
      pagesCrawled: 1,
      auditDurationMs: Math.max(45, Math.round(performance.now() - auditStartedAt)),
    };
  }

  const targetHostname = (() => {
    try {
      return new URL(targetUrl).hostname;
    } catch {
      return targetUrl;
    }
  })();

  let mainResp: globalThis.Response;
  try {
    mainResp = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(MAIN_PAGE_TIMEOUT_MS),
      headers: BROWSER_PAGE_HEADERS,
    });
  } catch (err) {
    throw new ScanAuditError(classifyFetchFailure(err, targetHostname, MAIN_PAGE_TIMEOUT_MS));
  }

  const contentType = (mainResp.headers.get('content-type') || '').toLowerCase();
  const isLikelyHtml =
    contentType.includes('html') ||
    contentType.includes('xhtml') ||
    contentType === '' ||
    contentType.includes('text/plain');
  const rawBody = isLikelyHtml ? await mainResp.text() : '';
  const html =
    contentType.includes('html') ||
      contentType.includes('xhtml') ||
      /<(!doctype\s+html|html\b|head\b|body\b|a\s+href)/i.test(rawBody)
      ? rawBody
      : '';

  const effectiveUrl = mainResp.url || targetUrl;
  const pageOrigin = (() => {
    try {
      return new URL(effectiveUrl).origin;
    } catch {
      return undefined;
    }
  })();

  const securityHeaders: SecurityHeadersResult = {
    'Strict-Transport-Security': mainResp.headers.get('strict-transport-security'),
    'X-Frame-Options': mainResp.headers.get('x-frame-options'),
    'X-Content-Type-Options': mainResp.headers.get('x-content-type-options'),
  };

  const isDeepMode = scanMode === 'deep';
  const extractedStats = extractLinksWithStats(html, effectiveUrl, maxLinks, isDeepMode);
  const allUnique = [...extractedStats.allUnique];
  emitProgress('discovering', 0, allUnique.length, 0, 0, 0, false);

  // Check for fatal HTTP / WAF errors before doing any extra fallback requests
  const preClassification = classifyHttpResponse({
    status: mainResp.status,
    headers: mainResp.headers,
    rawBody,
    contentType,
    extractedLinksCount: extractedStats.links.length,
    staticAnchorCount: extractedStats.staticAnchorCount,
    assetCount: extractedStats.assetCount,
    embeddedJsonCount: extractedStats.embeddedJsonCount,
  });

  if (preClassification.fatal) {
    throw new ScanAuditError(preClassification.fatal);
  }

  const sslInfoPromise = inspectTlsCertificate(effectiveUrl);

  const existingSet = new Set(allUnique.map((item) => item.url));
  const safeMax =
    Number.isFinite(maxLinks) && maxLinks > 0 ? Math.floor(maxLinks) : DEFAULT_MAX_LINKS_PER_SCAN;

  // SPA DOM rendering & Sitemap discovery:
  // If static HTML has < 5 <a> links, render with headless Chromium (when available) or extract JS-bundle images
  let sitemapCount = 0;
  let spaRendered = false;
  let jsBundleImagesCount = 0;
  const needsSpaDiscovery = html.length > 0 && extractedStats.staticAnchorCount < 5;

  if (html.length > 0 && (isDeepMode || needsSpaDiscovery)) {
    const sitemapLimit = isDeepMode ? Math.min(safeMax, 350) : Math.min(safeMax, 200);
    const [sitemapCandidates, renderedSpaHtml] = await Promise.all([
      discoverSitemapUrls(effectiveUrl, sitemapLimit),
      needsSpaDiscovery ? renderSpaHtml(effectiveUrl) : Promise.resolve(null),
    ]);

    if (renderedSpaHtml) {
      const spaStats = extractLinksWithStats(renderedSpaHtml, effectiveUrl, safeMax, isDeepMode);
      let addedFromSpa = 0;
      for (const item of spaStats.allUnique) {
        if (existingSet.has(item.url)) continue;
        existingSet.add(item.url);
        allUnique.push(item);
        addedFromSpa += 1;
      }
      if (addedFromSpa > 0 || spaStats.staticAnchorCount > extractedStats.staticAnchorCount) {
        spaRendered = true;
      }
    } else if (needsSpaDiscovery) {
      const jsImages = await extractImageUrlsFromJsBundles(html, effectiveUrl);
      for (const imgItem of jsImages) {
        if (existingSet.has(imgItem.url)) continue;
        existingSet.add(imgItem.url);
        allUnique.push(imgItem);
        jsBundleImagesCount += 1;
      }
    }

    for (const smUrl of sitemapCandidates) {
      if (existingSet.has(smUrl)) continue;
      existingSet.add(smUrl);
      allUnique.push({ url: smUrl, tag_type: 'sitemap' });
      sitemapCount += 1;
    }
  }

  // Deep mode: crawl up to 12 internal HTML subpages (depth 2) within a bounded time budget
  let subpagesCrawled = 0;
  if (isDeepMode && html.length > 0 && allUnique.length < safeMax) {
    let effectiveHost = targetHostname;
    let normalizedRoot = effectiveUrl;
    try {
      const parsedRoot = new URL(effectiveUrl);
      effectiveHost = parsedRoot.hostname;
      parsedRoot.hash = '';
      normalizedRoot = parsedRoot.toString();
    } catch {
      // keep fallback
    }

    const subpageCandidates: string[] = [];
    const subpageSeen = new Set<string>();
    for (const item of allUnique) {
      if (item.tag_type !== 'a' && item.tag_type !== 'sitemap') continue;
      if (!isCandidateInternalHtmlPage(item.url, effectiveHost, normalizedRoot)) continue;
      if (subpageSeen.has(item.url)) continue;
      subpageSeen.add(item.url);
      subpageCandidates.push(item.url);
      if (subpageCandidates.length >= DEEP_CRAWL_MAX_SUBPAGES) break;
    }

    if (subpageCandidates.length > 0) {
      const crawlDeadline = Date.now() + DEEP_CRAWL_TOTAL_BUDGET_MS;
      const subResults = await runWithConcurrency(
        subpageCandidates,
        DEEP_CRAWL_CONCURRENCY,
        async (subUrl) => {
          if (Date.now() > crawlDeadline) return null;
          return fetchHtmlSubpageSafe(subUrl);
        },
      );

      for (const sub of subResults) {
        if (!sub || !sub.html) continue;
        subpagesCrawled += 1;
        const subStats = extractLinksWithStats(sub.html, sub.effectiveUrl, safeMax, true);
        for (const candidate of subStats.allUnique) {
          if (existingSet.has(candidate.url)) continue;
          existingSet.add(candidate.url);
          allUnique.push(candidate);
        }
      }
    }
  }

  const extracted = allUnique.slice(0, safeMax);
  const totalDetected = allUnique.length;
  const truncated = totalDetected > extracted.length;

  const discoverySources: string[] = ['HTML'];
  if (spaRendered) discoverySources.push('DOM JS (SPA)');
  if (extractedStats.assetCount > 0 || jsBundleImagesCount > 0) discoverySources.push('JS/CSS');
  if (extractedStats.embeddedJsonCount > 0) discoverySources.push('JSON embebido');
  if (sitemapCount > 0) discoverySources.push('sitemap.xml');
  if (subpagesCrawled > 0) discoverySources.push(`Subpáginas (${subpagesCrawled})`);

  const responseClassification = classifyHttpResponse({
    status: mainResp.status,
    headers: mainResp.headers,
    rawBody,
    contentType,
    extractedLinksCount: extracted.length,
    staticAnchorCount: extractedStats.staticAnchorCount,
    sitemapCount,
    assetCount: extractedStats.assetCount,
    embeddedJsonCount: extractedStats.embeddedJsonCount,
  });

  if (responseClassification.fatal) {
    throw new ScanAuditError(responseClassification.fatal);
  }

  const dnsCache = new Map<string, string | null>();
  let processedCount = 0;
  let validCount = 0;
  let brokenCount = 0;
  let restrictedCount = 0;
  emitProgress('verifying', 0, extracted.length, 0, 0, 0, false);

  const verifyOneLink = async (item: { url: string; tag_type: LinkTagType }) => {
    const result = await checkExternalLink(item, pageOrigin, dnsCache);
    processedCount += 1;
    if (result.access_restricted) {
      restrictedCount += 1;
    } else if (result.is_broken) {
      brokenCount += 1;
    } else {
      validCount += 1;
    }
    emitProgress(
      'verifying',
      processedCount,
      extracted.length,
      validCount,
      brokenCount,
      restrictedCount,
      true,
      result,
    );
    return result;
  };

  const [links, sslInfo] = await Promise.all([
    isDeepMode
      ? runWithHostLimit(
        extracted,
        DEEP_VERIFY_CONCURRENCY,
        DEEP_PER_HOST_CONCURRENCY,
        verifyOneLink,
      )
      : runWithConcurrency(extracted, CONCURRENCY_LIMIT, verifyOneLink),
    sslInfoPromise,
  ]);

  emitProgress(
    'completed',
    extracted.length,
    extracted.length,
    validCount,
    brokenCount,
    restrictedCount,
    false,
  );

  return {
    links,
    totalDetected,
    truncated,
    maxLinksApplied: maxLinks,
    sslInfo,
    securityHeaders,
    diagnostic: responseClassification.warning ?? null,
    discoverySources,
    scanMode,
    pagesCrawled: 1 + subpagesCrawled,
    auditDurationMs: Math.max(45, Math.round(performance.now() - auditStartedAt)),
  };
}

async function probeOnce(targetUrl: string): Promise<{
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  errorDetail: string | null;
}> {
  const validation = validateScanUrl(targetUrl);
  if (!validation.ok || !validation.hostname || !validation.normalizedUrl) {
    return {
      ok: false,
      httpStatus: null,
      latencyMs: 0,
      errorDetail: validation.error || 'URL bloqueada por validación anti-SSRF.',
    };
  }

  if (validation.isDemoSite) {
    const latency = 18 + Math.floor(Math.random() * 14);
    await new Promise((r) => setTimeout(r, latency));
    return { ok: true, httpStatus: 200, latencyMs: latency, errorDetail: null };
  }

  const dnsErr = await verifyDnsNotPrivate(validation.hostname);
  if (dnsErr) {
    return { ok: false, httpStatus: null, latencyMs: 0, errorDetail: dnsErr };
  }

  const start = Date.now();
  try {
    const resp = await fetch(validation.normalizedUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(UPTIME_TIMEOUT_MS),
      headers: BROWSER_PAGE_HEADERS,
    });
    try {
      await resp.body?.cancel();
    } catch {
      // ignore
    }
    const latencyMs = Date.now() - start;
    const ok = resp.status >= 200 && resp.status < 400;
    return {
      ok,
      httpStatus: resp.status,
      latencyMs,
      errorDetail: ok ? null : `El servidor respondió HTTP ${resp.status}`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const msg =
      (err as Error).name === 'TimeoutError'
        ? `Tiempo de espera agotado (> ${UPTIME_TIMEOUT_MS / 1000}s)`
        : ((err as Error).message || 'Error de red al conectar').slice(0, 160);
    return {
      ok: false,
      httpStatus: null,
      latencyMs,
      errorDetail: msg,
    };
  }
}

async function deliverAndRecordIncident(params: {
  owner: DbUser;
  monitorId?: number | null;
  eventType: IncidentEventType;
  severity: 'critical' | 'warning' | 'resolved' | 'info';
  title: string;
  detail: string;
  targetUrl?: string | null;
  downtimeSeconds?: number | null;
  telegramHtml: string;
  allowTelegram: boolean;
}): Promise<{ telegramStatus: 'sent' | 'failed' | 'skipped'; telegramError: string | null }> {
  let telegramStatus: 'sent' | 'failed' | 'skipped' = 'skipped';
  let telegramError: string | null = null;

  if (params.allowTelegram && params.owner.telegramChatId) {
    const botToken = resolveUserBotToken(params.owner.telegramBotTokenEnc);
    const result = await sendTelegramMessage(
      params.owner.telegramChatId,
      params.telegramHtml,
      botToken,
    );
    if (result.ok) {
      telegramStatus = 'sent';
    } else {
      telegramStatus = 'failed';
      telegramError = result.error || 'Error enviando mensaje a Telegram.';
    }
  } else if (params.allowTelegram && !params.owner.telegramChatId) {
    telegramStatus = 'skipped';
    telegramError = 'Cuenta sin Chat ID de Telegram vinculado.';
  }

  await createIncident({
    userId: params.owner.id,
    monitorId: params.monitorId ?? null,
    eventType: params.eventType,
    severity: params.severity,
    title: params.title,
    detail: params.detail,
    targetUrl: params.targetUrl ?? null,
    downtimeSeconds: params.downtimeSeconds ?? null,
    telegramStatus,
    telegramError,
  });

  return { telegramStatus, telegramError };
}

async function runMonitorUptimeCheck(monitor: DbMonitor, owner: DbUser): Promise<DbMonitor> {
  const now = new Date();
  const nextCheckAt = new Date(now.getTime() + monitor.uptimeIntervalMin * 60 * 1000);

  let probe = await probeOnce(monitor.url);
  // Anti-false-positive: confirm failure with a quick second probe
  if (!probe.ok) {
    await new Promise((r) => setTimeout(r, 900));
    const retry = await probeOnce(monitor.url);
    probe = retry;
  }

  const totalChecks = monitor.totalChecks + 1;
  const successfulChecks = monitor.successfulChecks + (probe.ok ? 1 : 0);

  if (probe.ok) {
    const wasDown = monitor.status === 'DOWN';
    const downtimeSeconds =
      wasDown && monitor.downSince
        ? Math.max(1, Math.round((now.getTime() - monitor.downSince.getTime()) / 1000))
        : null;

    const updated =
      (await updateMonitorRuntimeState(monitor.id, {
        status: 'UP',
        consecutiveFailures: 0,
        totalChecks,
        successfulChecks,
        lastHttpStatus: probe.httpStatus,
        lastLatencyMs: probe.latencyMs,
        lastError: null,
        downSince: null,
        lastCheckedAt: now,
        nextCheckAt,
      })) ?? monitor;

    if (wasDown) {
      const html = formatRecoveryMessage({
        name: monitor.name,
        url: monitor.url,
        httpStatus: probe.httpStatus,
        latencyMs: probe.latencyMs,
        downtimeSeconds: downtimeSeconds ?? 0,
      });
      await deliverAndRecordIncident({
        owner,
        monitorId: monitor.id,
        eventType: 'RECOVERY',
        severity: 'resolved',
        title: `Sitio recuperado: ${monitor.name}`,
        detail: `Respondió HTTP ${probe.httpStatus ?? 200} (${probe.latencyMs} ms) tras ${downtimeSeconds ?? 0}s fuera de línea.`,
        targetUrl: monitor.url,
        downtimeSeconds,
        telegramHtml: html,
        allowTelegram: owner.alertOutageRecovery,
      });
      pushLog('monitor-scheduler', 'INFO', `Recuperación detectada en ${monitor.name} (${monitor.url}).`);
    }

    return updated;
  }

  // Probe failed twice -> confirmed outage
  const consecutiveFailures = monitor.consecutiveFailures + 1;
  const alreadyDown = monitor.status === 'DOWN';
  const downSince = monitor.downSince ?? now;
  const cooldownMs = 30 * 60 * 1000;
  const canAlert =
    !alreadyDown ||
    !monitor.lastAlertSentAt ||
    now.getTime() - monitor.lastAlertSentAt.getTime() >= cooldownMs;

  const updated =
    (await updateMonitorRuntimeState(monitor.id, {
      status: 'DOWN',
      consecutiveFailures,
      totalChecks,
      successfulChecks,
      lastHttpStatus: probe.httpStatus,
      lastLatencyMs: probe.latencyMs,
      lastError: probe.errorDetail,
      downSince,
      lastAlertSentAt: canAlert ? now : monitor.lastAlertSentAt,
      lastCheckedAt: now,
      nextCheckAt,
    })) ?? monitor;

  if (canAlert) {
    const html = formatOutageMessage({
      name: monitor.name,
      url: monitor.url,
      httpStatus: probe.httpStatus,
      errorDetail: probe.errorDetail || 'Sitio inalcanzable',
      latencyMs: probe.latencyMs,
    });
    await deliverAndRecordIncident({
      owner,
      monitorId: monitor.id,
      eventType: 'OUTAGE',
      severity: 'critical',
      title: `Caída detectada: ${monitor.name}`,
      detail: probe.errorDetail || 'El sitio no respondió tras doble verificación.',
      targetUrl: monitor.url,
      telegramHtml: html,
      allowTelegram: owner.alertOutageRecovery,
    });
    pushLog('monitor-scheduler', 'WARN', `Caída confirmada en ${monitor.name}: ${probe.errorDetail}`);
  }

  return updated;
}

async function runMonitorFullAudit(
  monitor: DbMonitor,
  owner: DbUser,
): Promise<{ monitor: DbMonitor; scan: ScanRecord | null }> {
  const now = new Date();
  const nextAuditAt = new Date(now.getTime() + monitor.auditIntervalHours * 60 * 60 * 1000);
  const validation = validateScanUrl(monitor.url);

  if (!validation.ok || !validation.normalizedUrl || !validation.hostname) {
    const updated =
      (await updateMonitorRuntimeState(monitor.id, {
        lastError: validation.error || 'URL no permitida para auditoría.',
        lastAuditedAt: now,
        nextAuditAt,
      })) ?? monitor;
    return { monitor: updated, scan: null };
  }

  if (!validation.isDemoSite) {
    const dnsErr = await verifyDnsNotPrivate(validation.hostname);
    if (dnsErr) {
      const updated =
        (await updateMonitorRuntimeState(monitor.id, {
          lastError: dnsErr,
          lastAuditedAt: now,
          nextAuditAt,
        })) ?? monitor;
      return { monitor: updated, scan: null };
    }
  }

  const startMs = Date.now();
  const jobId = crypto.randomUUID();

  try {
    const {
      links,
      totalDetected,
      truncated,
      maxLinksApplied,
      sslInfo,
      securityHeaders,
      discoverySources,
      scanMode: appliedScanMode,
      pagesCrawled,
      auditDurationMs,
    } = await runFullSiteAudit(
      validation.normalizedUrl,
      Boolean(validation.isDemoSite),
      DEFAULT_MAX_LINKS_PER_SCAN,
      'deep',
    );
    const durationMs = auditDurationMs;
    const metrics = {
      ...calculateHealthMetrics(links, sslInfo, securityHeaders, durationMs),
      detected_links: totalDetected,
      max_links_applied: maxLinksApplied,
      links_truncated: truncated,
      discovery_sources: discoverySources,
      scan_mode: appliedScanMode,
      pages_crawled: pagesCrawled,
    };
    const completedAt = new Date().toISOString();

    const scanRecord: ScanRecord = {
      job_id: jobId,
      target_url: validation.normalizedUrl,
      status: 'COMPLETED',
      source: 'worker',
      cache_hit: false,
      worker_id: 'monitor-scheduler',
      metrics,
      security_headers: securityHeaders,
      ssl: sslInfo,
      links,
      error_message: null,
      created_at: now.toISOString(),
      completed_at: completedAt,
    };

    await saveScanToDb(scanRecord, owner.id, monitor.id);

    runtimeMetrics.scansCompleted += 1;
    runtimeMetrics.brokenLinksFoundTotal += metrics.broken_links;
    runtimeMetrics.durationsSeconds.push(durationMs / 1000);
    if (runtimeMetrics.durationsSeconds.length > 200) {
      runtimeMetrics.durationsSeconds.shift();
    }
    runtimeMetrics.latestByTarget.set(validation.normalizedUrl, {
      brokenRatioPct: metrics.broken_ratio_pct,
      healthScore: metrics.health_score,
      sslDaysRemaining: sslInfo.days_remaining,
    });

    const prevBroken = monitor.lastBrokenLinks;
    const derivedStatus =
      monitor.status === 'DOWN'
        ? 'DOWN'
        : metrics.broken_links > 0 || (sslInfo.days_remaining !== null && sslInfo.days_remaining < monitor.sslAlertDays)
          ? 'DEGRADED'
          : 'UP';

    const updated =
      (await updateMonitorRuntimeState(monitor.id, {
        status: derivedStatus,
        lastHealthScore: metrics.health_score,
        lastBrokenLinks: metrics.broken_links,
        lastSslDays: sslInfo.days_remaining,
        lastAuditedAt: now,
        nextAuditAt,
      })) ?? monitor;

    // Alert 1: SSL expiring < monitor.sslAlertDays
    if (
      sslInfo.is_https &&
      sslInfo.days_remaining !== null &&
      sslInfo.days_remaining < monitor.sslAlertDays
    ) {
      const html = formatSslExpiringMessage({
        name: monitor.name,
        url: monitor.url,
        daysRemaining: sslInfo.days_remaining,
        issuer: sslInfo.issuer,
      });
      await deliverAndRecordIncident({
        owner,
        monitorId: monitor.id,
        eventType: 'SSL_EXPIRING',
        severity: 'warning',
        title: `SSL por vencer (${sslInfo.days_remaining} días): ${monitor.name}`,
        detail: `El certificado emitido por ${sslInfo.issuer || 'autoridad desconocida'} vence en ${sslInfo.days_remaining} días (umbral < ${monitor.sslAlertDays} días).`,
        targetUrl: monitor.url,
        telegramHtml: html,
        allowTelegram: owner.alertSslExpiring,
      });
    }

    // Alert 2: New broken links found after audit
    const hasNewBrokenLinks =
      metrics.broken_links > 0 &&
      (prevBroken === null || metrics.broken_links > prevBroken);

    if (hasNewBrokenLinks) {
      const html = formatBrokenLinksMessage({
        name: monitor.name,
        url: monitor.url,
        brokenCount: metrics.broken_links,
        previousBroken: prevBroken,
        totalLinks: metrics.total_links,
        healthScore: metrics.health_score,
      });
      await deliverAndRecordIncident({
        owner,
        monitorId: monitor.id,
        eventType: 'BROKEN_LINKS',
        severity: 'warning',
        title: `Nuevos enlaces rotos (${metrics.broken_links}): ${monitor.name}`,
        detail: `Se detectaron ${metrics.broken_links} enlace(s) roto(s) de ${metrics.total_links} inspeccionados. Índice de salud: ${metrics.health_score}/100.`,
        targetUrl: monitor.url,
        telegramHtml: html,
        allowTelegram: owner.alertBrokenLinks,
      });
    }

    pushLog(
      'monitor-scheduler',
      'INFO',
      `Auditoría completada para ${monitor.name}: salud=${metrics.health_score}/100 rotos=${metrics.broken_links}/${metrics.total_links}.`,
    );

    return { monitor: updated, scan: scanRecord };
  } catch (err) {
    const errMsg = (err as Error).message || 'Error ejecutando auditoría programada.';
    const updated =
      (await updateMonitorRuntimeState(monitor.id, {
        lastError: errMsg,
        lastAuditedAt: now,
        nextAuditAt,
      })) ?? monitor;
    pushLog('monitor-scheduler', 'ERROR', `Error auditando ${monitor.name}: ${errMsg}`);
    return { monitor: updated, scan: null };
  }
}

async function sendDigestForUser(owner: DbUser): Promise<{
  ok: boolean;
  error: string | null;
  monitorCount: number;
  scanCount: number;
}> {
  const [userMonitors, userScans] = await Promise.all([
    listMonitorsByUser(owner.id),
    listScansForUser(owner.id, 15).catch(() => []),
  ]);
  const serialized = userMonitors.map(serializeMonitor);
  const completedScans = userScans.filter((s) => s.status === 'COMPLETED');
  const html = formatHealthDigestMessage(serialized, completedScans);

  const delivery = await deliverAndRecordIncident({
    owner,
    eventType: 'DIGEST',
    severity: 'info',
    title: `Resumen (${serialized.length} monitor${serialized.length === 1 ? '' : 'es'} · ${completedScans.length} escaneo${completedScans.length === 1 ? '' : 's'})`,
    detail: `Monitores UP: ${serialized.filter((m) => m.status === 'UP').length} · DOWN: ${serialized.filter((m) => m.status === 'DOWN').length} · Escaneos recientes: ${completedScans.length}.`,
    telegramHtml: html,
    allowTelegram: true,
  });

  if (delivery.telegramStatus === 'sent') {
    await updateUserTelegramSettings(owner.id, { lastDigestSentAt: new Date() });
  }

  return {
    ok: delivery.telegramStatus === 'sent',
    error: delivery.telegramError,
    monitorCount: serialized.length,
    scanCount: completedScans.length,
  };
}

async function notifyUsersOfWorkerState(workerId: string, status: 'up' | 'down'): Promise<void> {
  try {
    const subscribers = await getUsersSubscribedToWorkerAlerts();
    if (subscribers.length === 0) return;

    const html = formatWorkerAlertMessage(workerId, status);
    await Promise.all(
      subscribers.map((owner) =>
        deliverAndRecordIncident({
          owner,
          eventType: status === 'down' ? 'WORKER_DOWN' : 'WORKER_UP',
          severity: status === 'down' ? 'critical' : 'resolved',
          title:
            status === 'down'
              ? `Worker detenido: ${workerId}`
              : `Worker recuperado: ${workerId}`,
          detail:
            status === 'down'
              ? `${workerId} reportó up == 0 en Prometheus.`
              : `${workerId} retomó operación normal (up == 1).`,
          telegramHtml: html,
          allowTelegram: true,
        }),
      ),
    );
  } catch (err) {
    console.error('Failed notifying users of worker status change:', err);
  }
}

// --- Background Continuous Monitor Scheduler (No startup probe, gentle 60s cadence) ---
let schedulerRunning = false;
let lastScanPruneAt = 0;

async function runSchedulerTick(): Promise<void> {
  if (schedulerRunning) return;
  schedulerRunning = true;
  try {
    if ((await checkPostgresHealth()) !== 'up') {
      return;
    }
    const now = new Date();

    // Daily retention cleanup: prune heavy links JSON on scans older than 30 days
    if (now.getTime() - lastScanPruneAt >= 24 * 60 * 60 * 1000) {
      lastScanPruneAt = now.getTime();
      await pruneOldScanLinks(30);
    }

    // 1. Due uptime checks
    const dueUptime = await getDueUptimeMonitors(now, 8);
    for (const mon of dueUptime) {
      const owner = await getUserById(mon.userId);
      if (owner) {
        await runMonitorUptimeCheck(mon, owner);
      }
    }

    // 2. Due full audits
    const dueAudits = await getDueAuditMonitors(now, 4);
    for (const mon of dueAudits) {
      const owner = await getUserById(mon.userId);
      if (owner) {
        await runMonitorFullAudit(mon, owner);
      }
    }

    // 3. Periodic health digests
    const digestUsers = await getUsersWithDigestEnabled();
    for (const owner of digestUsers) {
      const intervalMs = Math.max(1, owner.digestIntervalHours) * 60 * 60 * 1000;
      const lastSent = owner.lastDigestSentAt ? owner.lastDigestSentAt.getTime() : 0;
      if (now.getTime() - lastSent >= intervalMs) {
        const userMonitors = await listMonitorsByUser(owner.id);
        if (userMonitors.length > 0) {
          await sendDigestForUser(owner);
        }
      }
    }
  } catch (err) {
    if (!isTransientPgError(err)) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`Scheduler tick skipped: ${message}`);
    }
  } finally {
    schedulerRunning = false;
  }
}

async function executeScanJob(
  worker: WorkerReplicaStatus,
  job: {
    jobId: string;
    targetUrl: string;
    isDemoSite: boolean;
    maxLinks: number;
    scanMode: ScanMode;
    userId: number | null;
    monitorId: number | null;
  },
): Promise<void> {
  const record = scansStore.get(job.jobId);
  if (!record) return;

  const startMs = Date.now();
  worker.active_jobs += 1;
  worker.cpu_pct = Number((18 + Math.random() * 14).toFixed(1));
  worker.memory_mb = Math.round(92 + Math.random() * 18);

  record.status = 'RUNNING';
  record.worker_id = worker.id;
  if (job.userId !== null) {
    try {
      await saveScanToDb(record, job.userId, job.monitorId);
    } catch (dbErr) {
      console.error('Could not persist running scan to PostgreSQL:', dbErr);
    }
  }
  pushLog(
    worker.id,
    'INFO',
    `Procesando job_id=${job.jobId.slice(0, 8)} para ${job.targetUrl} (modo=${job.scanMode}, límite=${job.maxLinks})`,
  );

  try {
    const {
      links,
      totalDetected,
      truncated,
      maxLinksApplied,
      sslInfo,
      securityHeaders,
      diagnostic,
      discoverySources,
      scanMode,
      pagesCrawled,
      auditDurationMs,
    } = await runFullSiteAudit(
      job.targetUrl,
      job.isDemoSite,
      job.maxLinks,
      job.scanMode,
      (progress) => {
        record.progress = progress;
      },
    );

    const durationMs = auditDurationMs;
    const metrics = {
      ...calculateHealthMetrics(links, sslInfo, securityHeaders, durationMs),
      detected_links: totalDetected,
      max_links_applied: maxLinksApplied,
      links_truncated: truncated,
      discovery_sources: discoverySources,
      scan_mode: scanMode,
      pages_crawled: pagesCrawled,
    };
    const completedAt = new Date().toISOString();

    record.status = 'COMPLETED';
    record.metrics = metrics;
    record.security_headers = securityHeaders;
    record.ssl = sslInfo;
    record.links = links;
    record.completed_at = completedAt;
    record.error_message = null;
    record.diagnostic = diagnostic;

    cacheStore.set(buildCacheKey(job.targetUrl, job.maxLinks, job.scanMode), {
      expiresAt: Date.now() + CACHE_TTL_MS,
      record: structuredClone(record),
    });

    if (job.userId !== null) {
      try {
        await saveScanToDb(record, job.userId, job.monitorId);
      } catch (dbErr) {
        console.error('Could not persist completed scan to PostgreSQL:', dbErr);
      }
    }

    worker.jobs_processed += 1;
    runtimeMetrics.scansCompleted += 1;
    runtimeMetrics.brokenLinksFoundTotal += metrics.broken_links;
    runtimeMetrics.durationsSeconds.push(durationMs / 1000);
    if (runtimeMetrics.durationsSeconds.length > 200) {
      runtimeMetrics.durationsSeconds.shift();
    }
    runtimeMetrics.latestByTarget.set(job.targetUrl, {
      brokenRatioPct: metrics.broken_ratio_pct,
      healthScore: metrics.health_score,
      sslDaysRemaining: sslInfo.days_remaining,
    });
    runtimeMetrics.recentDurations.unshift({
      job_id: job.jobId,
      target: job.targetUrl,
      duration_ms: durationMs,
      source: 'worker',
      timestamp: completedAt,
    });
    if (runtimeMetrics.recentDurations.length > 15) {
      runtimeMetrics.recentDurations.length = 15;
    }

    pushLog(
      worker.id,
      'INFO',
      `Completado job_id=${job.jobId.slice(0, 8)} score=${metrics.health_score}/100 rotos=${metrics.broken_links}/${metrics.total_links} (${durationMs}ms).`,
    );
  } catch (err) {
    const durationMs = Math.max(20, Date.now() - startMs);
    const targetHostname = (() => {
      try {
        return new URL(job.targetUrl).hostname;
      } catch {
        return job.targetUrl;
      }
    })();
    const diagnostic =
      err instanceof ScanAuditError
        ? err.diagnostic
        : classifyFetchFailure(err, targetHostname, MAIN_PAGE_TIMEOUT_MS);

    record.status = 'FAILED';
    record.diagnostic = diagnostic;
    record.error_message = diagnostic.summary;
    record.metrics.scan_duration_ms = durationMs;
    record.completed_at = new Date().toISOString();
    runtimeMetrics.scansFailed += 1;
    runtimeMetrics.durationsSeconds.push(durationMs / 1000);

    if (job.userId !== null) {
      try {
        await saveScanToDb(record, job.userId, job.monitorId);
      } catch (dbErr) {
        console.error('Could not persist failed scan to PostgreSQL:', dbErr);
      }
    }

    pushLog(worker.id, 'ERROR', `Fallo job_id=${job.jobId.slice(0, 8)}: ${record.error_message}`);
  } finally {
    worker.active_jobs = Math.max(0, worker.active_jobs - 1);
    worker.cpu_pct = worker.status === 'up' ? Number((3.4 + Math.random() * 2.1).toFixed(1)) : 0;
    worker.memory_mb = worker.status === 'up' ? Math.round(74 + Math.random() * 6) : 0;
    processQueue();
  }
}

function processQueue(): void {
  if (jobQueue.length === 0) return;

  const healthyWorkers = workers.filter((w) => w.status === 'up' && w.active_jobs < 4);
  if (healthyWorkers.length === 0) return;

  while (jobQueue.length > 0) {
    const available = workers.filter((w) => w.status === 'up' && w.active_jobs < 4);
    if (available.length === 0) break;
    const worker = available[roundRobinCursor % available.length];
    roundRobinCursor = (roundRobinCursor + 1) % Math.max(1, available.length);
    const nextJob = jobQueue.shift();
    if (!nextJob) break;
    void executeScanJob(worker, nextJob);
  }
}

async function buildAccountSummary(dbUser: DbUser): Promise<UserAccountSummary> {
  const customToken = decryptBotToken(dbUser.telegramBotTokenEnc);
  const effectiveToken = resolveUserBotToken(dbUser.telegramBotTokenEnc);

  const [botUsername, activeCode, stats] = await Promise.all([
    getTelegramBotUsername(effectiveToken, customToken ? dbUser.telegramBotUsername : null),
    getLatestActiveLinkCode(dbUser.id),
    getUserAccountStats(dbUser.id),
  ]);

  const linkUrl =
    activeCode && botUsername
      ? `https://t.me/${botUsername}?start=${activeCode.code}`
      : null;

  return {
    id: dbUser.id,
    uid: dbUser.uid,
    email: dbUser.email,
    display_name: dbUser.displayName,
    photo_url: dbUser.photoUrl,
    created_at: dbUser.createdAt.toISOString(),
    telegram: {
      bot_configured: isTelegramConfigured(effectiveToken),
      uses_custom_bot: Boolean(customToken),
      bot_token_masked: customToken ? maskBotToken(customToken) : null,
      bot_username: botUsername,
      linked: Boolean(dbUser.telegramChatId && dbUser.telegramVerified),
      chat_id: dbUser.telegramChatId,
      username: dbUser.telegramUsername,
      verified: dbUser.telegramVerified,
      active_link_code: activeCode ? activeCode.code : null,
      link_url: linkUrl,
      link_expires_at: activeCode ? activeCode.expiresAt.toISOString() : null,
    },
    preferences: {
      alert_outage_recovery: dbUser.alertOutageRecovery,
      alert_ssl_expiring: dbUser.alertSslExpiring,
      alert_broken_links: dbUser.alertBrokenLinks,
      alert_digest: dbUser.alertDigest,
      alert_worker_down: dbUser.alertWorkerDown,
      digest_interval_hours: dbUser.digestIntervalHours,
    },
    last_digest_sent_at: dbUser.lastDigestSentAt
      ? dbUser.lastDigestSentAt.toISOString()
      : null,
    stats,
  };
}

// --- Utilidades del Bundle Docker (/linkpulse) ---
function listLinkPulseFiles(dir: string, root: string): BundleFileMeta[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: BundleFileMeta[] = [];

  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listLinkPulseFiles(full, root));
    } else if (entry.isFile()) {
      const rel = path.relative(root, full).split(path.sep).join('/');
      const stat = fs.statSync(full);
      const topSegment = rel.includes('/') ? rel.split('/')[0] : 'root';
      files.push({ path: rel, size: stat.size, category: topSegment });
    }
  }

  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function resolveSafeBundleFile(relPath: string): string | null {
  if (!relPath || typeof relPath !== 'string' || relPath.includes('\0')) return null;
  const resolved = path.resolve(LINKPULSE_DIR, relPath);
  if (!resolved.startsWith(LINKPULSE_DIR + path.sep)) return null;
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null;
  return resolved;
}

function buildSelfExtractingShellScript(): string {
  const files = listLinkPulseFiles(LINKPULSE_DIR, LINKPULSE_DIR);
  const lines: string[] = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    'PROJECT_DIR="linkpulse"',
    'echo "Creando proyecto completo $PROJECT_DIR..."',
    'mkdir -p "$PROJECT_DIR"',
    '',
  ];

  for (const file of files) {
    const abs = resolveSafeBundleFile(file.path);
    if (!abs) continue;
    const b64 = fs.readFileSync(abs).toString('base64');
    const dirName = path.posix.dirname(file.path);
    if (dirName && dirName !== '.') {
      lines.push(`mkdir -p "$PROJECT_DIR/${dirName}"`);
    }
    lines.push(`base64 -d <<'EOF_LINKPULSE' > "$PROJECT_DIR/${file.path}"`);
    for (let i = 0; i < b64.length; i += 76) {
      lines.push(b64.slice(i, i + 76));
    }
    lines.push('EOF_LINKPULSE');
    lines.push('');
  }

  lines.push('echo "Proyecto LinkPulse generado en ./$PROJECT_DIR"');
  lines.push('echo "Ejecuta: cd $PROJECT_DIR && cp .env.example .env && docker compose up -d --build --scale scanner-worker=2"');
  return lines.join('\n') + '\n';
}

function buildObservabilitySummary(): ObservabilitySummary {
  purgeExpiredCache();
  const totalCacheRequests = runtimeMetrics.cacheHitsTotal + runtimeMetrics.cacheMissesTotal;
  const cacheHitRatioPct =
    totalCacheRequests > 0
      ? Number(((runtimeMetrics.cacheHitsTotal / totalCacheRequests) * 100).toFixed(1))
      : 0;

  const durationsMs = runtimeMetrics.durationsSeconds.map((s) => s * 1000);
  const p95DurationMs = computeP95(durationsMs);

  let minSslDays: number | null = null;
  let latestBrokenRatio = 0;
  let latestHealthScore: number | null = null;

  for (const item of runtimeMetrics.latestByTarget.values()) {
    latestBrokenRatio = item.brokenRatioPct;
    latestHealthScore = item.healthScore;
    if (item.sslDaysRemaining !== null) {
      minSslDays =
        minSslDays === null
          ? item.sslDaysRemaining
          : Math.min(minSslDays, item.sslDaysRemaining);
    }
  }

  const downWorkers = workers.filter((w) => w.status === 'down');
  const alerts: AlertRuleStatus[] = [
    {
      uid: 'linkpulse_service_down',
      title: 'Disponibilidad de servicio',
      expression: 'up{job=~"api-gateway|scanner-worker|redis_exporter"} < 1',
      state: downWorkers.length > 0 ? 'firing' : 'normal',
      severity: 'critical',
      detail:
        downWorkers.length > 0
          ? `Servicio detenido (${downWorkers.length}). Notificación enviada por Telegram.`
          : 'Todos los servicios operan con normalidad.',
    },
    {
      uid: 'linkpulse_ssl_expiring',
      title: 'Vigencia de certificado SSL',
      expression: 'linkpulse_ssl_days_remaining < 15',
      state: minSslDays !== null && minSslDays < 15 ? 'firing' : 'normal',
      severity: 'warning',
      detail:
        minSslDays === null
          ? 'Escanea un sitio HTTPS para revisar su vigencia.'
          : minSslDays < 15
            ? `Certificado próximo a vencer: restan ${minSslDays} días.`
            : `Vigencia saludable: mínimo ${minSslDays} días restantes.`,
    },
  ];

  const containers = getLiveContainersSnapshot();
  const series =
    containerSeriesHistory.length > 0
      ? [...containerSeriesHistory]
      : [buildTelemetryPoint(containers)];

  return {
    services: containers
      .filter((c) => c.role !== 'worker')
      .map((c) => ({
        name: c.name,
        network: c.network,
        up: c.up,
        cpu_pct: c.cpu_pct,
        memory_mb: c.memory_mb,
      })),
    workers: workers.map((w) => ({ ...w })),
    container_telemetry: {
      source: 'prometheus_metrics',
      prometheus_endpoint: PROMETHEUS_URL || '/metrics',
      grafana_url: GRAFANA_URL,
      scrape_interval_sec: CONTAINER_SCRAPE_INTERVAL_SEC,
      containers,
      series,
    },
    totals: {
      scans_completed: runtimeMetrics.scansCompleted,
      scans_failed: runtimeMetrics.scansFailed,
      broken_links_found: runtimeMetrics.brokenLinksFoundTotal,
      cache_hits: runtimeMetrics.cacheHitsTotal,
      cache_misses: runtimeMetrics.cacheMissesTotal,
      cache_hit_ratio_pct: cacheHitRatioPct,
      queue_depth: jobQueue.length,
      cache_keys: cacheStore.size,
      p95_duration_ms: p95DurationMs,
      min_ssl_days_remaining: minSslDays,
      latest_broken_ratio_pct: latestBrokenRatio,
      latest_health_score: latestHealthScore,
    },
    recent_durations_ms: [...runtimeMetrics.recentDurations],
    alerts,
    logs: [...eventLogs],
  };
}

const execFileAsync = promisify(execFile);

function parseMemToMb(raw: string): number {
  const m = raw.trim().match(/^([\d.]+)\s*(B|KiB|KB|MiB|MB|GiB|GB)/i);
  if (!m) return 0;
  const val = Number(m[1]);
  if (!Number.isFinite(val)) return 0;
  const unit = m[2].toLowerCase();
  if (unit === 'gib' || unit === 'gb') return Math.round(val * 1024);
  if (unit === 'kib' || unit === 'kb') return Math.max(1, Math.round(val / 1024));
  if (unit === 'b') return 0;
  return Math.round(val);
}

async function getRealDockerStats(): Promise<Map<string, DockerContainerStat>> {
  const now = Date.now();
  if (now - cachedDockerStatsAt < 4_500 && cachedDockerStats.size > 0) {
    return cachedDockerStats;
  }
  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['stats', '--no-stream', '--format', '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}'],
      { timeout: 3_500 },
    );
    const next = new Map<string, DockerContainerStat>();
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const [rawName, rawCpu, rawMem] = line.split('|');
      if (!rawName) continue;
      const shortName = rawName.replace(/^docker-/, '').replace(/-\d+$/, (m) =>
        rawName.includes('scanner-worker') ? m : '',
      );
      const cpuPct = Number((rawCpu || '0').replace('%', '').trim()) || 0;
      const usedPart = (rawMem || '').split('/')[0] || '0MiB';
      const memoryMb = parseMemToMb(usedPart);
      next.set(shortName, {
        name: shortName,
        cpuPct: Number(cpuPct.toFixed(1)),
        memoryMb,
        up: 1,
      });
    }
    cachedDockerStats = next;
    cachedDockerStatsAt = Date.now();
  } catch {
    // Keep last known stats if docker CLI is unavailable
  }
  return cachedDockerStats;
}

async function enrichSummaryWithExternalPrometheus(
  summary: ObservabilitySummary,
): Promise<ObservabilitySummary> {
  const [dockerStats, promResults] = await Promise.all([
    getRealDockerStats(),
    (async () => {
      if (!PROMETHEUS_URL) return null;
      try {
        const queryProm = async (promql: string): Promise<Map<string, number>> => {
          const url = `${PROMETHEUS_URL}/api/v1/query?query=${encodeURIComponent(promql)}`;
          const resp = await fetch(url, { signal: AbortSignal.timeout(1500) });
          if (!resp.ok) return new Map();
          const json = (await resp.json()) as {
            data?: { result?: Array<{ metric?: Record<string, string>; value?: [number, string] }> };
          };
          const out = new Map<string, number>();
          for (const item of json.data?.result ?? []) {
            const key = item.metric?.container || item.metric?.job || item.metric?.instance;
            const val = Number(item.value?.[1]);
            if (key && Number.isFinite(val)) out.set(key, val);
          }
          return out;
        };
        const [upMap, promUpMap] = await Promise.all([
          queryProm('container_up'),
          queryProm('up'),
        ]);
        return { upMap, promUpMap };
      } catch {
        return null;
      }
    })(),
  ]);

  const upMap = promResults?.upMap ?? new Map<string, number>();
  const promUpMap = promResults?.promUpMap ?? new Map<string, number>();

  const realWorkerStats = Array.from(dockerStats.values()).filter((d) =>
    d.name.startsWith('scanner-worker'),
  );
  const nonWorkerContainers = summary.container_telemetry.containers.filter(
    (c) => c.role !== 'worker',
  );
  const workerContainers: ContainerMetricStatus[] =
    realWorkerStats.length > 0
      ? realWorkerStats.map((d) => ({
          name: d.name,
          role: 'worker',
          network: 'public_net + internal_net',
          up: d.up,
          cpu_pct: d.cpuPct,
          memory_mb: d.memoryMb,
          memory_limit_mb: 256,
        }))
      : summary.container_telemetry.containers.filter((c) => c.role === 'worker');

  const updatedContainers = [...nonWorkerContainers, ...workerContainers].map((c) => {
    const dockerMatch = dockerStats.get(c.name);
    const promKey = c.name.startsWith('scanner-worker')
      ? 'scanner-worker'
      : c.name;

    const isUp = dockerMatch
      ? dockerMatch.up
      : upMap.has(c.name)
        ? upMap.get(c.name)! >= 1
          ? 1
          : 0
        : promUpMap.has(promKey)
          ? promUpMap.get(promKey)! >= 1
            ? 1
            : 0
          : c.up;

    return {
      ...c,
      up: isUp as 0 | 1,
      cpu_pct: dockerMatch ? dockerMatch.cpuPct : c.cpu_pct,
      memory_mb: dockerMatch ? dockerMatch.memoryMb : c.memory_mb,
    };
  });

  const activeScanCount = Array.from(scansStore.values()).filter(
    (s) => s.status === 'PENDING' || s.status === 'RUNNING',
  ).length;

  const updatedWorkers: WorkerReplicaStatus[] =
    realWorkerStats.length > 0
      ? realWorkerStats.map((d, idx) => ({
          id: d.name,
          status: d.up === 1 ? 'up' : 'down',
          jobs_processed: idx === 0 ? runtimeMetrics.scansCompleted : 0,
          active_jobs: idx === 0 ? activeScanCount : 0,
          cpu_pct: d.cpuPct,
          memory_mb: d.memoryMb,
        }))
      : summary.workers;

  const latestPoint = buildTelemetryPoint(updatedContainers);
  const series =
    summary.container_telemetry.series.length > 0
      ? [...summary.container_telemetry.series.slice(0, -1), latestPoint]
      : [latestPoint];

  return {
    ...summary,
    workers: updatedWorkers,
    container_telemetry: {
      ...summary.container_telemetry,
      source: promResults || dockerStats.size > 0 ? 'prometheus_api' : summary.container_telemetry.source,
      containers: updatedContainers,
      series,
    },
  };
}

function parsePositiveIntId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // =========================================================================
  // AUTENTICACIÓN POR CORREO Y CONTRASEÑA (PostgreSQL + scrypt + Bearer)
  // =========================================================================
  app.post('/api/auth/register', async (req, res) => {
    try {
      const clientKey = `reg:${req.ip || 'unknown'}`;
      if (!checkAuthRateLimit(clientKey, 15, 15 * 60 * 1000)) {
        res.status(429).json({
          detail: 'Demasiados intentos de registro. Espera unos minutos antes de reintentar.',
        });
        return;
      }

      const displayName = validateDisplayName(req.body?.display_name);
      if (!displayName) {
        res.status(400).json({
          detail: 'Ingresa tu nombre completo (entre 2 y 80 caracteres).',
        });
        return;
      }

      const email = normalizeAndValidateEmail(req.body?.email);
      if (!email) {
        res.status(400).json({
          detail: 'Ingresa una dirección de correo electrónico válida.',
        });
        return;
      }

      const passCheck = validatePasswordStrength(req.body?.password);
      if (!passCheck.ok) {
        res.status(400).json({ detail: passCheck.error });
        return;
      }

      const existing = await getUserByEmail(email);
      if (existing) {
        res.status(409).json({
          detail: 'Ya existe una cuenta registrada con este correo electrónico. Inicia sesión.',
        });
        return;
      }

      const passwordHash = await hashPassword(passCheck.password);
      const dbUser = await createLocalUser({ email, displayName, passwordHash });
      const token = signSessionToken(dbUser.id, dbUser.uid);
      const account = await buildAccountSummary(dbUser);

      pushLog('api-gateway', 'INFO', `Nueva cuenta registrada con correo para user_id=${dbUser.id}.`);
      res.status(201).json({ token, account });
    } catch (error) {
      console.error('POST /api/auth/register failed:', error);
      res.status(500).json({ detail: 'No se pudo completar el registro. Inténtalo nuevamente.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const email = normalizeAndValidateEmail(req.body?.email);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const clientKey = `login:${req.ip || 'unknown'}:${email || 'invalid'}`;
      if (!checkAuthRateLimit(clientKey, 20, 15 * 60 * 1000)) {
        res.status(429).json({
          detail: 'Demasiados intentos fallidos. Espera unos minutos antes de intentar de nuevo.',
        });
        return;
      }

      if (!email || !password || password.length > 128) {
        res.status(400).json({ detail: 'Ingresa tu correo electrónico y contraseña.' });
        return;
      }

      const dbUser = await getUserByEmail(email);
      if (!dbUser || !dbUser.passwordHash) {
        res.status(401).json({
          detail: 'Correo electrónico o contraseña incorrectos.',
        });
        return;
      }

      const valid = await verifyPassword(password, dbUser.passwordHash);
      if (!valid) {
        res.status(401).json({
          detail: 'Correo electrónico o contraseña incorrectos.',
        });
        return;
      }

      const token = signSessionToken(dbUser.id, dbUser.uid);
      const account = await buildAccountSummary(dbUser);
      res.json({ token, account });
    } catch (error) {
      console.error('POST /api/auth/login failed:', error);
      res.status(500).json({ detail: 'No se pudo iniciar sesión. Inténtalo nuevamente.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token) {
        revokeSessionToken(token);
      }
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // CUENTA Y TELEGRAM (PostgreSQL + Telegram Bot API)
  // =========================================================================
  app.get('/api/account/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const summary = await buildAccountSummary(req.dbUser!);
      res.json(summary);
    } catch (error) {
      console.error('GET /api/account/me failed:', error);
      res.status(500).json({ detail: 'No se pudo cargar tu perfil de cuenta.' });
    }
  });

  app.patch('/api/account/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rawName = typeof req.body?.display_name === 'string' ? req.body.display_name : '';
      const cleanedName = rawName.replace(/[\u0000-\u001F\u007F]/g, '').trim();
      if (cleanedName.length < 2 || cleanedName.length > 80) {
        res.status(400).json({
          detail: 'El nombre visible debe tener entre 2 y 80 caracteres.',
        });
        return;
      }

      const updated = await updateUserProfile(req.dbUser!.id, cleanedName);
      if (!updated) {
        res.status(404).json({ detail: 'Cuenta no encontrada.' });
        return;
      }
      res.json(await buildAccountSummary(updated));
    } catch (error) {
      console.error('PATCH /api/account/profile failed:', error);
      res.status(500).json({ detail: 'No se pudo actualizar tu perfil.' });
    }
  });

  app.patch('/api/account/telegram', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const patch: Parameters<typeof updateUserTelegramSettings>[1] = {};

      if (typeof body.chat_id === 'string') {
        const cleaned = body.chat_id.trim();
        if (cleaned.length > 0 && !/^-?\d{4,20}$/.test(cleaned)) {
          res.status(400).json({
            detail: 'El Chat ID debe contener solo dígitos (y un signo "-" opcional para grupos).',
          });
          return;
        }
        patch.telegramChatId = cleaned.length > 0 ? cleaned : null;
        patch.telegramVerified = cleaned.length > 0;
        if (cleaned.length === 0) {
          patch.telegramUsername = null;
        }
      }

      if (typeof body.alert_outage_recovery === 'boolean') {
        patch.alertOutageRecovery = body.alert_outage_recovery;
      }
      if (typeof body.alert_ssl_expiring === 'boolean') {
        patch.alertSslExpiring = body.alert_ssl_expiring;
      }
      if (typeof body.alert_broken_links === 'boolean') {
        patch.alertBrokenLinks = body.alert_broken_links;
      }
      if (typeof body.alert_digest === 'boolean') {
        patch.alertDigest = body.alert_digest;
      }
      if (typeof body.alert_worker_down === 'boolean') {
        patch.alertWorkerDown = body.alert_worker_down;
      }
      if (typeof body.digest_interval_hours === 'number') {
        const hrs = Math.round(body.digest_interval_hours);
        if (hrs < 1 || hrs > 168) {
          res.status(400).json({ detail: 'El intervalo del resumen debe estar entre 1 y 168 horas.' });
          return;
        }
        patch.digestIntervalHours = hrs;
      }

      const updated = await updateUserTelegramSettings(req.dbUser!.id, patch);
      if (!updated) {
        res.status(404).json({ detail: 'Cuenta no encontrada.' });
        return;
      }
      res.json(await buildAccountSummary(updated));
    } catch (error) {
      console.error('PATCH /api/account/telegram failed:', error);
      res.status(500).json({ detail: 'No se pudo actualizar la configuración de Telegram.' });
    }
  });

  app.delete('/api/account/telegram', requireAuth, async (req: AuthRequest, res) => {
    try {
      const updated = await updateUserTelegramSettings(req.dbUser!.id, {
        telegramChatId: null,
        telegramUsername: null,
        telegramVerified: false,
      });
      if (!updated) {
        res.status(404).json({ detail: 'Cuenta no encontrada.' });
        return;
      }
      res.json(await buildAccountSummary(updated));
    } catch (error) {
      console.error('DELETE /api/account/telegram failed:', error);
      res.status(500).json({ detail: 'No se pudo desvincular la cuenta de Telegram.' });
    }
  });

  app.put('/api/account/telegram/bot-token', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rawToken = typeof req.body?.bot_token === 'string' ? req.body.bot_token.trim() : '';
      if (!rawToken) {
        res.status(400).json({ detail: 'Ingresa el token de tu bot obtenido desde @BotFather.' });
        return;
      }

      const verification = await verifyTelegramBotToken(rawToken);
      if (!verification.ok) {
        res.status(400).json({
          detail: verification.error || 'No se pudo validar el token del bot con Telegram.',
        });
        return;
      }

      const encrypted = encryptBotToken(rawToken);
      const updated = await updateUserTelegramSettings(req.dbUser!.id, {
        telegramBotTokenEnc: encrypted,
        telegramBotUsername: verification.username ?? null,
      });

      if (!updated) {
        res.status(404).json({ detail: 'Cuenta no encontrada.' });
        return;
      }

      pushLog(
        'telegram-bot',
        'INFO',
        `Cuenta ${updated.email} configuró su bot propio (@${verification.username || 'bot'}).`,
      );
      res.json(await buildAccountSummary(updated));
    } catch (error) {
      console.error('PUT /api/account/telegram/bot-token failed:', error);
      res.status(500).json({ detail: 'No se pudo guardar el token del bot.' });
    }
  });

  app.delete('/api/account/telegram/bot-token', requireAuth, async (req: AuthRequest, res) => {
    try {
      const updated = await updateUserTelegramSettings(req.dbUser!.id, {
        telegramBotTokenEnc: null,
        telegramBotUsername: null,
      });
      if (!updated) {
        res.status(404).json({ detail: 'Cuenta no encontrada.' });
        return;
      }
      res.json(await buildAccountSummary(updated));
    } catch (error) {
      console.error('DELETE /api/account/telegram/bot-token failed:', error);
      res.status(500).json({ detail: 'No se pudo eliminar el token del bot.' });
    }
  });

  app.post('/api/account/telegram/verify-bot', requireAuth, async (req: AuthRequest, res) => {
    try {
      const providedToken =
        typeof req.body?.bot_token === 'string' && req.body.bot_token.trim().length > 0
          ? req.body.bot_token.trim()
          : null;
      const targetToken = providedToken ?? resolveUserBotToken(req.dbUser!.telegramBotTokenEnc);

      if (!targetToken) {
        res.status(400).json({
          detail: 'Ingresa el token de tu bot de @BotFather para probar la conexión.',
        });
        return;
      }

      const verification = await verifyTelegramBotToken(targetToken);
      if (!verification.ok) {
        res.status(400).json({
          ok: false,
          detail: verification.error || 'No se pudo conectar con el bot en Telegram.',
          recent_chats: [],
        });
        return;
      }

      const { chats, warning } = await fetchRecentTelegramChats(targetToken);
      const botUsername = verification.username ?? null;

      res.json({
        ok: true,
        bot: {
          id: verification.botId ?? null,
          first_name: verification.firstName ?? null,
          username: botUsername,
          bot_url: botUsername ? `https://t.me/${botUsername}` : null,
          can_join_groups: Boolean(verification.canJoinGroups),
        },
        recent_chats: chats,
        updates_warning: warning ?? null,
      });
    } catch (error) {
      console.error('POST /api/account/telegram/verify-bot failed:', error);
      res.status(500).json({
        ok: false,
        detail: 'Error al probar la conexión con el bot de Telegram.',
        recent_chats: [],
      });
    }
  });

  app.post('/api/account/telegram/detect-chat', requireAuth, async (req: AuthRequest, res) => {
    try {
      const providedToken =
        typeof req.body?.bot_token === 'string' && req.body.bot_token.trim().length > 0
          ? req.body.bot_token.trim()
          : null;
      const targetToken = providedToken ?? resolveUserBotToken(req.dbUser!.telegramBotTokenEnc);

      if (!targetToken) {
        res.status(400).json({
          detail: 'Ingresa o guarda primero el token de tu bot en el Paso 1.',
        });
        return;
      }

      const [verification, updates] = await Promise.all([
        verifyTelegramBotToken(targetToken),
        fetchRecentTelegramChats(targetToken),
      ]);

      if (!verification.ok) {
        res.status(400).json({
          ok: false,
          detail: verification.error || 'El token del bot no respondió correctamente.',
          recent_chats: [],
        });
        return;
      }

      const botUsername = verification.username ?? null;
      res.json({
        ok: true,
        bot: {
          id: verification.botId ?? null,
          first_name: verification.firstName ?? null,
          username: botUsername,
          bot_url: botUsername ? `https://t.me/${botUsername}` : null,
          can_join_groups: Boolean(verification.canJoinGroups),
        },
        recent_chats: updates.chats,
        updates_warning: updates.warning ?? null,
      });
    } catch (error) {
      console.error('POST /api/account/telegram/detect-chat failed:', error);
      res.status(500).json({
        ok: false,
        detail: 'No se pudieron consultar los chats recientes del bot.',
        recent_chats: [],
      });
    }
  });

  app.post('/api/account/telegram/link-code', requireAuth, async (req: AuthRequest, res) => {
    try {
      const code = `lp_${crypto.randomBytes(12).toString('hex')}`;
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      await createTelegramLinkCode(req.dbUser!.id, code, expiresAt);

      const userToken = resolveUserBotToken(req.dbUser!.telegramBotTokenEnc);
      const botUsername = await getTelegramBotUsername(
        userToken,
        req.dbUser!.telegramBotTokenEnc ? req.dbUser!.telegramBotUsername : null,
      );
      const linkUrl = botUsername ? `https://t.me/${botUsername}?start=${code}` : null;

      res.status(201).json({
        code,
        bot_configured: isTelegramConfigured(userToken),
        bot_username: botUsername,
        link_url: linkUrl,
        expires_at: expiresAt.toISOString(),
      });
    } catch (error) {
      console.error('POST /api/account/telegram/link-code failed:', error);
      res.status(500).json({ detail: 'No se pudo generar el código de vinculación.' });
    }
  });

  app.post('/api/account/telegram/check-link', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userToken = resolveUserBotToken(req.dbUser!.telegramBotTokenEnc);
      if (isTelegramConfigured(userToken)) {
        const startCommands = await pollTelegramStartUpdates(userToken);
        for (const cmd of startCommands) {
          const linkedUser = await consumeTelegramLinkCode(cmd.code, cmd.chatId, cmd.username);
          if (linkedUser) {
            const linkedToken = resolveUserBotToken(linkedUser.telegramBotTokenEnc);
            await sendTelegramMessage(
              cmd.chatId,
              `<b>LinkPulse vinculado correctamente</b>\nCuenta: <code>${escapeTelegramHtml(linkedUser.email)}</code>\nYa recibirás alertas automáticas de caídas, SSL, enlaces rotos y resúmenes aquí.`,
              linkedToken,
            );
            pushLog('telegram-bot', 'INFO', `Cuenta ${linkedUser.email} vinculada con chat_id=${cmd.chatId}.`);
          }
        }
      }

      const freshUser = (await getUserById(req.dbUser!.id)) ?? req.dbUser!;
      res.json(await buildAccountSummary(freshUser));
    } catch (error) {
      console.error('POST /api/account/telegram/check-link failed:', error);
      res.status(500).json({ detail: 'No se pudo verificar la vinculación con Telegram.' });
    }
  });

  app.post('/api/account/telegram/test', requireAuth, async (req: AuthRequest, res) => {
    try {
      const overrideChatId =
        typeof req.body?.chat_id === 'string' && req.body.chat_id.trim().length > 0
          ? req.body.chat_id.trim()
          : null;
      const targetChatId = overrideChatId || req.dbUser!.telegramChatId;

      if (!targetChatId) {
        res.status(400).json({ detail: 'Vincula tu Telegram o ingresa un Chat ID primero.' });
        return;
      }

      if (!/^-?\d{4,20}$/.test(targetChatId)) {
        res.status(400).json({ detail: 'Formato de Chat ID inválido.' });
        return;
      }

      const testHtml = [
        `<b>[PRUEBA DE CONEXIÓN] LinkPulse</b>`,
        `Cuenta: <code>${escapeTelegramHtml(req.dbUser!.email)}</code>`,
        `Tu canal de Telegram está operativo para recibir alertas de caídas, SSL, enlaces rotos y resúmenes.`,
      ].join('\n');

      const userToken = resolveUserBotToken(req.dbUser!.telegramBotTokenEnc);
      const result = await sendTelegramMessage(targetChatId, testHtml, userToken);

      await createIncident({
        userId: req.dbUser!.id,
        eventType: 'TEST',
        severity: 'info',
        title: 'Prueba de notificación Telegram',
        detail: result.ok
          ? `Mensaje de prueba entregado al chat ${targetChatId}.`
          : `Fallo al enviar prueba al chat ${targetChatId}: ${result.error}`,
        telegramStatus: result.ok ? 'sent' : 'failed',
        telegramError: result.ok ? null : (result.error ?? null),
      });

      if (result.ok && overrideChatId) {
        await updateUserTelegramSettings(req.dbUser!.id, {
          telegramChatId: overrideChatId,
          telegramVerified: true,
        });
      }

      if (!result.ok) {
        res.status(502).json({ detail: result.error || 'No se pudo entregar el mensaje de prueba.' });
        return;
      }

      const fresh = (await getUserById(req.dbUser!.id)) ?? req.dbUser!;
      res.json({ ok: true, account: await buildAccountSummary(fresh) });
    } catch (error) {
      console.error('POST /api/account/telegram/test failed:', error);
      res.status(500).json({ detail: 'Error enviando la prueba de Telegram.' });
    }
  });

  app.post('/api/account/telegram/digest', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!req.dbUser!.telegramChatId) {
        res.status(400).json({ detail: 'Vincula un Chat ID de Telegram antes de enviar el resumen.' });
        return;
      }
      const result = await sendDigestForUser(req.dbUser!);
      if (!result.ok) {
        res.status(502).json({ detail: result.error || 'No se pudo enviar el resumen a Telegram.' });
        return;
      }
      res.json({
        ok: true,
        monitors_included: result.monitorCount,
        scans_included: result.scanCount,
      });
    } catch (error) {
      console.error('POST /api/account/telegram/digest failed:', error);
      res.status(500).json({ detail: 'Error generando el resumen periódico.' });
    }
  });

  app.post('/api/telegram/webhook', async (req, res) => {
    try {
      const expectedSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
      if (expectedSecret) {
        const provided = req.header('X-Telegram-Bot-Api-Secret-Token') || '';
        const a = Buffer.from(provided);
        const b = Buffer.from(expectedSecret);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          res.status(403).json({ detail: 'Secret token inválido.' });
          return;
        }
      }

      const cmd = extractStartCommandFromUpdate(req.body);
      if (cmd) {
        const linkedUser = await consumeTelegramLinkCode(cmd.code, cmd.chatId, cmd.username);
        if (linkedUser) {
          const linkedToken = resolveUserBotToken(linkedUser.telegramBotTokenEnc);
          await sendTelegramMessage(
            cmd.chatId,
            `<b>LinkPulse vinculado correctamente</b>\nCuenta: <code>${escapeTelegramHtml(linkedUser.email)}</code>\nYa recibirás alertas automáticas en este chat.`,
            linkedToken,
          );
          pushLog('telegram-bot', 'INFO', `Webhook /start vinculó a ${linkedUser.email}.`);
        }
      }

      res.json({ ok: true });
    } catch (error) {
      console.error('POST /api/telegram/webhook failed:', error);
      res.status(500).json({ detail: 'Error procesando webhook de Telegram.' });
    }
  });

  // =========================================================================
  // MONITORES CONTINUOS E INCIDENTES (PostgreSQL)
  // =========================================================================
  app.get('/api/monitors', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rows = await listMonitorsByUser(req.dbUser!.id);
      res.json({ monitors: rows.map(serializeMonitor) });
    } catch (error) {
      console.error('GET /api/monitors failed:', error);
      res.status(500).json({ detail: 'No se pudieron cargar tus sitios monitoreados.' });
    }
  });

  app.post('/api/monitors', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const uptimeIntervalMin = Number(req.body?.uptime_interval_min ?? 5);
      const auditIntervalHours = Number(req.body?.audit_interval_hours ?? 6);
      const sslAlertDays = Number(req.body?.ssl_alert_days ?? 15);
      const isPaused = Boolean(req.body?.is_paused ?? false);

      const validation = validateScanUrl(rawUrl);
      if (!validation.ok || !validation.normalizedUrl || !validation.hostname) {
        res.status(400).json({ detail: validation.error || 'URL inválida.' });
        return;
      }

      if (!validation.isDemoSite) {
        const dnsErr = await verifyDnsNotPrivate(validation.hostname);
        if (dnsErr) {
          res.status(400).json({ detail: dnsErr });
          return;
        }
      }

      if (!Number.isInteger(uptimeIntervalMin) || uptimeIntervalMin < 1 || uptimeIntervalMin > 15) {
        res.status(400).json({ detail: 'La frecuencia de detección de caídas debe estar entre 1 y 15 minutos.' });
        return;
      }

      if (!Number.isInteger(auditIntervalHours) || auditIntervalHours < 1 || auditIntervalHours > 24) {
        res.status(400).json({ detail: 'La frecuencia de auditorías continuas debe estar entre 1 y 24 horas.' });
        return;
      }

      if (!Number.isInteger(sslAlertDays) || sslAlertDays < 1 || sslAlertDays > 90) {
        res.status(400).json({ detail: 'El umbral de alerta SSL debe estar entre 1 y 90 días.' });
        return;
      }

      const displayName = (rawName || validation.hostname).slice(0, 80);

      const created = await createMonitor(req.dbUser!.id, {
        name: displayName,
        url: validation.normalizedUrl,
        uptimeIntervalMin,
        auditIntervalHours,
        sslAlertDays,
        isPaused,
      });

      let finalMonitor = created;
      if (!isPaused) {
        finalMonitor = await runMonitorUptimeCheck(created, req.dbUser!);
      }

      res.status(201).json({ monitor: serializeMonitor(finalMonitor) });
    } catch (error) {
      console.error('POST /api/monitors failed:', error);
      res.status(500).json({ detail: 'No se pudo registrar el monitor.' });
    }
  });

  app.patch('/api/monitors/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const monitorId = parsePositiveIntId(req.params.id);
      if (!monitorId) {
        res.status(400).json({ detail: 'Identificador de monitor inválido.' });
        return;
      }

      const existing = await getMonitorByIdForUser(monitorId, req.dbUser!.id);
      if (!existing) {
        res.status(404).json({ detail: 'Monitor no encontrado.' });
        return;
      }

      const patch: Parameters<typeof updateMonitorForUser>[2] = {};

      if (typeof req.body?.name === 'string') {
        const trimmed = req.body.name.trim();
        if (!trimmed) {
          res.status(400).json({ detail: 'El nombre del sitio no puede estar vacío.' });
          return;
        }
        patch.name = trimmed.slice(0, 80);
      }

      if (typeof req.body?.url === 'string') {
        const validation = validateScanUrl(req.body.url);
        if (!validation.ok || !validation.normalizedUrl || !validation.hostname) {
          res.status(400).json({ detail: validation.error || 'URL inválida.' });
          return;
        }
        if (!validation.isDemoSite) {
          const dnsErr = await verifyDnsNotPrivate(validation.hostname);
          if (dnsErr) {
            res.status(400).json({ detail: dnsErr });
            return;
          }
        }
        patch.url = validation.normalizedUrl;
      }

      if (req.body?.uptime_interval_min !== undefined) {
        const val = Number(req.body.uptime_interval_min);
        if (!Number.isInteger(val) || val < 1 || val > 15) {
          res.status(400).json({ detail: 'El intervalo de caídas debe ser entre 1 y 15 minutos.' });
          return;
        }
        patch.uptimeIntervalMin = val;
        patch.nextCheckAt = new Date(Date.now() + val * 60 * 1000);
      }

      if (req.body?.audit_interval_hours !== undefined) {
        const val = Number(req.body.audit_interval_hours);
        if (!Number.isInteger(val) || val < 1 || val > 24) {
          res.status(400).json({ detail: 'El intervalo de auditoría debe ser entre 1 y 24 horas.' });
          return;
        }
        patch.auditIntervalHours = val;
        patch.nextAuditAt = new Date(Date.now() + val * 60 * 60 * 1000);
      }

      if (req.body?.ssl_alert_days !== undefined) {
        const val = Number(req.body.ssl_alert_days);
        if (!Number.isInteger(val) || val < 1 || val > 90) {
          res.status(400).json({ detail: 'El umbral SSL debe estar entre 1 y 90 días.' });
          return;
        }
        patch.sslAlertDays = val;
      }

      if (typeof req.body?.is_paused === 'boolean') {
        patch.isPaused = req.body.is_paused;
        patch.status = req.body.is_paused
          ? 'PAUSED'
          : existing.status === 'PAUSED'
            ? 'UNKNOWN'
            : existing.status;
        if (!req.body.is_paused) {
          patch.nextCheckAt = new Date();
        }
      }

      const updated = await updateMonitorForUser(monitorId, req.dbUser!.id, patch);
      if (!updated) {
        res.status(404).json({ detail: 'Monitor no encontrado.' });
        return;
      }
      res.json({ monitor: serializeMonitor(updated) });
    } catch (error) {
      console.error('PATCH /api/monitors/:id failed:', error);
      res.status(500).json({ detail: 'No se pudo actualizar el monitor.' });
    }
  });

  app.delete('/api/monitors/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const monitorId = parsePositiveIntId(req.params.id);
      if (!monitorId) {
        res.status(400).json({ detail: 'Identificador de monitor inválido.' });
        return;
      }
      const deleted = await deleteMonitorForUser(monitorId, req.dbUser!.id);
      if (!deleted) {
        res.status(404).json({ detail: 'Monitor no encontrado.' });
        return;
      }
      res.json({ deleted: true });
    } catch (error) {
      console.error('DELETE /api/monitors/:id failed:', error);
      res.status(500).json({ detail: 'No se pudo eliminar el monitor.' });
    }
  });

  app.post('/api/monitors/:id/check', requireAuth, async (req: AuthRequest, res) => {
    try {
      const monitorId = parsePositiveIntId(req.params.id);
      if (!monitorId) {
        res.status(400).json({ detail: 'Identificador de monitor inválido.' });
        return;
      }
      const existing = await getMonitorByIdForUser(monitorId, req.dbUser!.id);
      if (!existing) {
        res.status(404).json({ detail: 'Monitor no encontrado.' });
        return;
      }
      const updated = await runMonitorUptimeCheck(existing, req.dbUser!);
      res.json({ monitor: serializeMonitor(updated) });
    } catch (error) {
      console.error('POST /api/monitors/:id/check failed:', error);
      res.status(500).json({ detail: 'No se pudo ejecutar la verificación de disponibilidad.' });
    }
  });

  app.post('/api/monitors/:id/audit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const monitorId = parsePositiveIntId(req.params.id);
      if (!monitorId) {
        res.status(400).json({ detail: 'Identificador de monitor inválido.' });
        return;
      }
      const existing = await getMonitorByIdForUser(monitorId, req.dbUser!.id);
      if (!existing) {
        res.status(404).json({ detail: 'Monitor no encontrado.' });
        return;
      }
      const { monitor, scan } = await runMonitorFullAudit(existing, req.dbUser!);
      res.json({ monitor: serializeMonitor(monitor), scan });
    } catch (error) {
      console.error('POST /api/monitors/:id/audit failed:', error);
      res.status(500).json({ detail: 'No se pudo ejecutar la auditoría completa.' });
    }
  });

  app.get('/api/incidents', requireAuth, async (req: AuthRequest, res) => {
    try {
      const items = await listIncidentsForUser(req.dbUser!.id, 40);
      res.json({ incidents: items });
    } catch (error) {
      console.error('GET /api/incidents failed:', error);
      res.status(500).json({ detail: 'No se pudo cargar el historial de incidentes.' });
    }
  });

  // =========================================================================
  // API ESCÁNER LINKPULSE (Persistencia PostgreSQL para usuarios autenticados)
  // =========================================================================
  app.post('/api/scans', optionalAuth, async (req: AuthRequest, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const validation = validateScanUrl(rawUrl);

    if (!validation.ok || !validation.normalizedUrl || !validation.hostname) {
      const detail = validation.error || 'URL inválida.';
      pushLog('api-gateway', 'WARN', `Solicitud rechazada (anti-SSRF/validación): ${detail}`);
      res.status(400).json({ detail, diagnostic: classifyPreflightRejection(detail) });
      return;
    }

    if (!validation.isDemoSite) {
      const dnsError = await verifyDnsNotPrivate(validation.hostname);
      if (dnsError) {
        pushLog('api-gateway', 'WARN', `Bloqueo DNS anti-SSRF: ${dnsError}`);
        res.status(400).json({ detail: dnsError, diagnostic: classifyPreflightRejection(dnsError) });
        return;
      }
    }

    const userId = req.dbUser?.id ?? null;
    const maxLinks = normalizeMaxLinks(req.body?.max_links, userId !== null);
    const scanMode = normalizeScanMode(req.body?.scan_mode);

    purgeExpiredCache();
    const cacheKey = buildCacheKey(validation.normalizedUrl, maxLinks, scanMode);
    const redisCacheKey = buildRedisCacheKey(validation.normalizedUrl, maxLinks, scanMode);
    const redisCached = isRedisBridgeReady() ? await getCachedScanFromRedis(redisCacheKey) : null;
    const memCached = cacheStore.get(cacheKey);
    const cachedRecord = redisCached ?? (memCached && memCached.expiresAt > Date.now() ? memCached.record : null);

    if (cachedRecord) {
      runtimeMetrics.cacheHitsTotal += 1;
      const hitRecord: ScanRecord = {
        ...structuredClone(cachedRecord),
        job_id: userId !== null ? crypto.randomUUID() : cachedRecord.job_id,
        source: 'cache',
        cache_hit: true,
        created_at: new Date().toISOString(),
      };
      if (userId !== null) {
        try {
          await saveScanToDb(hitRecord, userId, null);
        } catch (dbErr) {
          console.error('Could not save cache hit scan to PostgreSQL:', dbErr);
        }
      }
      runtimeMetrics.recentDurations.unshift({
        job_id: hitRecord.job_id,
        target: hitRecord.target_url,
        duration_ms: 4,
        source: 'cache',
        timestamp: new Date().toISOString(),
      });
      if (runtimeMetrics.recentDurations.length > 15) {
        runtimeMetrics.recentDurations.length = 15;
      }
      pushLog(
        'api-gateway',
        'INFO',
        `Cache HIT (${redisCached ? 'Redis' : 'Memoria'}) para ${validation.normalizedUrl} (modo=${scanMode}, límite=${maxLinks}, job_id=${hitRecord.job_id.slice(0, 8)})`,
      );
      res.status(200).json(hitRecord);
      return;
    }

    runtimeMetrics.cacheMissesTotal += 1;
    const jobId = crypto.randomUUID();
    const pendingRecord: ScanRecord = {
      job_id: jobId,
      target_url: validation.normalizedUrl,
      status: 'PENDING',
      source: 'worker',
      cache_hit: false,
      worker_id: null,
      metrics: {
        total_links: 0,
        valid_links: 0,
        broken_links: 0,
        broken_ratio_pct: 0,
        health_score: 0,
        scan_duration_ms: null,
        max_links_applied: maxLinks,
        scan_mode: scanMode,
        pages_crawled: 0,
      },
      security_headers: {
        'Strict-Transport-Security': null,
        'X-Frame-Options': null,
        'X-Content-Type-Options': null,
      },
      ssl: null,
      links: [],
      error_message: null,
      created_at: new Date().toISOString(),
      completed_at: null,
    };

    scansStore.set(jobId, pendingRecord);
    scanOrder.unshift(jobId);
    if (scanOrder.length > 30) {
      const oldest = scanOrder.pop();
      if (oldest) scansStore.delete(oldest);
    }

    if (userId !== null) {
      try {
        await saveScanToDb(pendingRecord, userId, null);
      } catch (dbErr) {
        console.error('Could not persist pending scan to PostgreSQL:', dbErr);
      }
    }

    const enqueuedInRedis = isRedisBridgeReady()
      ? await enqueueScanToRedis({
          job_id: jobId,
          target_url: validation.normalizedUrl,
          max_links: maxLinks,
          scan_mode: scanMode,
          cache_key: redisCacheKey,
          created_at: pendingRecord.created_at,
        })
      : false;

    if (enqueuedInRedis) {
      pendingJobUsers.set(jobId, userId);
      pushLog(
        'redis',
        'INFO',
        `Cache MISS para ${validation.normalizedUrl} -> encolado en Redis Docker job_id=${jobId.slice(0, 8)}`,
      );
    } else {
      jobQueue.push({
        jobId,
        targetUrl: validation.normalizedUrl,
        isDemoSite: Boolean(validation.isDemoSite),
        maxLinks,
        scanMode,
        userId,
        monitorId: null,
      });
      processQueue();
      pushLog(
        'api-gateway',
        'INFO',
        `Cache MISS para ${validation.normalizedUrl} -> encolado en worker local job_id=${jobId.slice(0, 8)}`,
      );
    }

    res.status(202).json({
      job_id: jobId,
      target_url: validation.normalizedUrl,
      status: 'PENDING',
      source: 'worker',
      cache_hit: false,
      max_links_applied: maxLinks,
      scan_mode: scanMode,
    });
  });

  app.get('/api/scans', optionalAuth, async (req: AuthRequest, res) => {
    if (req.dbUser) {
      try {
        const dbScans = await listScansForUser(req.dbUser.id, 60);
        const merged = dbScans.map((scan) => {
          const live = scansStore.get(scan.job_id);
          if (live && (live.status === 'PENDING' || live.status === 'RUNNING' || scan.status === 'PENDING' || scan.status === 'RUNNING')) {
            return live;
          }
          return scan;
        });
        res.json({ scans: merged });
        return;
      } catch (error) {
        console.error('GET /api/scans DB fallback:', error);
      }
    }

    const items = scanOrder
      .map((id) => scansStore.get(id))
      .filter((item): item is ScanRecord => Boolean(item));
    res.json({ scans: items });
  });

  app.delete('/api/scans', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const targetUrl =
        typeof req.query.target_url === 'string' && req.query.target_url.trim()
          ? req.query.target_url.trim()
          : undefined;

      let deletedCount = 0;

      if (req.dbUser) {
        deletedCount = await deleteScansForUser(req.dbUser.id, targetUrl);
        for (let i = scanOrder.length - 1; i >= 0; i--) {
          const id = scanOrder[i];
          const item = scansStore.get(id);
          const ownerId = pendingJobUsers.get(id);
          const matchesUser = ownerId === req.dbUser.id;
          const matchesUrl = !targetUrl || item?.target_url.trim() === targetUrl;
          if (matchesUser && matchesUrl) {
            scansStore.delete(id);
            pendingJobUsers.delete(id);
            scanOrder.splice(i, 1);
          }
        }
      } else {
        for (let i = scanOrder.length - 1; i >= 0; i--) {
          const id = scanOrder[i];
          const item = scansStore.get(id);
          const ownerId = pendingJobUsers.get(id);
          const isAnonymous = ownerId === undefined || ownerId === null;
          const matchesUrl = !targetUrl || item?.target_url.trim() === targetUrl;
          if (isAnonymous && matchesUrl) {
            scansStore.delete(id);
            pendingJobUsers.delete(id);
            scanOrder.splice(i, 1);
            deletedCount += 1;
          }
        }
      }

      res.json({ ok: true, deleted: deletedCount });
    } catch (error) {
      console.error('DELETE /api/scans failed:', error);
      res.status(500).json({ detail: 'No se pudo limpiar el historial de escaneos.' });
    }
  });

  app.get('/api/scans/:jobId', optionalAuth, async (req: AuthRequest, res) => {
    const jobId = req.params.jobId;
    if (!/^[a-f0-9-]{8,64}$/i.test(jobId)) {
      res.status(400).json({ detail: 'Formato de job_id inválido.' });
      return;
    }

    const inMem = scansStore.get(jobId);
    if (inMem && (inMem.status === 'PENDING' || inMem.status === 'RUNNING') && isRedisBridgeReady()) {
      const remote = await getJobFromRedis(jobId);
      if (remote && remote.status) {
        await applyExternalWorkerResult(jobId, remote);
      }
    }
    const updatedInMem = scansStore.get(jobId);
    if (updatedInMem) {
      res.json(updatedInMem);
      return;
    }

    if (req.dbUser) {
      try {
        const persisted = await getScanByJobIdForUser(jobId, req.dbUser.id);
        if (persisted) {
          res.json(persisted);
          return;
        }
      } catch (error) {
        console.error('GET /api/scans/:jobId failed:', error);
      }
    }

    res.status(404).json({ detail: 'Escaneo no encontrado.' });
  });

  app.post('/api/scans/:jobId/telegram', requireAuth, async (req: AuthRequest, res) => {
    try {
      const jobId = req.params.jobId;
      if (!/^[a-f0-9-]{8,64}$/i.test(jobId)) {
        res.status(400).json({ detail: 'Formato de job_id inválido.' });
        return;
      }

      let scan = scansStore.get(jobId) ?? null;
      if (!scan) {
        scan = await getScanByJobIdForUser(jobId, req.dbUser!.id);
      }
      if (!scan || scan.status !== 'COMPLETED') {
        res.status(404).json({ detail: 'Escaneo completado no encontrado.' });
        return;
      }

      if (!req.dbUser!.telegramChatId) {
        res.status(400).json({
          detail: 'Vincula tu cuenta de Telegram en la pestaña "Alertas Telegram" para enviar reportes.',
        });
        return;
      }

      const html = formatManualScanReportMessage(scan);
      const delivery = await deliverAndRecordIncident({
        owner: req.dbUser!,
        eventType: 'MANUAL_REPORT',
        severity: scan.metrics.broken_links > 0 ? 'warning' : 'info',
        title: `Reporte manual: ${scan.target_url}`,
        detail: `Salud ${scan.metrics.health_score}/100 · ${scan.metrics.broken_links}/${scan.metrics.total_links} enlaces rotos.`,
        targetUrl: scan.target_url,
        telegramHtml: html,
        allowTelegram: true,
      });

      if (delivery.telegramStatus !== 'sent') {
        res.status(502).json({
          detail: delivery.telegramError || 'No se pudo entregar el reporte en Telegram.',
        });
        return;
      }

      res.json({ ok: true });
    } catch (error) {
      console.error('POST /api/scans/:jobId/telegram failed:', error);
      res.status(500).json({ detail: 'Error al enviar el reporte a Telegram.' });
    }
  });

  app.get('/api/scans/:jobId/csv', optionalAuth, async (req: AuthRequest, res) => {
    const jobId = req.params.jobId;
    if (!/^[a-f0-9-]{8,64}$/i.test(jobId)) {
      res.status(400).json({ detail: 'Formato de job_id inválido.' });
      return;
    }
    let scan = scansStore.get(jobId) ?? null;
    if (!scan && req.dbUser) {
      try {
        scan = await getScanByJobIdForUser(jobId, req.dbUser.id);
      } catch {
        // ignore
      }
    }
    if (!scan) {
      res.status(404).json({ detail: 'Escaneo no encontrado.' });
      return;
    }
    const csv = generateScanCsv(scan);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="linkpulse-${jobId}.csv"`);
    res.send(csv);
  });

  // =========================================================================
  // OBSERVABILIDAD, PROMETHEUS Y WORKERS
  // =========================================================================
  app.get('/health', async (_req, res) => {
    const [postgresStatus, dockerStats] = await Promise.all([
      checkPostgresHealth(),
      getRealDockerStats(),
    ]);
    const realWorkers = Array.from(dockerStats.values()).filter((d) =>
      d.name.startsWith('scanner-worker'),
    );
    const workersUp = realWorkers.length > 0 ? realWorkers.filter((w) => w.up === 1).length : 0;
    const workersTotal = realWorkers.length;
    res.status(200).json({
      status: 'ok',
      dependencies: {
        postgres: postgresStatus,
        redis: isRedisBridgeReady() ? 'up' : 'down',
      },
      workers_up: workersUp,
      workers_total: workersTotal,
    });
  });

  app.get('/metrics', (_req, res) => {
    purgeExpiredCache();
    const containers = getLiveContainersSnapshot();
    const text = formatPrometheusMetrics({
      scansCompleted: runtimeMetrics.scansCompleted,
      scansFailed: runtimeMetrics.scansFailed,
      brokenLinksFoundTotal: runtimeMetrics.brokenLinksFoundTotal,
      cacheHitsTotal: runtimeMetrics.cacheHitsTotal,
      cacheMissesTotal: runtimeMetrics.cacheMissesTotal,
      queueDepth: jobQueue.length,
      cacheKeys: cacheStore.size,
      durationsSeconds: runtimeMetrics.durationsSeconds,
      latestByTarget: runtimeMetrics.latestByTarget,
      workers: workers.map((w) => ({ id: w.id, up: w.status === 'up' ? 1 : 0 })),
      containers,
    });
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(text);
  });

  app.get('/api/observability/summary', async (_req, res) => {
    const base = buildObservabilitySummary();
    const redisStats = await getRedisStats();
    if (redisStats.connected) {
      base.totals.queue_depth = redisStats.queueDepth;
      base.totals.cache_keys = redisStats.cacheKeys;
    }
    const enriched = await enrichSummaryWithExternalPrometheus(base);
    res.json(enriched);
  });

  app.post('/api/workers/:workerId/toggle', (req, res) => {
    const worker = workers.find((w) => w.id === req.params.workerId);
    if (!worker) {
      res.status(404).json({ detail: 'Worker no encontrado.' });
      return;
    }
    if (worker.status === 'up') {
      worker.status = 'down';
      worker.cpu_pct = 0;
      worker.memory_mb = 0;
      pushLog(
        worker.id,
        'WARN',
        `Contenedor detenido manualmente (up == 0). Alerta Prometheus y notificación Telegram disparadas.`,
      );
      void notifyUsersOfWorkerState(worker.id, 'down');
    } else {
      worker.status = 'up';
      worker.cpu_pct = 3.9;
      worker.memory_mb = 75;
      pushLog(worker.id, 'INFO', `Contenedor restaurado (up == 1). Reanudando consumo de cola.`);
      void notifyUsersOfWorkerState(worker.id, 'up');
      processQueue();
    }
    recordContainerTelemetrySample();
    res.json({ worker, summary: buildObservabilitySummary() });
  });

  app.post('/api/cache/flush', async (_req, res) => {
    const memRemoved = cacheStore.size;
    cacheStore.clear();
    const redisRemoved = await flushCacheInRedis();
    const removed = memRemoved + redisRemoved;
    pushLog('redis', 'INFO', `FLUSHDB ejecutado: ${removed} clave(s) de caché eliminadas.`);
    res.json({ flushed: removed });
  });

  // --- API Bundle (/linkpulse) ---
  app.get('/api/bundle/files', (_req, res) => {
    if (!fs.existsSync(LINKPULSE_DIR)) {
      res.status(404).json({ detail: 'Directorio linkpulse no encontrado.' });
      return;
    }
    res.json({ files: listLinkPulseFiles(LINKPULSE_DIR, LINKPULSE_DIR) });
  });

  app.get('/api/bundle/file', (req, res) => {
    const relPath = typeof req.query.path === 'string' ? req.query.path : '';
    const resolved = resolveSafeBundleFile(relPath);
    if (!resolved) {
      res.status(404).json({ detail: 'Archivo no encontrado o ruta no permitida.' });
      return;
    }
    const content = fs.readFileSync(resolved, 'utf-8');
    res.json({ path: relPath, content });
  });

  app.get('/api/bundle/script', (_req, res) => {
    const script = buildSelfExtractingShellScript();
    res.setHeader('Content-Type', 'application/x-sh; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="setup-linkpulse.sh"');
    res.send(script);
  });

  // --- Vite Dev Middleware / Producción ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const redisConnected = await initRedisBridge(applyExternalWorkerResult);
  if (!redisConnected) {
    console.log(
      '[LinkPulse] Redis no configurado o no disponible; usando cola y caché en memoria del servidor.',
    );
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LinkPulse server listening on http://0.0.0.0:${PORT}`);
    // Gentle 60s continuous monitoring scheduler (no eager startup probe)
    setInterval(() => {
      void runSchedulerTick();
    }, 60_000);
  });
}

void startServer();
