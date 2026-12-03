import crypto from 'node:crypto';
import { isLinkAccessRestricted } from './scanner-core.ts';
import type { MonitorRecord, ScanRecord } from '../types/linkpulse.ts';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const TOKEN_REGEX = /^\d{6,15}:[A-Za-z0-9_-]{25,80}$/;

const cachedUsernamesByHash = new Map<string, string>();
const updateOffsetsByHash = new Map<string, number>();

let ephemeralFallbackKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const material =
    (process.env.TOKEN_ENCRYPTION_KEY || '').trim() ||
    (process.env.SQL_PASSWORD || '').trim();
  if (material) {
    return crypto.createHash('sha256').update(`linkpulse-tg-v1:${material}`).digest();
  }
  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = crypto.randomBytes(32);
  }
  return ephemeralFallbackKey;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
}

export function isValidTelegramTokenFormat(token: string): boolean {
  return TOKEN_REGEX.test(token.trim());
}

export function encryptBotToken(rawToken: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(rawToken.trim(), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptBotToken(encoded: string | null | undefined): string | null {
  if (!encoded || !encoded.startsWith('v1:')) return null;
  const parts = encoded.split(':');
  if (parts.length !== 4) return null;
  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(parts[1], 'base64url');
    const authTag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return isValidTelegramTokenFormat(decrypted) ? decrypted : null;
  } catch {
    return null;
  }
}

export function maskBotToken(rawToken: string): string {
  const trimmed = rawToken.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0) return '••••••••';
  const botId = trimmed.slice(0, colonIdx);
  const tail = trimmed.slice(-4);
  return `${botId}:••••••••${tail}`;
}

function getDefaultBotToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

export function resolveUserBotToken(userBotTokenEnc: string | null | undefined): string | null {
  const decrypted = decryptBotToken(userBotTokenEnc);
  if (decrypted) return decrypted;
  const fallback = getDefaultBotToken();
  return fallback.length > 10 ? fallback : null;
}

export function isTelegramConfigured(tokenOverride?: string | null): boolean {
  const token = (tokenOverride ?? getDefaultBotToken()).trim();
  return token.length > 10;
}

