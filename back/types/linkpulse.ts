export type ScanStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';

export type LinkTagType = 'a' | 'img' | 'script' | 'link' | 'sitemap';

export interface LinkCheckResult {
  url: string;
  tag_type: LinkTagType;
  status_code: number | null;
  is_broken: boolean;
  access_restricted?: boolean;
  response_time_ms: number;
  error_detail: string | null;
}

export interface SslCheckResult {
  hostname: string;
  is_https: boolean;
  is_valid: boolean;
  issuer: string | null;
  subject: string | null;
  not_after: string | null;
  days_remaining: number | null;
  error_message: string | null;
}

export interface SecurityHeadersResult {
  'Strict-Transport-Security': string | null;
  'X-Frame-Options': string | null;
  'X-Content-Type-Options': string | null;
}

export type ScanLinkLimitOption = 50 | 100 | 150 | 300 | 1000 | 2500 | 10000;

export type ScanMode = 'quick' | 'deep';

export interface ScanProgressPoint {
  elapsed_ms: number;
  processed: number;
  valid: number;
  broken: number;
  restricted: number;
  latency_ms?: number;
  status?: 'ok' | 'slow' | 'broken' | 'restricted';
  label?: string;
}

export interface ScanProgressRecentLink {
  url: string;
  status_code: number | null;
  is_broken: boolean;
  access_restricted?: boolean;
  response_time_ms: number;
}

export interface ScanProgress {
  phase: 'fetching' | 'discovering' | 'verifying' | 'completed';
  processed_links: number;
  total_links: number;
  valid_links: number;
  broken_links: number;
  restricted_links: number;
  percent: number;
  elapsed_ms: number;
  avg_latency_ms?: number;
  recent_links?: ScanProgressRecentLink[];
  timeline: ScanProgressPoint[];
}

export interface ScanMetrics {
  total_links: number;
  valid_links: number;
  broken_links: number;
  restricted_links?: number;
  broken_ratio_pct: number;
  health_score: number;
  scan_duration_ms: number | null;
  detected_links?: number;
  max_links_applied?: number;
  links_truncated?: boolean;
  discovery_sources?: string[];
  scan_mode?: ScanMode;
  pages_crawled?: number;
}

export type ScanDiagnosticCode =
  | 'WAF_BLOCKED'
  | 'SPA_JS_ONLY'
  | 'TIMEOUT'
  | 'DNS_ERROR'
  | 'SSL_ERROR'
  | 'AUTH_REQUIRED'
  | 'HTTP_ERROR'
  | 'NON_HTML'
  | 'NETWORK_ERROR'
  | 'PRIVATE_NETWORK';

export interface ScanDiagnostic {
  code: ScanDiagnosticCode;
  severity: 'error' | 'warning';
  title: string;
  summary: string;
  evidence: string;
  recommendation: string;
  http_status?: number | null;
}

export interface ScanRecord {
  job_id: string;
  target_url: string;
  status: ScanStatus;
  source: 'cache' | 'worker';
  cache_hit: boolean;
  worker_id: string | null;
  metrics: ScanMetrics;
  security_headers: SecurityHeadersResult;
  ssl: SslCheckResult | null;
  links: LinkCheckResult[];
  error_message: string | null;
  diagnostic?: ScanDiagnostic | null;
  progress?: ScanProgress | null;
  created_at: string;
  completed_at: string | null;
}

export interface WorkerReplicaStatus {
  id: string;
  status: 'up' | 'down';
  jobs_processed: number;
  active_jobs: number;
  cpu_pct: number;
  memory_mb: number;
}

export interface AlertRuleStatus {
  uid: string;
  title: string;
  expression: string;
  state: 'normal' | 'firing';
  severity: 'critical' | 'warning';
  detail: string;
}

export interface ContainerMetricStatus {
  name: string;
  role: 'proxy' | 'api' | 'worker' | 'cache' | 'database' | 'monitoring';
  network: string;
  up: 0 | 1;
  cpu_pct: number;
  memory_mb: number;
  memory_limit_mb: number;
}

export interface ContainerTelemetryPoint {
  timestamp: string;
  label: string;
  total_cpu_pct: number;
  workers_cpu_pct: number;
  core_cpu_pct: number;
  total_memory_mb: number;
  containers_up: number;
  containers_total: number;
  worker1_cpu_pct: number;
  worker2_cpu_pct: number;
  worker1_memory_mb: number;
  worker2_memory_mb: number;
}

