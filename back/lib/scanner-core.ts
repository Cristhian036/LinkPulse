import type {
  LinkCheckResult,
  LinkTagType,
  ScanMetrics,
  ScanRecord,
  SecurityHeadersResult,
  SslCheckResult,
} from '../types/linkpulse';

const ALLOWED_INTERNAL_HOSTS = new Set(['demo-site']);
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
]);

export interface UrlValidationResult {
  ok: boolean;
  normalizedUrl?: string;
  hostname?: string;
  isDemoSite?: boolean;
  error?: string;
}

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (parseIpv4(mapped)) {
      return isPrivateOrReservedIp(mapped);
    }
  }

  const v4 = parseIpv4(ip);
  if (v4) {
    const [a, b] = v4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  // IPv6 loopback / unspecified / unique-local / link-local / multicast
  if (ip === '::1' || ip === '::' || ip === '0:0:0:0:0:0:0:1') return true;
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(ip) || ip.startsWith('fe80:')) return true; // fe80::/10
  if (ip.startsWith('ff')) return true; // multicast

  return false;
}

export function validateScanUrl(rawUrl: string): UrlValidationResult {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { ok: false, error: 'Debes ingresar una URL válida.' };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    return { ok: false, error: 'La URL supera el límite de 2048 caracteres.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Formato de URL inválido. Incluye http:// o https://.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Solo se permiten protocolos http:// o https://.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) {
    return { ok: false, error: 'La URL debe contener un host válido.' };
  }

  if (ALLOWED_INTERNAL_HOSTS.has(hostname)) {
    const normalized = `${parsed.protocol}//${hostname}${parsed.port ? `:${parsed.port}` : ''}${parsed.pathname || '/'}${parsed.search}`;
    return { ok: true, normalizedUrl: normalized, hostname, isDemoSite: true };
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return {
      ok: false,
      error: `Host interno bloqueado por política anti-SSRF: ${hostname}`,
    };
  }

  if (isPrivateOrReservedIp(hostname)) {
    return {
      ok: false,
      error: `Dirección IP privada o de metadatos bloqueada por filtro anti-SSRF: ${hostname}`,
    };
  }

  const normalized = `${parsed.protocol}//${hostname}${parsed.port ? `:${parsed.port}` : ''}${parsed.pathname || '/'}${parsed.search}`;
  return { ok: true, normalizedUrl: normalized, hostname, isDemoSite: false };
}

const IGNORED_EMBEDDED_HOSTS = new Set([
  'schema.org',
  'www.schema.org',
  'www.w3.org',
  'w3.org',
  'purl.org',
  'ogp.me',
  'ns.adobe.com',
]);

function extractEmbeddedJsonUrls(html: string, baseUrl: string): string[] {
  const results: string[] = [];
  let baseOrigin = '';
  try {
    baseOrigin = new URL(baseUrl).origin;
  } catch {
    baseOrigin = '';
  }

  // Extract JSON-LD, Next.js (__NEXT_DATA__), and similar embedded JSON script blocks
  const jsonBlockRegex =
    /<script\b[^>]*(?:type\s*=\s*["']application\/(?:ld\+json|json)["']|id\s*=\s*["'](?:__NEXT_DATA__|__NUXT_DATA__)["'])[^>]*>([\s\S]*?)<\/script>/gi;

  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = jsonBlockRegex.exec(html)) !== null) {
    const content = blockMatch[1] ?? '';
    if (!content || content.length > 350_000) continue;

    // 1. Absolute http(s) URLs inside JSON strings
    const absRegex = /https?:\/\/[^\s"'<>\\)\]]+/gi;
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = absRegex.exec(content)) !== null) {
      const candidate = urlMatch[0].replace(/[.,;]+$/, '');
      try {
        const parsed = new URL(candidate);
        if (IGNORED_EMBEDDED_HOSTS.has(parsed.hostname.toLowerCase())) continue;
        results.push(candidate);
      } catch {
        // ignore invalid URL
      }
      if (results.length >= 250) break;
    }

    // 2. Relative page routes in JSON keys like "href":"/courses" or "url":"/about"
    if (baseOrigin && results.length < 250) {
      const relRegex = /"(?:href|url|path|canonicalUrl|slug)"\s*:\s*"(\/[^"\\<>\s]{1,180})"/gi;
      let relMatch: RegExpExecArray | null;
      while ((relMatch = relRegex.exec(content)) !== null) {
        const rawPath = relMatch[1];
        if (!rawPath || rawPath.startsWith('//') || /^\/_next\/data\//.test(rawPath)) continue;
        results.push(rawPath);
        if (results.length >= 250) break;
      }
    }
  }

  return results;
}

