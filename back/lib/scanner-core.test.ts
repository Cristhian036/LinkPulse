import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeLinkContext,
  buildScanHistoryChartData,
  calculateHealthMetrics,
  computeP95,
  computeSessionSummary,
  extractLinksFromHtml,
  formatPrometheusMetrics,
  generateScanCsv,
  isPrivateOrReservedIp,
  validateScanUrl,
} from './scanner-core';
import {
  formatHealthDigestMessage,
  formatManualScanReportMessage,
} from './telegram';
import type { ScanRecord } from '../types/linkpulse';

test('anti-SSRF blocks private, loopback, and cloud metadata IP addresses', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.24.0.12'), true);
  assert.equal(isPrivateOrReservedIp('172.16.4.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.55'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

  assert.equal(validateScanUrl('http://127.0.0.1:8000').ok, false);
  assert.equal(validateScanUrl('http://169.254.169.254/latest/meta-data/').ok, false);
  assert.equal(validateScanUrl('http://192.168.0.1/admin').ok, false);
  assert.equal(validateScanUrl('http://localhost:3000').ok, false);
  assert.equal(validateScanUrl('ftp://example.com').ok, false);
});

test('anti-SSRF explicitly allows internal demo-site and valid public URLs', () => {
  const demo = validateScanUrl('http://demo-site');
  assert.equal(demo.ok, true);
  assert.equal(demo.isDemoSite, true);
  assert.equal(demo.normalizedUrl, 'http://demo-site/');

  const pub = validateScanUrl('https://example.com/docs');
  assert.equal(pub.ok, true);
  assert.equal(pub.isDemoSite, false);
  assert.equal(pub.normalizedUrl, 'https://example.com/docs');
});

test('extractLinksFromHtml extracts a[href] and img[src], deduplicates, and ignores fragments/mailto/javascript', () => {
  const html = `
    <a href="/docs">Docs</a>
    <a href="/docs#intro">Docs dup</a>
    <a href="mailto:test@example.com">Mail</a>
    <a href="javascript:alert(1)">XSS</a>
    <img src="/assets/logo.svg" />
    <img src="https://cdn.example.org/banner.png" />
  `;
  const links = extractLinksFromHtml(html, 'http://demo-site/', 50);
  assert.equal(links.length, 3);
  assert.deepEqual(
    links.map((l) => `${l.tag_type}:${l.url}`),
    [
      'a:http://demo-site/docs',
      'img:http://demo-site/assets/logo.svg',
      'img:https://cdn.example.org/banner.png',
    ],
  );
});

test('calculateHealthMetrics computes broken_ratio_pct and health_score accurately', () => {
  const metrics = calculateHealthMetrics(
    [
      { url: 'https://a.test/1', tag_type: 'a', status_code: 200, is_broken: false, response_time_ms: 40, error_detail: null },
      { url: 'https://a.test/2', tag_type: 'a', status_code: 404, is_broken: true, response_time_ms: 35, error_detail: 'HTTP 404' },
    ],
    {
      hostname: 'a.test',
      is_https: true,
      is_valid: true,
      issuer: "Let's Encrypt",
      subject: 'a.test',
      not_after: '2027-02-01T00:00:00.000Z',
      days_remaining: 60,
      error_message: null,
    },
    {
      'Strict-Transport-Security': 'max-age=31536000',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': null,
    },
    180,
  );

  // 50% valid links -> 30 pts; valid SSL >= 30d -> 25 pts; 2/3 headers -> 10 pts => 65
  assert.equal(metrics.broken_ratio_pct, 50);
  assert.equal(metrics.health_score, 65);
  assert.equal(metrics.valid_links, 1);
  assert.equal(metrics.broken_links, 1);
});

test('generateScanCsv neutralizes CSV formula injection and formats columns cleanly', () => {
  const scan: ScanRecord = {
    job_id: 'job-1',
    target_url: 'http://demo-site/',
    status: 'COMPLETED',
    source: 'worker',
    cache_hit: false,
    worker_id: 'scanner-worker-1',
    metrics: { total_links: 1, valid_links: 0, broken_links: 1, broken_ratio_pct: 100, health_score: 10, scan_duration_ms: 95 },
    security_headers: { 'Strict-Transport-Security': null, 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff' },
    ssl: null,
    links: [
      { url: 'http://demo-site/broken', tag_type: 'a', status_code: 404, is_broken: true, response_time_ms: 12, error_detail: '=CMD()' },
    ],
    error_message: null,
    created_at: '2026-11-30T12:00:00.000Z',
    completed_at: '2026-11-30T12:00:01.000Z',
  };

  const csv = generateScanCsv(scan);
  assert.ok(csv.includes("'=CMD()"));
  assert.ok(csv.includes('ROTO'));
});

test('computeP95 and formatPrometheusMetrics expose required LinkPulse metrics', () => {
  assert.equal(computeP95([100, 200, 300, 400, 500]), 500);
  assert.equal(computeP95([]), 0);

  const prom = formatPrometheusMetrics({
    scansCompleted: 3,
    scansFailed: 0,
    brokenLinksFoundTotal: 5,
    cacheHitsTotal: 2,
    cacheMissesTotal: 3,
    queueDepth: 0,
    cacheKeys: 1,
    durationsSeconds: [0.35, 0.8, 1.4],
    latestByTarget: new Map([
      ['http://demo-site/', { brokenRatioPct: 45.45, healthScore: 43, sslDaysRemaining: null }],
    ]),
    workers: [
      { id: 'scanner-worker-1', up: 1 },
      { id: 'scanner-worker-2', up: 0 },
    ],
  });

  assert.ok(prom.includes('linkpulse_scans_total{status="completed"} 3'));
  assert.ok(prom.includes('linkpulse_cache_hits_total 2'));
  assert.ok(prom.includes('linkpulse_broken_links_ratio_percent 45.45'));
  assert.ok(!prom.includes('http://demo-site/'));
  assert.ok(prom.includes('up{job="scanner-worker",instance="scanner-worker-2:8001"} 0'));
});

test('buildScanHistoryChartData filters completed scans, reverses to chronological order, and caps length', () => {
  const makeScan = (
    id: string,
    status: ScanRecord['status'],
    score: number,
    broken: number,
    time: string,
  ): ScanRecord => ({
    job_id: id,
    target_url: `https://site-${id}.example.com/`,
    status,
    source: 'worker',
    cache_hit: false,
    worker_id: 'scanner-worker-1',
    metrics: {
      total_links: 10,
      valid_links: 10 - broken,
      broken_links: broken,
      broken_ratio_pct: broken * 10,
      health_score: score,
      scan_duration_ms: 250,
    },
    security_headers: {
      'Strict-Transport-Security': null,
      'X-Frame-Options': null,
      'X-Content-Type-Options': null,
    },
    ssl: null,
    links: [],
    error_message: null,
    created_at: time,
    completed_at: status === 'COMPLETED' ? time : null,
  });

  // History comes newest-first from API
  const newestFirst: ScanRecord[] = [
    makeScan('4', 'PENDING', 0, 0, '2026-11-30T12:04:00.000Z'),
    makeScan('3', 'COMPLETED', 92, 0, '2026-11-30T12:03:00.000Z'),
    makeScan('2', 'FAILED', 0, 0, '2026-11-30T12:02:00.000Z'),
    makeScan('1', 'COMPLETED', 45, 5, '2026-11-30T12:01:00.000Z'),
  ];

  const series = buildScanHistoryChartData(newestFirst, 10);
  assert.equal(series.length, 2);
  assert.equal(series[0].jobId, '1');
  assert.equal(series[0].healthScore, 45);
  assert.equal(series[0].brokenLinks, 5);
  assert.equal(series[1].jobId, '3');
  assert.equal(series[1].healthScore, 92);
  assert.equal(series[1].brokenLinks, 0);

  const capped = buildScanHistoryChartData(newestFirst, 1);
  assert.equal(capped.length, 1);
  assert.equal(capped[0].jobId, '3');
});

test('computeSessionSummary aggregates average health score, completed scans, and broken links', () => {
  const empty = computeSessionSummary([]);
  assert.equal(empty.avgHealthScore, null);
  assert.equal(empty.totalBrokenLinks, 0);

  const sample: ScanRecord[] = [
    {
      job_id: 'a',
      target_url: 'http://demo-site/',
      status: 'COMPLETED',
      source: 'worker',
      cache_hit: false,
      worker_id: 'scanner-worker-1',
      metrics: { total_links: 10, valid_links: 6, broken_links: 4, broken_ratio_pct: 40, health_score: 50, scan_duration_ms: 210 },
      security_headers: { 'Strict-Transport-Security': null, 'X-Frame-Options': null, 'X-Content-Type-Options': null },
      ssl: null,
      links: [],
      error_message: null,
      created_at: '2026-11-30T12:00:00.000Z',
      completed_at: '2026-11-30T12:00:01.000Z',
    },
    {
      job_id: 'b',
      target_url: 'https://example.com/',
      status: 'COMPLETED',
      source: 'cache',
      cache_hit: true,
      worker_id: null,
      metrics: { total_links: 5, valid_links: 5, broken_links: 0, broken_ratio_pct: 0, health_score: 90, scan_duration_ms: 4 },
      security_headers: { 'Strict-Transport-Security': null, 'X-Frame-Options': null, 'X-Content-Type-Options': null },
      ssl: null,
      links: [],
      error_message: null,
      created_at: '2026-11-30T12:01:00.000Z',
      completed_at: '2026-11-30T12:01:00.004Z',
    },
  ];

  const summary = computeSessionSummary(sample);
  assert.equal(summary.completedScans, 2);
  assert.equal(summary.avgHealthScore, 70);
  assert.equal(summary.totalBrokenLinks, 4);
  assert.equal(summary.cacheHitCount, 1);
});

test('analyzeLinkContext dissects URL, computes latency delta, and builds safe curl command', () => {
  const link = {
    url: 'http://demo-site/broken-guide?ref=nav',
    tag_type: 'a' as const,
    status_code: 404,
    is_broken: true,
    response_time_ms: 40,
    error_detail: 'HTTP 404 Not Found',
  };
  const scan: ScanRecord = {
    job_id: 'j1',
    target_url: 'http://demo-site/',
    status: 'COMPLETED',
    source: 'worker',
    cache_hit: false,
    worker_id: 'scanner-worker-1',
    metrics: { total_links: 2, valid_links: 1, broken_links: 1, broken_ratio_pct: 50, health_score: 45, scan_duration_ms: 150 },
    security_headers: { 'Strict-Transport-Security': null, 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff' },
    ssl: null,
    links: [
      link,
      { url: 'http://demo-site/ok', tag_type: 'a', status_code: 200, is_broken: false, response_time_ms: 20, error_detail: null },
    ],
    error_message: null,
    created_at: '2026-11-30T12:00:00.000Z',
    completed_at: '2026-11-30T12:00:01.000Z',
  };

  const ctx = analyzeLinkContext(link, scan);
  assert.equal(ctx.protocol, 'http:');
  assert.equal(ctx.hostname, 'demo-site');
  assert.equal(ctx.pathname, '/broken-guide');
  assert.equal(ctx.search, '?ref=nav');
  assert.equal(ctx.avgScanLatencyMs, 30);
  assert.equal(ctx.latencyDeltaMs, 10);
  assert.equal(ctx.severity, 'critical');
  assert.ok(ctx.curlCommand.includes('curl -I -L --max-time 5'));
});

test('Telegram digest and manual report summarize scanned links accurately', () => {
  const scan: ScanRecord = {
    job_id: 'j-tg-1',
    target_url: 'https://example.com/',
    status: 'COMPLETED',
    source: 'worker',
    cache_hit: false,
    worker_id: 'scanner-worker-1',
    metrics: {
      total_links: 3,
      valid_links: 1,
      broken_links: 1,
      broken_ratio_pct: 33.3,
      health_score: 72,
      scan_duration_ms: 420,
      scan_mode: 'deep',
    },
    security_headers: {
      'Strict-Transport-Security': 'max-age=31536000',
      'X-Frame-Options': null,
      'X-Content-Type-Options': 'nosniff',
    },
    ssl: {
      hostname: 'example.com',
      is_https: true,
      is_valid: true,
      days_remaining: 45,
      issuer: 'Let\'s Encrypt',
      subject: 'example.com',
      not_after: '2027-01-01T00:00:00Z',
      error_message: null,
    },
    links: [
      { url: 'https://example.com/ok', tag_type: 'a', status_code: 200, is_broken: false, response_time_ms: 35, error_detail: null },
      { url: 'https://example.com/broken', tag_type: 'a', status_code: 404, is_broken: true, response_time_ms: 55, error_detail: 'HTTP 404' },
      { url: 'https://example.com/private', tag_type: 'a', status_code: 403, is_broken: true, access_restricted: true, response_time_ms: 30, error_detail: 'HTTP 403' },
    ],
    error_message: null,
    created_at: '2026-12-03T12:00:00.000Z',
    completed_at: '2026-12-03T12:00:01.000Z',
  };

  const digest = formatHealthDigestMessage([], [scan]);
  assert.ok(digest.includes('[RESUMEN LINKPULSE]'));
  assert.ok(digest.includes('PET'));
  assert.ok(digest.includes('Escaneos recientes (1 sitio)'));
  assert.ok(digest.includes('https://example.com/'));
  assert.ok(digest.includes('<b>33.3% OK</b> (1/3)'));
  assert.ok(digest.includes('1 restr.'));

  const report = formatManualScanReportMessage(scan);
  assert.ok(report.includes('[RESUMEN DE ENLACES ESCANEADOS]'));
  assert.ok(report.includes('Hora: <b>'));
  assert.ok(report.includes('PET</b>'));
  assert.ok(report.includes('Operativos: <b>33.3%</b> (1)'));
  assert.ok(report.includes('Rotos: <b>33.3%</b> (1)'));
  assert.ok(report.includes('Restringidos: <b>33.3%</b> (1)'));
  assert.ok(report.includes('HSTS OK · XFO No · XCTO OK'));
  assert.ok(!report.includes('https://example.com/broken'));
  assert.ok(!report.includes('https://example.com/ok'));
});