export function escapeTelegramHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatDowntimeHuman(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const remSec = safe % 60;
  if (mins < 60) return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`;
}

export async function verifyTelegramBotToken(token: string): Promise<{
  ok: boolean;
  botId?: number;
  username?: string;
  firstName?: string;
  canJoinGroups?: boolean;
  error?: string;
}> {
  const cleaned = token.trim();
  if (!isValidTelegramTokenFormat(cleaned)) {
    return {
      ok: false,
      error: 'Formato de token inválido. Debe tener el formato 123456789:AAH... entregado por @BotFather.',
    };
  }

  try {
    const resp = await fetch(`${TELEGRAM_API_BASE}/bot${cleaned}/getMe`, {
      signal: AbortSignal.timeout(6000),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: {
        id?: number;
        username?: string;
        first_name?: string;
        is_bot?: boolean;
        can_join_groups?: boolean;
      };
    };

    if (!resp.ok || !data.ok || !data.result?.is_bot) {
      return {
        ok: false,
        error: data.description || 'Token rechazado por Telegram. Verifica que esté completo y activo.',
      };
    }

    const username = data.result.username || '';
    if (username) {
      cachedUsernamesByHash.set(hashToken(cleaned), username);
    }

    return {
      ok: true,
      botId: typeof data.result.id === 'number' ? data.result.id : undefined,
      username: username || undefined,
      firstName: data.result.first_name || undefined,
      canJoinGroups: Boolean(data.result.can_join_groups),
    };
  } catch {
    return {
      ok: false,
      error: 'No se pudo contactar a api.telegram.org para validar el token.',
    };
  }
}

export interface DetectedTelegramChat {
  chat_id: string;
  type: string;
  title: string;
  username: string | null;
  last_message_at: string | null;
}

export async function fetchRecentTelegramChats(token: string): Promise<{
  chats: DetectedTelegramChat[];
  warning?: string | null;
}> {
  const cleaned = token.trim();
  if (!isValidTelegramTokenFormat(cleaned)) {
    return { chats: [], warning: 'Token inválido.' };
  }

  try {
    const url = new URL(`${TELEGRAM_API_BASE}/bot${cleaned}/getUpdates`);
    url.searchParams.set('limit', '30');
    url.searchParams.set('timeout', '0');

    const resp = await fetch(url.toString(), {
      signal: AbortSignal.timeout(6000),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: Array<{
        message?: {
          date?: number;
          chat?: {
            id?: number | string;
            type?: string;
            title?: string;
            username?: string;
            first_name?: string;
            last_name?: string;
          };
        };
        edited_message?: {
          date?: number;
          chat?: {
            id?: number | string;
            type?: string;
            title?: string;
            username?: string;
            first_name?: string;
            last_name?: string;
          };
        };
        channel_post?: {
          date?: number;
          chat?: {
            id?: number | string;
            type?: string;
            title?: string;
            username?: string;
          };
        };
        my_chat_member?: {
          date?: number;
          chat?: {
            id?: number | string;
            type?: string;
            title?: string;
            username?: string;
            first_name?: string;
            last_name?: string;
          };
        };
      }>;
    };

    if (!resp.ok || !data.ok) {
      const desc = data.description || `HTTP ${resp.status}`;
      if (resp.status === 409 || desc.toLowerCase().includes('webhook')) {
        return {
          chats: [],
          warning:
            'Este bot tiene un webhook activo, por lo que Telegram no permite leer mensajes recientes por polling. Ingresa tu Chat ID manualmente o usa el flujo /start.',
        };
      }
      return { chats: [], warning: desc };
    }

    const byChatId = new Map<string, DetectedTelegramChat & { ts: number }>();
    const updates = Array.isArray(data.result) ? data.result : [];

    for (const upd of updates) {
      const container =
        upd.message ?? upd.edited_message ?? upd.channel_post ?? upd.my_chat_member;
      const chat = container?.chat;
      if (!chat || chat.id === undefined || chat.id === null) continue;

      const chatId = String(chat.id);
      const ts = typeof container?.date === 'number' ? container.date : 0;
      const fullName = [
        'first_name' in chat ? chat.first_name : undefined,
        'last_name' in chat ? chat.last_name : undefined,
      ]
        .filter(Boolean)
        .join(' ')
        .trim();
      const title =
        chat.title ||
        fullName ||
        (chat.username ? `@${chat.username}` : `Chat ${chatId}`);

      const existing = byChatId.get(chatId);
      if (!existing || ts >= existing.ts) {
        byChatId.set(chatId, {
          chat_id: chatId,
          type: chat.type || 'private',
          title,
          username: chat.username || null,
          last_message_at: ts > 0 ? new Date(ts * 1000).toISOString() : null,
          ts,
        });
      }
    }

    const sorted = Array.from(byChatId.values())
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 10)
      .map(({ ts: _ts, ...rest }) => rest);

    return { chats: sorted, warning: null };
  } catch {
    return {
      chats: [],
      warning: 'No se pudo consultar actualizaciones recientes en Telegram.',
    };
  }
}

export async function getTelegramBotUsername(
  tokenOverride?: string | null,
  knownUsername?: string | null,
): Promise<string | null> {
  if (knownUsername) return knownUsername.replace(/^@/, '');

  const token = (tokenOverride ?? getDefaultBotToken()).trim();
  if (!token) return null;

  const isDefault = token === getDefaultBotToken();
  if (isDefault) {
    const envName = (process.env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@/, '');
    if (envName) {
      cachedUsernamesByHash.set(hashToken(token), envName);
      return envName;
    }
  }

  const key = hashToken(token);
  const cached = cachedUsernamesByHash.get(key);
  if (cached) return cached;

  const verified = await verifyTelegramBotToken(token);
  if (verified.ok && verified.username) {
    return verified.username;
  }
  return null;
}

export async function sendTelegramMessage(
  chatId: string,
  htmlText: string,
  tokenOverride?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const token = (tokenOverride ?? getDefaultBotToken()).trim();
  if (!token) {
    return {
      ok: false,
      error: 'Configura el token de tu bot de Telegram en "Alertas Telegram" antes de enviar mensajes.',
    };
  }

  const trimmedChat = chatId.trim();
  if (!/^-?\d{4,20}$/.test(trimmedChat)) {
    return {
      ok: false,
      error: 'Chat ID inválido. Debe ser un identificador numérico de Telegram.',
    };
  }

  try {
    const resp = await fetch(`${TELEGRAM_API_BASE}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        chat_id: trimmedChat,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };

    if (!resp.ok || !data.ok) {
      return {
        ok: false,
        error: data.description || `Telegram devolvió HTTP ${resp.status}`,
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: (err as Error).message || 'No se pudo conectar con api.telegram.org.',
    };
  }
}