export function extractLinksWithStats(
  html: string,
  baseUrl: string,
  maxLinks = 100,
  includeExtendedAssets = false,
): {
  links: Array<{ url: string; tag_type: LinkTagType }>;
  allUnique: Array<{ url: string; tag_type: LinkTagType }>;
  totalDetected: number;
  truncated: boolean;
  staticAnchorCount: number;
  embeddedJsonCount: number;
  assetCount: number;
} {
  const seen = new Set<string>();
  const allUnique: Array<{ url: string; tag_type: LinkTagType }> = [];

  const anchorRegex = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  const imgRegex = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  const scriptRegex = /<script\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  const linkTagRegex = /<link\b([^>]+)>/gi;

  const candidates: Array<{ raw: string; tag: LinkTagType; fromEmbedded?: boolean }> = [];

  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(html)) !== null) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (raw) candidates.push({ raw, tag: 'a' });
  }
  while ((match = imgRegex.exec(html)) !== null) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (raw) candidates.push({ raw, tag: 'img' });
  }

  if (includeExtendedAssets) {
    const dataSrcRegex =
      /<(?:img|source)\b[^>]*?\bdata-(?:lazy-)?src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
    while ((match = dataSrcRegex.exec(html)) !== null) {
      const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
      if (raw) candidates.push({ raw, tag: 'img' });
    }

    const srcsetRegex =
      /<(?:img|source)\b[^>]*?\b(?:data-)?srcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    while ((match = srcsetRegex.exec(html)) !== null) {
      const srcsetVal = (match[1] ?? match[2] ?? '').trim();
      if (!srcsetVal) continue;
      // Take the first candidate URL from srcset (avoid bloating with 5 width variants of the same image)
      const firstEntry = srcsetVal.split(',')[0]?.trim();
      const firstUrl = firstEntry?.split(/\s+/)[0]?.trim();
      if (firstUrl) candidates.push({ raw: firstUrl, tag: 'img' });
    }
  }

  while ((match = scriptRegex.exec(html)) !== null) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (raw) candidates.push({ raw, tag: 'script' });
  }
  while ((match = linkTagRegex.exec(html)) !== null) {
    const attrs = match[1] ?? '';
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? '').toLowerCase();
    // Skip dns-prefetch / preconnect hints that are just origins, audit real stylesheets/preload/canonical/alternate/icon
    if (
      rel &&
      !/(stylesheet|canonical|alternate|preload|modulepreload|icon|manifest)/.test(rel)
    ) {
      continue;
    }
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    const raw = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim();
    if (raw) candidates.push({ raw, tag: 'link' });
  }

  for (const rawEmbedded of extractEmbeddedJsonUrls(html, baseUrl)) {
    candidates.push({ raw: rawEmbedded, tag: 'a', fromEmbedded: true });
  }

  let staticAnchorCount = 0;
  let embeddedJsonCount = 0;
  let assetCount = 0;

  for (const candidate of candidates) {
    if (
      candidate.raw.startsWith('#') ||
      /^(mailto:|tel:|javascript:|data:|blob:)/i.test(candidate.raw)
    ) {
      continue;
    }

    try {
      const resolved = new URL(candidate.raw, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
        continue;
      }
      resolved.hash = '';
      const cleanUrl = resolved.toString();
      if (seen.has(cleanUrl)) continue;
      seen.add(cleanUrl);
      allUnique.push({ url: cleanUrl, tag_type: candidate.tag });
      if (candidate.fromEmbedded) {
        embeddedJsonCount += 1;
      } else if (candidate.tag === 'a') {
        staticAnchorCount += 1;
      } else if (candidate.tag === 'script' || candidate.tag === 'link') {
        assetCount += 1;
      }
    } catch {
      // Ignore malformed relative href/src attributes
    }
  }

  const safeMax = Number.isFinite(maxLinks) && maxLinks > 0 ? Math.floor(maxLinks) : 50;
  const links = allUnique.slice(0, safeMax);
  return {
    links,
    allUnique,
    totalDetected: allUnique.length,
    truncated: allUnique.length > links.length,
    staticAnchorCount,
    embeddedJsonCount,
    assetCount,
  };
}

