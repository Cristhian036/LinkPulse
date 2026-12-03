import crypto from 'node:crypto';
import { and, count, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  incidents,
  monitors,
  scans,
  telegramLinkCodes,
  users,
} from './schema.ts';
import type {
  IncidentEventType,
  IncidentRecord,
  MonitorRecord,
  MonitorStatus,
  ScanRecord,
  ScanStatus,
  UserAccountStats,
} from '../types/linkpulse.ts';

export type DbUser = typeof users.$inferSelect;
export type DbMonitor = typeof monitors.$inferSelect;
export type DbIncident = typeof incidents.$inferSelect;
export type DbScan = typeof scans.$inferSelect;

export function serializeMonitor(row: DbMonitor): MonitorRecord {
  const uptimePct =
    row.totalChecks > 0
      ? Number(((row.successfulChecks / row.totalChecks) * 100).toFixed(2))
      : null;

  return {
    id: row.id,
    name: row.name,
    url: row.url,
    is_paused: row.isPaused,
    status: (row.isPaused ? 'PAUSED' : row.status) as MonitorStatus,
    uptime_interval_min: row.uptimeIntervalMin,
    audit_interval_hours: row.auditIntervalHours,
    ssl_alert_days: row.sslAlertDays,
    consecutive_failures: row.consecutiveFailures,
    total_checks: row.totalChecks,
    successful_checks: row.successfulChecks,
    uptime_pct: uptimePct,
    last_http_status: row.lastHttpStatus,
    last_latency_ms: row.lastLatencyMs,
    last_health_score: row.lastHealthScore,
    last_broken_links: row.lastBrokenLinks,
    last_ssl_days: row.lastSslDays,
    last_error: row.lastError,
    down_since: row.downSince ? row.downSince.toISOString() : null,
    last_checked_at: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
    next_check_at: row.nextCheckAt ? row.nextCheckAt.toISOString() : null,
    last_audited_at: row.lastAuditedAt ? row.lastAuditedAt.toISOString() : null,
    next_audit_at: row.nextAuditAt ? row.nextAuditAt.toISOString() : null,
    created_at: row.createdAt.toISOString(),
  };
}

export function serializeIncident(row: DbIncident): IncidentRecord {
  return {
    id: row.id,
    monitor_id: row.monitorId,
    event_type: row.eventType as IncidentEventType,
    severity: row.severity as IncidentRecord['severity'],
    title: row.title,
    detail: row.detail,
    target_url: row.targetUrl,
    downtime_seconds: row.downtimeSeconds,
    telegram_status: row.telegramStatus as IncidentRecord['telegram_status'],
    telegram_error: row.telegramError,
    created_at: row.createdAt.toISOString(),
  };
}

export function serializeScan(row: DbScan): ScanRecord {
  return {
    job_id: row.jobId,
    target_url: row.targetUrl,
    status: row.status as ScanStatus,
    source: row.source === 'cache' ? 'cache' : 'worker',
    cache_hit: row.cacheHit,
    worker_id: row.workerId,
    metrics: {
      total_links: row.totalLinks,
      valid_links: row.validLinks,
      broken_links: row.brokenLinks,
      broken_ratio_pct: row.brokenRatioPct,
      health_score: row.healthScore,
      scan_duration_ms: row.scanDurationMs,
      scan_mode: row.scanMode === 'deep' ? 'deep' : 'quick',
    },
    security_headers: row.securityHeaders,
    ssl: row.ssl,
    links: row.links,
    error_message: row.errorMessage,
    created_at: row.createdAt.toISOString(),
    completed_at: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName: string | null,
  photoUrl: string | null,
): Promise<DbUser> {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName,
        photoUrl,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: sql`COALESCE(NULLIF(${users.displayName}, ''), ${displayName})`,
          photoUrl: sql`COALESCE(${photoUrl}, ${users.photoUrl})`,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('No se pudo sincronizar la cuenta de usuario.', { cause: error });
  }
}

export async function getUserById(userId: number): Promise<DbUser | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in getUserById:', error);
    throw new Error('No se pudo consultar el perfil del usuario.', { cause: error });
  }
}

