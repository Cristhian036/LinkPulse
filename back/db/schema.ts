import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  LinkCheckResult,
  SecurityHeadersResult,
  SslCheckResult,
} from '../types/linkpulse.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  photoUrl: text('photo_url'),
  passwordHash: text('password_hash'),
  authProvider: text('auth_provider').notNull().default('google'),
  telegramBotTokenEnc: text('telegram_bot_token_enc'),
  telegramBotUsername: text('telegram_bot_username'),
  telegramChatId: text('telegram_chat_id'),
  telegramUsername: text('telegram_username'),
  telegramVerified: boolean('telegram_verified').notNull().default(false),
  alertOutageRecovery: boolean('alert_outage_recovery').notNull().default(true),
  alertSslExpiring: boolean('alert_ssl_expiring').notNull().default(true),
  alertBrokenLinks: boolean('alert_broken_links').notNull().default(true),
  alertDigest: boolean('alert_digest').notNull().default(true),
  alertWorkerDown: boolean('alert_worker_down').notNull().default(true),
  digestIntervalHours: integer('digest_interval_hours').notNull().default(24),
  lastDigestSentAt: timestamp('last_digest_sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const monitors = pgTable('monitors', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  url: text('url').notNull(),
  isPaused: boolean('is_paused').notNull().default(false),
  status: text('status').notNull().default('UNKNOWN'),
  uptimeIntervalMin: integer('uptime_interval_min').notNull().default(5),
  auditIntervalHours: integer('audit_interval_hours').notNull().default(6),
  sslAlertDays: integer('ssl_alert_days').notNull().default(15),
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  totalChecks: integer('total_checks').notNull().default(0),
  successfulChecks: integer('successful_checks').notNull().default(0),
  lastHttpStatus: integer('last_http_status'),
  lastLatencyMs: integer('last_latency_ms'),
  lastHealthScore: integer('last_health_score'),
  lastBrokenLinks: integer('last_broken_links'),
  lastSslDays: integer('last_ssl_days'),
  lastError: text('last_error'),
  downSince: timestamp('down_since', { withTimezone: true }),
  lastAlertSentAt: timestamp('last_alert_sent_at', { withTimezone: true }),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  nextCheckAt: timestamp('next_check_at', { withTimezone: true }),
  lastAuditedAt: timestamp('last_audited_at', { withTimezone: true }),
  nextAuditAt: timestamp('next_audit_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_monitors_user_created').on(table.userId, table.createdAt),
  index('idx_monitors_due_uptime').on(table.isPaused, table.nextCheckAt),
  index('idx_monitors_due_audit').on(table.isPaused, table.nextAuditAt),
]);

export const scans = pgTable('scans', {
  id: serial('id').primaryKey(),
  jobId: text('job_id').notNull().unique(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  monitorId: integer('monitor_id').references(() => monitors.id, { onDelete: 'set null' }),
  targetUrl: text('target_url').notNull(),
  status: text('status').notNull(),
  scanMode: text('scan_mode').notNull().default('quick'),
  source: text('source').notNull().default('worker'),
  cacheHit: boolean('cache_hit').notNull().default(false),
  workerId: text('worker_id'),
  healthScore: integer('health_score').notNull().default(0),
  totalLinks: integer('total_links').notNull().default(0),
  validLinks: integer('valid_links').notNull().default(0),
  brokenLinks: integer('broken_links').notNull().default(0),
  brokenRatioPct: doublePrecision('broken_ratio_pct').notNull().default(0),
  scanDurationMs: integer('scan_duration_ms'),
  securityHeaders: jsonb('security_headers').$type<SecurityHeadersResult>().notNull(),
  ssl: jsonb('ssl').$type<SslCheckResult | null>(),
  links: jsonb('links').$type<LinkCheckResult[]>().notNull(),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, (table) => [
  index('idx_scans_user_created').on(table.userId, table.createdAt),
  index('idx_scans_user_target_created').on(table.userId, table.targetUrl, table.createdAt),
]);

export const incidents = pgTable('incidents', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  monitorId: integer('monitor_id').references(() => monitors.id, { onDelete: 'set null' }),
  eventType: text('event_type').notNull(),
  severity: text('severity').notNull().default('info'),
  title: text('title').notNull(),
  detail: text('detail').notNull(),
  targetUrl: text('target_url'),
  downtimeSeconds: integer('downtime_seconds'),
  telegramStatus: text('telegram_status').notNull().default('skipped'),
  telegramError: text('telegram_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_incidents_user_created').on(table.userId, table.createdAt),
]);

export const telegramLinkCodes = pgTable('telegram_link_codes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  code: text('code').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  monitors: many(monitors),
  scans: many(scans),
  incidents: many(incidents),
  telegramLinkCodes: many(telegramLinkCodes),
}));

export const monitorsRelations = relations(monitors, ({ one, many }) => ({
  owner: one(users, {
    fields: [monitors.userId],
    references: [users.id],
  }),
  scans: many(scans),
  incidents: many(incidents),
}));

export const scansRelations = relations(scans, ({ one }) => ({
  owner: one(users, {
    fields: [scans.userId],
    references: [users.id],
  }),
  monitor: one(monitors, {
    fields: [scans.monitorId],
    references: [monitors.id],
  }),
}));

export const incidentsRelations = relations(incidents, ({ one }) => ({
  owner: one(users, {
    fields: [incidents.userId],
    references: [users.id],
  }),
  monitor: one(monitors, {
    fields: [incidents.monitorId],
    references: [monitors.id],
  }),
}));

export const telegramLinkCodesRelations = relations(telegramLinkCodes, ({ one }) => ({
  owner: one(users, {
    fields: [telegramLinkCodes.userId],
    references: [users.id],
  }),
}));