export function extractSitemapUrlsFromRobots(robotsTxt: string, baseUrl: string): string[] {
  const found = new Set<string>();
  const lines = robotsTxt.split(/\r?\n/);
  for (const line of lines) {
    const match = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
    if (!match?.[1]) continue;
    try {
      const resolved = new URL(match[1].trim(), baseUrl);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        found.add(resolved.toString());
      }
    } catch {
      // ignore invalid sitemap URL
    }
    if (found.size >= 4) break;
  }
  return Array.from(found);
}

export function extractSitemapEntries(
  xml: string,
  baseUrl: string,
  maxUrls = 200,
): { nestedSitemaps: string[]; pageUrls: string[] } {
  const isSitemapIndex = /<sitemapindex\b/i.test(xml);
  const locRegex = /<loc\b[^>]*>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>/gi;
  const nestedSitemaps: string[] = [];
  const pageUrls: string[] = [];
  const seen = new Set<string>();

  let match: RegExpExecArray | null;
  while ((match = locRegex.exec(xml)) !== null) {
    const raw = (match[1] ?? '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim();
    if (!raw) continue;
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      resolved.hash = '';
      const clean = resolved.toString();
      if (seen.has(clean)) continue;
      seen.add(clean);
      if (isSitemapIndex) {
        nestedSitemaps.push(clean);
        if (nestedSitemaps.length >= 3) break;
      } else {
        pageUrls.push(clean);
        if (pageUrls.length >= maxUrls) break;
      }
    } catch {
      // ignore malformed loc
    }
  }

  return { nestedSitemaps, pageUrls };
}

export function extractLinksFromHtml(
  html: string,
  baseUrl: string,
  maxLinks = 100,
): Array<{ url: string; tag_type: LinkTagType }> {
  return extractLinksWithStats(html, baseUrl, maxLinks).links;
}

export function isAccessRestrictedStatus(statusCode: number | null): boolean {
  return statusCode === 401 || statusCode === 403 || statusCode === 429;
}

export function isLinkAccessRestricted(
  link: Pick<LinkCheckResult, 'status_code' | 'access_restricted'>,
): boolean {
  if (typeof link.access_restricted === 'boolean') return link.access_restricted;
  return isAccessRestrictedStatus(link.status_code);
}