export async function getUserByEmail(normalizedEmail: string): Promise<DbUser | null> {
  try {
    const rows = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.email}) = ${normalizedEmail}`)
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in getUserByEmail:', error);
    throw new Error('No se pudo consultar el usuario por correo.', { cause: error });
  }
}

export async function createLocalUser(params: {
  email: string;
  displayName: string;
  passwordHash: string;
}): Promise<DbUser> {
  try {
    const uid = `local:${crypto.randomUUID()}`;
    const rows = await db
      .insert(users)
      .values({
        uid,
        email: params.email,
        displayName: params.displayName,
        passwordHash: params.passwordHash,
        authProvider: 'password',
        updatedAt: new Date(),
      })
      .returning();
    return rows[0];
  } catch (error) {
    console.error('Database query failed in createLocalUser:', error);
    throw new Error('No se pudo crear la cuenta de usuario.', { cause: error });
  }
}

export async function updateUserProfile(
  userId: number,
  displayName: string,
): Promise<DbUser | null> {
  try {
    const rows = await db
      .update(users)
      .set({
        displayName,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in updateUserProfile:', error);
    throw new Error('No se pudo actualizar el nombre del perfil.', { cause: error });
  }
}

export async function getUserAccountStats(userId: number): Promise<UserAccountStats> {
  try {
    const [userMonitors, scanCountRows, incidentCountRows, sentCountRows] = await Promise.all([
      db
        .select({ status: monitors.status, isPaused: monitors.isPaused })
        .from(monitors)
        .where(eq(monitors.userId, userId)),
      db.select({ total: count() }).from(scans).where(eq(scans.userId, userId)),
      db.select({ total: count() }).from(incidents).where(eq(incidents.userId, userId)),
      db
        .select({ total: count() })
        .from(incidents)
        .where(and(eq(incidents.userId, userId), eq(incidents.telegramStatus, 'sent'))),
    ]);

    const monitorsUp = userMonitors.filter((m) => !m.isPaused && m.status === 'UP').length;
    const monitorsDown = userMonitors.filter((m) => !m.isPaused && m.status === 'DOWN').length;

    return {
      monitors_total: userMonitors.length,
      monitors_up: monitorsUp,
      monitors_down: monitorsDown,
      scans_total: Number(scanCountRows[0]?.total ?? 0),
      incidents_total: Number(incidentCountRows[0]?.total ?? 0),
      telegram_sent_total: Number(sentCountRows[0]?.total ?? 0),
    };
  } catch (error) {
    console.error('Database query failed in getUserAccountStats:', error);
    return {
      monitors_total: 0,
      monitors_up: 0,
      monitors_down: 0,
      scans_total: 0,
      incidents_total: 0,
      telegram_sent_total: 0,
    };
  }
}

export async function updateUserTelegramSettings(
  userId: number,
  patch: {
    telegramBotTokenEnc?: string | null;
    telegramBotUsername?: string | null;
    telegramChatId?: string | null;
    telegramUsername?: string | null;
    telegramVerified?: boolean;
    alertOutageRecovery?: boolean;
    alertSslExpiring?: boolean;
    alertBrokenLinks?: boolean;
    alertDigest?: boolean;
    alertWorkerDown?: boolean;
    digestIntervalHours?: number;
    lastDigestSentAt?: Date | null;
  },
): Promise<DbUser | null> {
  try {
    const rows = await db
      .update(users)
      .set({
        ...patch,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();

    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in updateUserTelegramSettings:', error);
    throw new Error('No se pudo actualizar la configuración de Telegram.', { cause: error });
  }
}

export async function getUsersSubscribedToWorkerAlerts(): Promise<DbUser[]> {
  try {
    return await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.alertWorkerDown, true),
          eq(users.telegramVerified, true),
        ),
      );
  } catch (error) {
    console.error('Database query failed in getUsersSubscribedToWorkerAlerts:', error);
    throw new Error('No se pudieron consultar suscripciones de alertas de workers.', { cause: error });
  }
}

export async function getUsersWithDigestEnabled(): Promise<DbUser[]> {
  try {
    return await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.alertDigest, true),
          eq(users.telegramVerified, true),
        ),
      );
  } catch (error) {
    console.error('Database query failed in getUsersWithDigestEnabled:', error);
    throw new Error('No se pudieron consultar resúmenes periódicos.', { cause: error });
  }
}

export async function createTelegramLinkCode(
  userId: number,
  code: string,
  expiresAt: Date,
): Promise<void> {
  try {
    await db.insert(telegramLinkCodes).values({
      userId,
      code,
      expiresAt,
    });
  } catch (error) {
    console.error('Database query failed in createTelegramLinkCode:', error);
    throw new Error('No se pudo generar el código de vinculación.', { cause: error });
  }
}

export async function getLatestActiveLinkCode(
  userId: number,
): Promise<{ code: string; expiresAt: Date } | null> {
  try {
    const now = new Date();
    const rows = await db
      .select()
      .from(telegramLinkCodes)
      .where(
        and(
          eq(telegramLinkCodes.userId, userId),
          isNull(telegramLinkCodes.usedAt),
          gt(telegramLinkCodes.expiresAt, now),
        ),
      )
      .orderBy(desc(telegramLinkCodes.createdAt))
      .limit(1);

    if (!rows[0]) return null;
    return { code: rows[0].code, expiresAt: rows[0].expiresAt };
  } catch (error) {
    console.error('Database query failed in getLatestActiveLinkCode:', error);
    throw new Error('No se pudo verificar el código activo de Telegram.', { cause: error });
  }
}

export async function consumeTelegramLinkCode(
  code: string,
  chatId: string,
  username: string | null,
): Promise<DbUser | null> {
  try {
    const now = new Date();
    const rows = await db
      .select()
      .from(telegramLinkCodes)
      .where(
        and(
          eq(telegramLinkCodes.code, code),
          isNull(telegramLinkCodes.usedAt),
          gt(telegramLinkCodes.expiresAt, now),
        ),
      )
      .limit(1);

    const record = rows[0];
    if (!record) return null;

    await db
      .update(telegramLinkCodes)
      .set({ usedAt: now })
      .where(eq(telegramLinkCodes.id, record.id));

    const updated = await db
      .update(users)
      .set({
        telegramChatId: chatId,
        telegramUsername: username,
        telegramVerified: true,
        updatedAt: now,
      })
      .where(eq(users.id, record.userId))
      .returning();

    return updated[0] ?? null;
  } catch (error) {
    console.error('Database query failed in consumeTelegramLinkCode:', error);
    throw new Error('No se pudo completar la vinculación con Telegram.', { cause: error });
  }
}

export async function listMonitorsByUser(userId: number): Promise<DbMonitor[]> {
  try {
    return await db
      .select()
      .from(monitors)
      .where(eq(monitors.userId, userId))
      .orderBy(desc(monitors.createdAt));
  } catch (error) {
    console.error('Database query failed in listMonitorsByUser:', error);
    throw new Error('No se pudo cargar la lista de monitores.', { cause: error });
  }
}

export async function getMonitorByIdForUser(
  monitorId: number,
  userId: number,
): Promise<DbMonitor | null> {
  try {
    const rows = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.id, monitorId), eq(monitors.userId, userId)))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in getMonitorByIdForUser:', error);
    throw new Error('No se pudo consultar el monitor seleccionado.', { cause: error });
  }
}

export async function createMonitor(
  userId: number,
  input: {
    name: string;
    url: string;
    uptimeIntervalMin: number;
    auditIntervalHours: number;
    sslAlertDays: number;
    isPaused: boolean;
  },
): Promise<DbMonitor> {
  try {
    const now = new Date();
    const rows = await db
      .insert(monitors)
      .values({
        userId,
        name: input.name,
        url: input.url,
        uptimeIntervalMin: input.uptimeIntervalMin,
        auditIntervalHours: input.auditIntervalHours,
        sslAlertDays: input.sslAlertDays,
        isPaused: input.isPaused,
        status: input.isPaused ? 'PAUSED' : 'UNKNOWN',
        nextCheckAt: now,
        nextAuditAt: now,
        updatedAt: now,
      })
      .returning();
    return rows[0];
  } catch (error) {
    console.error('Database query failed in createMonitor:', error);
    throw new Error('No se pudo registrar el monitor en la base de datos.', { cause: error });
  }
}

export async function updateMonitorForUser(
  monitorId: number,
  userId: number,
  patch: Partial<{
    name: string;
    url: string;
    isPaused: boolean;
    status: string;
    uptimeIntervalMin: number;
    auditIntervalHours: number;
    sslAlertDays: number;
    nextCheckAt: Date | null;
    nextAuditAt: Date | null;
  }>,
): Promise<DbMonitor | null> {
  try {
    const rows = await db
      .update(monitors)
      .set({
        ...patch,
        updatedAt: new Date(),
      })
      .where(and(eq(monitors.id, monitorId), eq(monitors.userId, userId)))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in updateMonitorForUser:', error);
    throw new Error('No se pudo actualizar el monitor.', { cause: error });
  }
}

export async function updateMonitorRuntimeState(
  monitorId: number,
  patch: Partial<typeof monitors.$inferInsert>,
): Promise<DbMonitor | null> {
  try {
    const rows = await db
      .update(monitors)
      .set({
        ...patch,
        updatedAt: new Date(),
      })
      .where(eq(monitors.id, monitorId))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in updateMonitorRuntimeState:', error);
    throw new Error('No se pudo guardar el resultado del monitoreo.', { cause: error });
  }
}

export async function deleteMonitorForUser(
  monitorId: number,
  userId: number,
): Promise<boolean> {
  try {
    const rows = await db
      .delete(monitors)
      .where(and(eq(monitors.id, monitorId), eq(monitors.userId, userId)))
      .returning({ id: monitors.id });
    return rows.length > 0;
  } catch (error) {
    console.error('Database query failed in deleteMonitorForUser:', error);
    throw new Error('No se pudo eliminar el monitor.', { cause: error });
  }
}

export async function getDueUptimeMonitors(now: Date, limit = 12): Promise<DbMonitor[]> {
  try {
    return await db
      .select()
      .from(monitors)
      .where(
        and(
          eq(monitors.isPaused, false),
          or(isNull(monitors.nextCheckAt), lte(monitors.nextCheckAt, now)),
        ),
      )
      .limit(limit);
  } catch (error) {
    console.error('Database query failed in getDueUptimeMonitors:', error);
    throw new Error('No se pudieron obtener monitores pendientes de chequeo.', { cause: error });
  }
}

export async function getDueAuditMonitors(now: Date, limit = 6): Promise<DbMonitor[]> {
  try {
    return await db
      .select()
      .from(monitors)
      .where(
        and(
          eq(monitors.isPaused, false),
          or(isNull(monitors.nextAuditAt), lte(monitors.nextAuditAt, now)),
        ),
      )
      .limit(limit);
  } catch (error) {
    console.error('Database query failed in getDueAuditMonitors:', error);
    throw new Error('No se pudieron obtener monitores pendientes de auditoría.', { cause: error });
  }
}

export async function saveScanToDb(
  record: ScanRecord,
  userId: number | null,
  monitorId: number | null = null,
): Promise<void> {
  try {
    await db
      .insert(scans)
      .values({
        jobId: record.job_id,
        userId,
        monitorId,
        targetUrl: record.target_url,
        status: record.status,
        scanMode: record.metrics.scan_mode ?? 'quick',
        source: record.source,
        cacheHit: record.cache_hit,
        workerId: record.worker_id,
        healthScore: record.metrics.health_score,
        totalLinks: record.metrics.total_links,
        validLinks: record.metrics.valid_links,
        brokenLinks: record.metrics.broken_links,
        brokenRatioPct: record.metrics.broken_ratio_pct,
        scanDurationMs: record.metrics.scan_duration_ms,
        securityHeaders: record.security_headers,
        ssl: record.ssl,
        links: record.links,
        errorMessage: record.error_message,
        createdAt: new Date(record.created_at),
        completedAt: record.completed_at ? new Date(record.completed_at) : null,
      })
      .onConflictDoUpdate({
        target: scans.jobId,
        set: {
          status: record.status,
          scanMode: record.metrics.scan_mode ?? 'quick',
          source: record.source,
          cacheHit: record.cache_hit,
          workerId: record.worker_id,
          healthScore: record.metrics.health_score,
          totalLinks: record.metrics.total_links,
          validLinks: record.metrics.valid_links,
          brokenLinks: record.metrics.broken_links,
          brokenRatioPct: record.metrics.broken_ratio_pct,
          scanDurationMs: record.metrics.scan_duration_ms,
          securityHeaders: record.security_headers,
          ssl: record.ssl,
          links: record.links,
          errorMessage: record.error_message,
          completedAt: record.completed_at ? new Date(record.completed_at) : null,
        },
      });
  } catch (error) {
    console.error('Database query failed in saveScanToDb:', error);
    throw new Error('No se pudo guardar el escaneo en PostgreSQL.', { cause: error });
  }
}

export async function listScansForUser(userId: number, limit = 30): Promise<ScanRecord[]> {
  try {
    const rows = await db
      .select()
      .from(scans)
      .where(eq(scans.userId, userId))
      .orderBy(desc(scans.createdAt))
      .limit(limit);
    return rows.map(serializeScan);
  } catch (error) {
    console.error('Database query failed in listScansForUser:', error);
    throw new Error('No se pudo cargar el historial de escaneos.', { cause: error });
  }
}

export async function getScanByJobIdForUser(
  jobId: string,
  userId: number,
): Promise<ScanRecord | null> {
  try {
    const rows = await db
      .select()
      .from(scans)
      .where(and(eq(scans.jobId, jobId), eq(scans.userId, userId)))
      .limit(1);
    return rows[0] ? serializeScan(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed in getScanByJobIdForUser:', error);
    throw new Error('No se pudo consultar el escaneo solicitado.', { cause: error });
  }
}

export async function deleteScansForUser(
  userId: number,
  targetUrl?: string,
): Promise<number> {
  try {
    const whereClause = targetUrl
      ? and(eq(scans.userId, userId), eq(scans.targetUrl, targetUrl))
      : eq(scans.userId, userId);
    const deleted = await db
      .delete(scans)
      .where(whereClause)
      .returning({ id: scans.id });
    return deleted.length;
  } catch (error) {
    console.error('Database query failed in deleteScansForUser:', error);
    throw new Error('No se pudo limpiar el historial de escaneos.', { cause: error });
  }
}

export async function pruneOldScanLinks(retentionDays = 30): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  try {
    const updated = await db
      .update(scans)
      .set({ links: [] })
      .where(and(lte(scans.createdAt, cutoff), sql`jsonb_array_length(${scans.links}) > 0`))
      .returning({ id: scans.id });
    return updated.length;
  } catch (error) {
    console.error('Database query failed in pruneOldScanLinks:', error);
    return 0;
  }
}

export async function createIncident(input: {
  userId: number;
  monitorId?: number | null;
  eventType: IncidentEventType;
  severity: 'critical' | 'warning' | 'resolved' | 'info';
  title: string;
  detail: string;
  targetUrl?: string | null;
  downtimeSeconds?: number | null;
  telegramStatus: 'sent' | 'failed' | 'skipped';
  telegramError?: string | null;
}): Promise<DbIncident> {
  try {
    const rows = await db
      .insert(incidents)
      .values({
        userId: input.userId,
        monitorId: input.monitorId ?? null,
        eventType: input.eventType,
        severity: input.severity,
        title: input.title,
        detail: input.detail,
        targetUrl: input.targetUrl ?? null,
        downtimeSeconds: input.downtimeSeconds ?? null,
        telegramStatus: input.telegramStatus,
        telegramError: input.telegramError ?? null,
      })
      .returning();
    return rows[0];
  } catch (error) {
    console.error('Database query failed in createIncident:', error);
    throw new Error('No se pudo registrar el incidente en el historial.', { cause: error });
  }
}

export async function listIncidentsForUser(
  userId: number,
  limit = 40,
): Promise<IncidentRecord[]> {
  try {
    const rows = await db
      .select()
      .from(incidents)
      .where(eq(incidents.userId, userId))
      .orderBy(desc(incidents.createdAt))
      .limit(limit);
    return rows.map(serializeIncident);
  } catch (error) {
    console.error('Database query failed in listIncidentsForUser:', error);
    throw new Error('No se pudo cargar el historial de incidentes.', { cause: error });
  }
}