export interface TelegramStartCommand {
  code: string;
  chatId: string;
  username: string | null;
}

export function extractStartCommandFromUpdate(update: unknown): TelegramStartCommand | null {
  if (!update || typeof update !== 'object') return null;
  const u = update as {
    message?: {
      text?: string;
      chat?: { id?: number | string; username?: string };
      from?: { username?: string };
    };
  };
  const text = u.message?.text?.trim();
  const chatId = u.message?.chat?.id;
  if (!text || chatId === undefined || chatId === null) return null;

  const match = text.match(/^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{8,64})$/);
  if (!match) return null;

  const username = u.message?.from?.username || u.message?.chat?.username || null;
  return {
    code: match[1],
    chatId: String(chatId),
    username,
  };
}

export async function pollTelegramStartUpdates(
  tokenOverride?: string | null,
): Promise<TelegramStartCommand[]> {
  const token = (tokenOverride ?? getDefaultBotToken()).trim();
  if (!token) return [];

  const tokenHash = hashToken(token);
  const currentOffset = updateOffsetsByHash.get(tokenHash) ?? 0;

  try {
    const url = new URL(`${TELEGRAM_API_BASE}/bot${token}/getUpdates`);
    if (currentOffset > 0) {
      url.searchParams.set('offset', String(currentOffset));
    }
    url.searchParams.set('limit', '25');
    url.searchParams.set('timeout', '0');

    const resp = await fetch(url.toString(), {
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) return [];

    const data = (await resp.json()) as {
      ok?: boolean;
      result?: Array<{ update_id?: number }>;
    };

    if (!data.ok || !Array.isArray(data.result)) return [];

    const commands: TelegramStartCommand[] = [];
    let nextOffset = currentOffset;
    for (const item of data.result) {
      if (typeof item.update_id === 'number' && item.update_id >= nextOffset) {
        nextOffset = item.update_id + 1;
      }
      const cmd = extractStartCommandFromUpdate(item);
      if (cmd) {
        commands.push(cmd);
      }
    }
    if (nextOffset > currentOffset) {
      updateOffsetsByHash.set(tokenHash, nextOffset);
    }
    return commands;
  } catch {
    return [];
  }
}

export function formatPeruDateTime(input: string | Date = new Date()): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })} PET`;
}

export function formatOutageMessage(params: {
  name: string;
  url: string;
  httpStatus: number | null;
  errorDetail: string;
  latencyMs: number;
}): string {
  const statusText = params.httpStatus ? `HTTP ${params.httpStatus}` : 'Sin respuesta';
  return [
    `<b>[CAÍDA DETECTADA] ${escapeTelegramHtml(params.name)}</b>`,
    `Hora: <b>${formatPeruDateTime()}</b>`,
    `URL: <code>${escapeTelegramHtml(params.url)}</code>`,
    `Estado: <b>${escapeTelegramHtml(statusText)}</b> (${params.latencyMs} ms)`,
    `Detalle: ${escapeTelegramHtml(params.errorDetail)}`,
    `Verificado por doble fallo consecutivo · LinkPulse`,
  ].join('\n');
}

export function formatRecoveryMessage(params: {
  name: string;
  url: string;
  httpStatus: number | null;
  latencyMs: number;
  downtimeSeconds: number;
}): string {
  return [
    `<b>[SITIO RECUPERADO] ${escapeTelegramHtml(params.name)}</b>`,
    `Hora: <b>${formatPeruDateTime()}</b>`,
    `URL: <code>${escapeTelegramHtml(params.url)}</code>`,
    `Estado: <b>HTTP ${params.httpStatus ?? 200} OK</b> (${params.latencyMs} ms)`,
    `Tiempo fuera de línea: <b>${escapeTelegramHtml(formatDowntimeHuman(params.downtimeSeconds))}</b>`,
    `LinkPulse Monitoreo Continuo`,
  ].join('\n');
}

export function formatSslExpiringMessage(params: {
  name: string;
  url: string;
  daysRemaining: number;
  issuer: string | null;
}): string {
  return [
    `<b>[ALERTA SSL] ${escapeTelegramHtml(params.name)}</b>`,
    `Hora: <b>${formatPeruDateTime()}</b>`,
    `URL: <code>${escapeTelegramHtml(params.url)}</code>`,
    `Vigencia restante: <b>${params.daysRemaining} días</b>`,
    `Emisor: ${escapeTelegramHtml(params.issuer || 'Desconocido')}`,
    `Renueva el certificado TLS antes del vencimiento · LinkPulse`,
  ].join('\n');
}

export function formatBrokenLinksMessage(params: {
  name: string;
  url: string;
  brokenCount: number;
  previousBroken: number | null;
  totalLinks: number;
  healthScore: number;
}): string {
  const deltaText =
    params.previousBroken !== null && params.brokenCount > params.previousBroken
      ? ` (+${params.brokenCount - params.previousBroken} nuevos)`
      : '';
  const brokenPct =
    params.totalLinks > 0 ? ((params.brokenCount / params.totalLinks) * 100).toFixed(1) : '0.0';
  return [
    `<b>[ENLACES ROTOS] ${escapeTelegramHtml(params.name)}</b>`,
    `Hora: <b>${formatPeruDateTime()}</b>`,
    `URL: <code>${escapeTelegramHtml(params.url)}</code>`,
    `Enlaces rotos: <b>${brokenPct}%</b> (${params.brokenCount}/${params.totalLinks})${escapeTelegramHtml(deltaText)}`,
    `Índice de salud: <b>${params.healthScore}/100</b>`,
    `Auditoría continua · LinkPulse`,
  ].join('\n');
}

export function formatHealthDigestMessage(
  monitors: MonitorRecord[],
  recentScans: ScanRecord[] = [],
): string {
  const total = monitors.length;
  const up = monitors.filter((m) => m.status === 'UP').length;
  const down = monitors.filter((m) => m.status === 'DOWN').length;
  const paused = monitors.filter((m) => m.is_paused).length;

  const latestBySite = new Map<string, ScanRecord>();
  for (const scan of recentScans) {
    if (scan.status !== 'COMPLETED') continue;
    const key = scan.target_url.trim();
    if (!latestBySite.has(key)) {
      latestBySite.set(key, scan);
    }
  }
  const scannedSites = Array.from(latestBySite.values());

  const lines = [`<b>[RESUMEN LINKPULSE]</b> · ${formatPeruDateTime()}`, ''];

  lines.push(`<b>Monitores 24/7 (${total})</b>`);
  if (total > 0) {
    lines.push(`Estado: <b>${up} UP</b> · ${down} DOWN · ${paused} Pausados`);
    for (const m of monitors.slice(0, 8)) {
      const score = m.last_health_score !== null ? ` · Salud ${m.last_health_score}/100` : '';
      const ssl = m.last_ssl_days !== null ? ` · SSL ${m.last_ssl_days}d` : '';
      const broken = m.last_broken_links !== null ? ` · Rotos ${m.last_broken_links}` : '';
      const checkedAt = m.last_checked_at ? ` · ${formatPeruDateTime(m.last_checked_at)}` : '';
      lines.push(
        `• <b>${escapeTelegramHtml(m.name)}</b> [${escapeTelegramHtml(m.status)}]${escapeTelegramHtml(score + broken + ssl + checkedAt)}`,
      );
    }
    if (monitors.length > 8) {
      lines.push(`… y ${monitors.length - 8} monitor(es) adicional(es).`);
    }
  } else {
    lines.push('Sin monitores configurados.');
  }

  lines.push('');
  lines.push(`<b>Escaneos recientes (${scannedSites.length} sitio${scannedSites.length === 1 ? '' : 's'})</b>`);

  if (scannedSites.length > 0) {
    const avgHealth = Math.round(
      scannedSites.reduce((acc, s) => acc + s.metrics.health_score, 0) / scannedSites.length,
    );
    const totalLinksChecked = scannedSites.reduce((acc, s) => acc + s.metrics.total_links, 0);
    const totalBroken = scannedSites.reduce((acc, s) => acc + s.metrics.broken_links, 0);
    const totalBrokenPct =
      totalLinksChecked > 0 ? ((totalBroken / totalLinksChecked) * 100).toFixed(1) : '0.0';

    lines.push(
      `Promedio: Salud <b>${avgHealth}/100</b> · Enlaces: <b>${totalLinksChecked}</b> · Rotos: <b>${totalBrokenPct}%</b> (${totalBroken})`,
    );

    for (const s of scannedSites.slice(0, 10)) {
      const links = s.links || [];
      const restricted = links.filter((l) => isLinkAccessRestricted(l)).length;
      const trulyBroken =
        links.length > 0
          ? links.filter((l) => l.is_broken && !isLinkAccessRestricted(l)).length
          : s.metrics.broken_links;
      const siteTotal = links.length || s.metrics.total_links;
      const valid = Math.max(0, siteTotal - trulyBroken - restricted);
      const validPct = siteTotal > 0 ? ((valid / siteTotal) * 100).toFixed(1) : '0.0';
      const sslText =
        s.ssl?.is_https && s.ssl.is_valid && s.ssl.days_remaining !== null
          ? ` · SSL ${s.ssl.days_remaining}d`
          : '';
      const restrText = restricted > 0 ? ` · ${restricted} restr.` : '';
      const modeTag = s.metrics.scan_mode === 'deep' ? 'Profundo' : 'Rápido';
      const horaPe = formatPeruDateTime(s.created_at);

      lines.push(`• <code>${escapeTelegramHtml(s.target_url.slice(0, 65))}</code>`);
      lines.push(
        `  ${escapeTelegramHtml(modeTag)} · ${horaPe} · Salud <b>${s.metrics.health_score}/100</b> · <b>${validPct}% OK</b> (${valid}/${siteTotal})${escapeTelegramHtml(restrText + sslText)}`,
      );
    }

    if (scannedSites.length > 10) {
      lines.push(`… y ${scannedSites.length - 10} sitio(s) escaneado(s) adicional(es).`);
    }
  } else {
    lines.push('Aún no tienes sitios auditados en tu cuenta.');
  }

  return lines.join('\n').slice(0, 4000);
}

export function formatWorkerAlertMessage(workerId: string, status: 'up' | 'down'): string {
  if (status === 'down') {
    return [
      `<b>[WORKER CAÍDO] ${escapeTelegramHtml(workerId)}</b>`,
      `Hora: <b>${formatPeruDateTime()}</b>`,
      `Estado Prometheus: <b>up == 0</b>`,
      `El worker dejó de procesar la cola de auditorías. Verifica el panel de Observabilidad.`,
    ].join('\n');
  }
  return [
    `<b>[WORKER RECUPERADO] ${escapeTelegramHtml(workerId)}</b>`,
    `Hora: <b>${formatPeruDateTime()}</b>`,
    `Estado Prometheus: <b>up == 1</b>`,
    `El worker retomó el procesamiento normal en LinkPulse.`,
  ].join('\n');
}

export function formatManualScanReportMessage(scan: ScanRecord): string {
  const sslText = !scan.ssl || !scan.ssl.is_https
    ? 'Solo HTTP (sin TLS)'
    : scan.ssl.is_valid && scan.ssl.days_remaining !== null
      ? `Válido (${scan.ssl.days_remaining} días restantes)`
      : `Inválido (${scan.ssl.error_message || 'Error TLS'})`;

  const links = scan.links || [];
  const restrictedList = links.filter((l) => isLinkAccessRestricted(l));
  const brokenList = links.filter((l) => l.is_broken && !isLinkAccessRestricted(l));
  const validList = links.filter((l) => !l.is_broken && !isLinkAccessRestricted(l));
  const totalCount = links.length > 0 ? links.length : scan.metrics.total_links;
  const brokenCount = links.length > 0 ? brokenList.length : scan.metrics.broken_links;
  const restrictedCount = restrictedList.length;
  const validCount =
    links.length > 0 ? validList.length : Math.max(0, totalCount - brokenCount);

  const pct = (count: number) =>
    totalCount > 0 ? `${((count / totalCount) * 100).toFixed(1)}%` : '0.0%';

  const measured = links.filter((l) => l.response_time_ms > 0);
  const avgLinkMs =
    measured.length > 0
      ? Math.round(measured.reduce((acc, l) => acc + l.response_time_ms, 0) / measured.length)
      : 0;

  const hsts = scan.security_headers['Strict-Transport-Security'] ? 'OK' : 'No';
  const xfo = scan.security_headers['X-Frame-Options'] ? 'OK' : 'No';
  const xcto = scan.security_headers['X-Content-Type-Options'] ? 'OK' : 'No';

  const typeCounts = new Map<string, number>();
  for (const l of links) {
    const label =
      l.tag_type === 'a'
        ? 'Enlaces'
        : l.tag_type === 'img'
          ? 'Imágenes'
          : l.tag_type === 'sitemap'
            ? 'Sitemap'
            : 'JS/CSS';
    typeCounts.set(label, (typeCounts.get(label) ?? 0) + 1);
  }
  const typeSummary = Array.from(typeCounts.entries())
    .map(([label, count]) => `${label}: <b>${pct(count)}</b> (${count})`)
    .join(' · ');

  const modeLabel = scan.metrics.scan_mode === 'deep' ? 'Profundo' : 'Rápido';
  const lines = [
    `<b>[RESUMEN DE ENLACES ESCANEADOS] LinkPulse</b>`,
    `Hora: <b>${formatPeruDateTime(scan.completed_at || scan.created_at)}</b>`,
    `Sitio: <code>${escapeTelegramHtml(scan.target_url)}</code>`,
    `Modo: <b>${modeLabel}</b> · Salud: <b>${scan.metrics.health_score}/100</b>`,
    '',
    `<b>Resultados (${totalCount} analizados):</b>`,
    `• Operativos: <b>${pct(validCount)}</b> (${validCount})`,
    `• Rotos: <b>${pct(brokenCount)}</b> (${brokenCount})`,
  ];

  if (restrictedCount > 0) {
    lines.push(`• Restringidos: <b>${pct(restrictedCount)}</b> (${restrictedCount})`);
  }

  if (typeSummary) {
    lines.push(`• Por tipo: ${typeSummary}`);
  }

  lines.push(
    '',
    `<b>Seguridad y rendimiento:</b>`,
    `• SSL/TLS: ${escapeTelegramHtml(sslText)}`,
    `• Cabeceras: HSTS ${hsts} · XFO ${xfo} · XCTO ${xcto}`,
    `• Duración: ${scan.metrics.scan_duration_ms ?? 0} ms${avgLinkMs > 0 ? ` · Prom/enlace: ${avgLinkMs} ms` : ''}`,
  );

  return lines.join('\n').slice(0, 4000);
}