export function calculateHealthMetrics(
  links: LinkCheckResult[],
  ssl: SslCheckResult | null,
  headers: SecurityHeadersResult,
  scanDurationMs: number | null = null,
): ScanMetrics {
  const total_links = links.length;
  const restricted_links = links.filter((l) => isLinkAccessRestricted(l)).length;
  const broken_links = links.filter((l) => l.is_broken && !isLinkAccessRestricted(l)).length;
  const valid_links = total_links - broken_links;

  const broken_ratio_pct =
    total_links > 0 ? Number(((broken_links / total_links) * 100).toFixed(2)) : 0;
  const validRatio = total_links > 0 ? valid_links / total_links : 1;

  const linkPoints = validRatio * 60;

  let sslPoints = 0;
  if (ssl && ssl.is_https && ssl.is_valid) {
    const days = ssl.days_remaining;
    if (days !== null && days >= 30) {
      sslPoints = 25;
    } else if (days !== null && days >= 15) {
      sslPoints = 18;
    } else {
      sslPoints = 10;
    }
  }

  const headerKeys: Array<keyof SecurityHeadersResult> = [
    'Strict-Transport-Security',
    'X-Frame-Options',
    'X-Content-Type-Options',
  ];
  const presentHeaders = headerKeys.filter((k) => Boolean(headers[k])).length;
  const headerPoints = (presentHeaders / headerKeys.length) * 15;

  const health_score = Math.max(0, Math.min(100, Math.round(linkPoints + sslPoints + headerPoints)));

  return {
    total_links,
    valid_links,
    broken_links,
    restricted_links,
    broken_ratio_pct,
    health_score,
    scan_duration_ms: scanDurationMs,
  };
}

export function computeP95(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return Math.round(sorted[Math.max(0, idx)]);
}

function escapeCsvCell(value: string | number | null | undefined): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (str.length > 0 && ['=', '+', '-', '@', '\t', '\r'].includes(str[0])) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateScanCsv(scan: ScanRecord): string {
  const rows: string[] = [
    'scan_id,target_url,link_url,tag_type,status_code,estado,response_time_ms,error_detail',
  ];
  for (const link of scan.links) {
    rows.push(
      [
        escapeCsvCell(scan.job_id),
        escapeCsvCell(scan.target_url),
        escapeCsvCell(link.url),
        escapeCsvCell(link.tag_type),
        escapeCsvCell(link.status_code ?? 'ERR'),
        escapeCsvCell(
          isLinkAccessRestricted(link) ? 'RESTRINGIDO' : link.is_broken ? 'ROTO' : 'VALIDO',
        ),
        escapeCsvCell(link.response_time_ms),
        escapeCsvCell(link.error_detail ?? ''),
      ].join(','),
    );
  }
  return rows.join('\n') + '\n';
}

export interface ScanHistoryPoint {
  index: number;
  label: string;
  shortHost: string;
  targetUrl: string;
  healthScore: number;
  brokenLinks: number;
  brokenRatioPct: number;
  totalLinks: number;
  source: string;
  jobId: string;
  completedAt: string;
}