export interface ObservabilitySummary {
  services: Array<{
    name: string;
    network: string;
    up: 0 | 1;
    cpu_pct: number;
    memory_mb: number;
  }>;
  workers: WorkerReplicaStatus[];
  container_telemetry: {
    source: 'prometheus_api' | 'prometheus_metrics';
    prometheus_endpoint: string;
    grafana_url: string | null;
    scrape_interval_sec: number;
    containers: ContainerMetricStatus[];
    series: ContainerTelemetryPoint[];
  };
  totals: {
    scans_completed: number;
    scans_failed: number;
    broken_links_found: number;
    cache_hits: number;
    cache_misses: number;
    cache_hit_ratio_pct: number;
    queue_depth: number;
    cache_keys: number;
    p95_duration_ms: number;
    min_ssl_days_remaining: number | null;
    latest_broken_ratio_pct: number;
    latest_health_score: number | null;
  };
  recent_durations_ms: Array<{
    job_id: string;
    target: string;
    duration_ms: number;
    source: 'cache' | 'worker';
    timestamp: string;
  }>;
  alerts: AlertRuleStatus[];
  logs: Array<{
    timestamp: string;
    service: string;
    level: 'INFO' | 'WARN' | 'ERROR';
    message: string;
  }>;
}

export interface BundleFileMeta {
  path: string;
  size: number;
  category: string;
}

export type MonitorStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'PAUSED' | 'UNKNOWN';

export interface MonitorRecord {
  id: number;
  name: string;
  url: string;
  is_paused: boolean;
  status: MonitorStatus;
  uptime_interval_min: number;
  audit_interval_hours: number;
  ssl_alert_days: number;
  consecutive_failures: number;
  total_checks: number;
  successful_checks: number;
  uptime_pct: number | null;
  last_http_status: number | null;
  last_latency_ms: number | null;
  last_health_score: number | null;
  last_broken_links: number | null;
  last_ssl_days: number | null;
  last_error: string | null;
  down_since: string | null;
  last_checked_at: string | null;
  next_check_at: string | null;
  last_audited_at: string | null;
  next_audit_at: string | null;
  created_at: string;
}

export interface MonitorInput {
  name: string;
  url: string;
  uptime_interval_min: number;
  audit_interval_hours: number;
  ssl_alert_days: number;
  is_paused?: boolean;
}

export type IncidentEventType =
  | 'OUTAGE'
  | 'RECOVERY'
  | 'SSL_EXPIRING'
  | 'BROKEN_LINKS'
  | 'DIGEST'
  | 'WORKER_DOWN'
  | 'WORKER_UP'
  | 'MANUAL_REPORT'
  | 'TEST';

export interface IncidentRecord {
  id: number;
  monitor_id: number | null;
  event_type: IncidentEventType;
  severity: 'critical' | 'warning' | 'resolved' | 'info';
  title: string;
  detail: string;
  target_url: string | null;
  downtime_seconds: number | null;
  telegram_status: 'sent' | 'failed' | 'skipped';
  telegram_error: string | null;
  created_at: string;
}

export interface UserAlertPreferences {
  alert_outage_recovery: boolean;
  alert_ssl_expiring: boolean;
  alert_broken_links: boolean;
  alert_digest: boolean;
  alert_worker_down: boolean;
  digest_interval_hours: number;
}

export interface TelegramDetectedChat {
  chat_id: string;
  type: string;
  title: string;
  username: string | null;
  last_message_at: string | null;
}

export interface TelegramBotTestResult {
  ok: boolean;
  bot?: {
    id: number | null;
    first_name: string | null;
    username: string | null;
    bot_url: string | null;
    can_join_groups: boolean;
  };
  recent_chats: TelegramDetectedChat[];
  updates_warning?: string | null;
  detail?: string;
}

export interface UserAccountStats {
  monitors_total: number;
  monitors_up: number;
  monitors_down: number;
  scans_total: number;
  incidents_total: number;
  telegram_sent_total: number;
}

export interface UserAccountSummary {
  id: number;
  uid: string;
  email: string;
  display_name: string | null;
  photo_url: string | null;
  created_at: string;
  telegram: {
    bot_configured: boolean;
    uses_custom_bot: boolean;
    bot_token_masked: string | null;
    bot_username: string | null;
    linked: boolean;
    chat_id: string | null;
    username: string | null;
    verified: boolean;
    active_link_code: string | null;
    link_url: string | null;
    link_expires_at: string | null;
  };
  preferences: UserAlertPreferences;
  last_digest_sent_at: string | null;
  stats: UserAccountStats;
}