export function buildScanHistoryChartData(
  history: ScanRecord[],
  maxPoints = 12,
): ScanHistoryPoint[] {
  const completed = history
    .filter((scan) => scan.status === 'COMPLETED')
    .slice(0, maxPoints)
    .reverse();

  return completed.map((scan, idx) => {
    let shortHost = scan.target_url;
    try {
      shortHost = new URL(scan.target_url).hostname;
    } catch {
      shortHost = scan.target_url.replace(/^https?:\/\//, '').split('/')[0] || scan.target_url;
    }

    const tsSource = scan.completed_at || scan.created_at;
    let timePart = `#${idx + 1}`;
    if (tsSource) {
      const parsedDate = new Date(tsSource);
      if (!Number.isNaN(parsedDate.getTime())) {
        timePart = parsedDate.toLocaleTimeString('es-PE', {
          timeZone: 'America/Lima',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      }
    }

    return {
      index: idx + 1,
      label: `#${idx + 1} · ${timePart}`,
      shortHost,
      targetUrl: scan.target_url,
      healthScore: scan.metrics.health_score,
      brokenLinks: scan.metrics.broken_links,
      brokenRatioPct: Number(scan.metrics.broken_ratio_pct.toFixed(1)),
      totalLinks: scan.metrics.total_links,
      source: scan.cache_hit ? 'Cache HIT' : scan.worker_id || 'Worker',
      jobId: scan.job_id,
      completedAt: tsSource,
    };
  });
}

export interface SessionSummary {
  totalScans: number;
  completedScans: number;
  avgHealthScore: number | null;
  totalBrokenLinks: number;
  cacheHitCount: number;
}

export function computeSessionSummary(history: ScanRecord[]): SessionSummary {
  const completed = history.filter((s) => s.status === 'COMPLETED');
  const totalBrokenLinks = completed.reduce((acc, s) => acc + s.metrics.broken_links, 0);
  const cacheHitCount = completed.filter((s) => s.cache_hit).length;
  const avgHealthScore =
    completed.length > 0
      ? Math.round(
          completed.reduce((acc, s) => acc + s.metrics.health_score, 0) / completed.length,
        )
      : null;

  return {
    totalScans: history.length,
    completedScans: completed.length,
    avgHealthScore,
    totalBrokenLinks,
    cacheHitCount,
  };
}

export interface LinkDiagnosticContext {
  protocol: string;
  hostname: string;
  pathname: string;
  search: string;
  avgScanLatencyMs: number;
  maxScanLatencyMs: number;
  latencyDeltaMs: number;
  severity: 'healthy' | 'warning' | 'critical';
  headline: string;
  recommendation: string;
  curlCommand: string;
}

export function analyzeLinkContext(
  link: LinkCheckResult,
  scan: ScanRecord,
): LinkDiagnosticContext {
  let protocol = 'http:';
  let hostname = '';
  let pathname = '/';
  let search = '';

  try {
    const parsed = new URL(link.url);
    protocol = parsed.protocol;
    hostname = parsed.hostname + (parsed.port ? `:${parsed.port}` : '');
    pathname = parsed.pathname || '/';
    search = parsed.search || '';
  } catch {
    hostname = link.url;
  }

  const allLatencies = scan.links.map((l) => l.response_time_ms);
  const avgScanLatencyMs =
    allLatencies.length > 0
      ? Math.round(allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length)
      : link.response_time_ms;
  const maxScanLatencyMs = Math.max(1, ...allLatencies, link.response_time_ms);
  const latencyDeltaMs = link.response_time_ms - avgScanLatencyMs;

  let severity: 'healthy' | 'warning' | 'critical' = 'healthy';
  let headline = 'Recurso accesible y saludable';
  let recommendation =
    'El endpoint respondió correctamente dentro del umbral de 5s. No requiere intervención inmediata.';

  if (isLinkAccessRestricted(link)) {
    severity = 'warning';
    if (link.status_code === 401) {
      headline = 'Requiere autenticación (HTTP 401)';
      recommendation =
        'El recurso existe pero está protegido con inicio de sesión o credenciales. No se contabiliza como enlace roto.';
    } else if (link.status_code === 429) {
      headline = 'Límite de peticiones alcanzado (HTTP 429)';
      recommendation =
        'El servidor destino limitó temporalmente las solicitudes automáticas. No indica que el enlace esté roto.';
    } else {
      headline = 'Acceso restringido (HTTP 403 — no necesariamente roto)';
      recommendation =
        'El servidor devolvió 403 por permisos de acceso, sesión requerida o protección anti-bots/WAF. Abre la URL en tu navegador para confirmar que carga normalmente para usuarios reales.';
    }
  } else if (link.is_broken) {
    severity = 'critical';
    if (link.status_code === 404) {
      headline = 'Recurso no encontrado (HTTP 404)';
      recommendation =
        'Actualiza la referencia en el HTML o configura una redirección 301 en Nginx hacia la ruta vigente.';
    } else if (link.status_code !== null && link.status_code >= 500) {
      headline = `Fallo interno del servidor (HTTP ${link.status_code})`;
      recommendation =
        'Revisa logs del upstream y la salud del servicio detrás del proxy inverso para corregir el error 5xx.';
    } else {
      headline = 'Timeout o error de conexión';
      recommendation =
        'Comprueba DNS, firewall o disponibilidad del servidor destino; la solicitud excedió el límite o fue rechazada.';
    }
  } else if (link.response_time_ms > 800) {
    severity = 'warning';
    headline = 'Respuesta válida con latencia elevada';
    recommendation =
      'Evalúa habilitar caché HTTP (Cache-Control) o compresión en Nginx para reducir el tiempo de respuesta.';
  }

  const safeCurlTarget = link.url.replace(/["$`\\]/g, '');
  const curlCommand = `curl -I -L --max-time 5 "${safeCurlTarget}"`;

  return {
    protocol,
    hostname,
    pathname,
    search,
    avgScanLatencyMs,
    maxScanLatencyMs,
    latencyDeltaMs,
    severity,
    headline,
    recommendation,
    curlCommand,
  };
}

export interface PrometheusStateSnapshot {
  scansCompleted: number;
  scansFailed: number;
  brokenLinksFoundTotal: number;
  cacheHitsTotal: number;
  cacheMissesTotal: number;
  queueDepth: number;
  cacheKeys: number;
  durationsSeconds: number[];
  latestByTarget: Map<
    string,
    {
      brokenRatioPct: number;
      healthScore: number;
      sslDaysRemaining: number | null;
    }
  >;
  workers: Array<{ id: string; up: 0 | 1 }>;
  containers?: Array<{
    name: string;
    role: string;
    network: string;
    up: 0 | 1;
    cpu_pct: number;
    memory_mb: number;
  }>;
}

function escapePromLabel(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

export function formatPrometheusMetrics(snapshot: PrometheusStateSnapshot): string {
  const lines: string[] = [];

  lines.push('# HELP up Disponibilidad de instancias monitoreadas por LinkPulse');
  lines.push('# TYPE up gauge');
  lines.push('up{job="api-gateway",instance="api-gateway:8000"} 1');
  lines.push('up{job="redis_exporter",instance="redis_exporter:9121"} 1');
  for (const worker of snapshot.workers) {
    lines.push(`up{job="scanner-worker",instance="${escapePromLabel(worker.id)}:8001"} ${worker.up}`);
  }

  if (snapshot.containers && snapshot.containers.length > 0) {
    lines.push('# HELP container_up Estado de disponibilidad por contenedor (1=activo, 0=detenido)');
    lines.push('# TYPE container_up gauge');
    for (const c of snapshot.containers) {
      lines.push(
        `container_up{container="${escapePromLabel(c.name)}",role="${escapePromLabel(c.role)}",network="${escapePromLabel(c.network)}"} ${c.up}`,
      );
    }

    lines.push('# HELP container_cpu_usage_percent Uso de CPU por contenedor en porcentaje');
    lines.push('# TYPE container_cpu_usage_percent gauge');
    for (const c of snapshot.containers) {
      lines.push(
        `container_cpu_usage_percent{container="${escapePromLabel(c.name)}",role="${escapePromLabel(c.role)}"} ${c.cpu_pct.toFixed(2)}`,
      );
    }

    lines.push('# HELP container_memory_usage_bytes Memoria residente utilizada por contenedor en bytes');
    lines.push('# TYPE container_memory_usage_bytes gauge');
    for (const c of snapshot.containers) {
      lines.push(
        `container_memory_usage_bytes{container="${escapePromLabel(c.name)}",role="${escapePromLabel(c.role)}"} ${Math.round(c.memory_mb * 1024 * 1024)}`,
      );
    }
  }

  lines.push('# HELP linkpulse_scans_total Total de escaneos ejecutados por los workers');
  lines.push('# TYPE linkpulse_scans_total counter');
  lines.push(`linkpulse_scans_total{status="completed"} ${snapshot.scansCompleted}`);
  lines.push(`linkpulse_scans_total{status="failed"} ${snapshot.scansFailed}`);

  lines.push('# HELP linkpulse_broken_links_found_total Total acumulado de enlaces rotos detectados');
  lines.push('# TYPE linkpulse_broken_links_found_total counter');
  lines.push(`linkpulse_broken_links_found_total ${snapshot.brokenLinksFoundTotal}`);

  lines.push('# HELP linkpulse_cache_hits_total Total de solicitudes resueltas desde caché Redis');
  lines.push('# TYPE linkpulse_cache_hits_total counter');
  lines.push(`linkpulse_cache_hits_total ${snapshot.cacheHitsTotal}`);

  lines.push('# HELP linkpulse_cache_misses_total Total de solicitudes encoladas hacia workers');
  lines.push('# TYPE linkpulse_cache_misses_total counter');
  lines.push(`linkpulse_cache_misses_total ${snapshot.cacheMissesTotal}`);

  const targetMetrics = Array.from(snapshot.latestByTarget.values());
  const avgBrokenRatio =
    targetMetrics.length > 0
      ? Number(
          (
            targetMetrics.reduce((acc, data) => acc + data.brokenRatioPct, 0) / targetMetrics.length
          ).toFixed(2),
        )
      : null;
  const avgHealthScore =
    targetMetrics.length > 0
      ? Math.round(
          targetMetrics.reduce((acc, data) => acc + data.healthScore, 0) / targetMetrics.length,
        )
      : null;
  const sslValues = targetMetrics
    .map((d) => d.sslDaysRemaining)
    .filter((v): v is number => v !== null);
  const minSslDays = sslValues.length > 0 ? Math.min(...sslValues) : null;

  lines.push('# HELP linkpulse_broken_links_ratio_percent Porcentaje promedio de enlaces rotos en escaneos recientes');
  lines.push('# TYPE linkpulse_broken_links_ratio_percent gauge');
  if (avgBrokenRatio !== null) {
    lines.push(`linkpulse_broken_links_ratio_percent ${avgBrokenRatio}`);
  }

  lines.push('# HELP linkpulse_web_health_score Índice promedio de salud web (0-100) en escaneos recientes');
  lines.push('# TYPE linkpulse_web_health_score gauge');
  if (avgHealthScore !== null) {
    lines.push(`linkpulse_web_health_score ${avgHealthScore}`);
  }

  lines.push('# HELP linkpulse_ssl_days_remaining Mínimo de días restantes de vigencia del certificado SSL/TLS');
  lines.push('# TYPE linkpulse_ssl_days_remaining gauge');
  if (minSslDays !== null) {
    lines.push(`linkpulse_ssl_days_remaining ${minSslDays}`);
  }

  const buckets = [0.1, 0.25, 0.5, 1.0, 2.0, 5.0, 10.0];
  lines.push('# HELP linkpulse_scan_duration_seconds Duración total de cada escaneo en segundos');
  lines.push('# TYPE linkpulse_scan_duration_seconds histogram');
  for (const b of buckets) {
    const count = snapshot.durationsSeconds.filter((d) => d <= b).length;
    lines.push(`linkpulse_scan_duration_seconds_bucket{le="${b}"} ${count}`);
  }
  lines.push(`linkpulse_scan_duration_seconds_bucket{le="+Inf"} ${snapshot.durationsSeconds.length}`);
  const sumDuration = snapshot.durationsSeconds.reduce((acc, d) => acc + d, 0);
  lines.push(`linkpulse_scan_duration_seconds_sum ${sumDuration.toFixed(4)}`);
  lines.push(`linkpulse_scan_duration_seconds_count ${snapshot.durationsSeconds.length}`);

  lines.push('# HELP redis_db_keys Claves activas en Redis (cola ARQ + caché TTL 1m)');
  lines.push('# TYPE redis_db_keys gauge');
  lines.push(`redis_db_keys{db="db0"} ${snapshot.queueDepth + snapshot.cacheKeys}`);

  return lines.join('\n') + '\n';
}
