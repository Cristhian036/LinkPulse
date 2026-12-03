import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Minus,
  RotateCw,
  Terminal,
  X,
} from 'lucide-react';
import { analyzeLinkContext, isLinkAccessRestricted } from '../../back/lib/scanner-core';
import type { LinkCheckResult, ScanRecord } from '../../back/types/linkpulse';

interface LinkDetailDrawerProps {
  link: LinkCheckResult | null;
  scan: ScanRecord | null;
  onClose: () => void;
  onRescanUrl: (url: string) => void;
}

const SECURITY_HEADERS = [
  'Strict-Transport-Security',
  'X-Frame-Options',
  'X-Content-Type-Options',
] as const;

function isSafeExternalHref(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname !== 'demo-site'
    );
  } catch {
    return false;
  }
}

export function LinkDetailDrawer({
  link,
  scan,
  onClose,
  onRescanUrl,
}: LinkDetailDrawerProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  useEffect(() => {
    setCopiedUrl(false);
    setCopiedCurl(false);
  }, [link]);

  useEffect(() => {
    if (!link) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [link, onClose]);

  if (!link || !scan) return null;

  const ctx = analyzeLinkContext(link, scan);
  const restricted = isLinkAccessRestricted(link);
  const trulyBroken = link.is_broken && !restricted;
  const latencyRatioPct = Math.max(
    6,
    Math.min(100, Math.round((link.response_time_ms / ctx.maxScanLatencyMs) * 100)),
  );
  const canOpen = isSafeExternalHref(link.url);

  const handleCopy = async (value: string, target: 'url' | 'curl') => {
    try {
      await navigator.clipboard.writeText(value);
      if (target === 'url') {
        setCopiedUrl(true);
        window.setTimeout(() => setCopiedUrl(false), 1800);
      } else {
        setCopiedCurl(true);
        window.setTimeout(() => setCopiedCurl(false), 1800);
      }
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Inspección detallada de enlace"
    >
      <div
        className="fixed inset-0 bg-zinc-950/50 dark:bg-black/70 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative z-10 w-full max-w-[440px] h-full bg-white dark:bg-[#111114] border-l border-zinc-200 dark:border-zinc-800 flex flex-col overflow-hidden shadow-2xl">
        {/* Drawer Header */}
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
              <span
                className={
                  restricted
                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                    : trulyBroken
                      ? 'font-semibold text-red-600 dark:text-red-400'
                      : 'font-semibold text-emerald-700 dark:text-emerald-400'
                }
              >
                {link.status_code !== null
                  ? restricted
                    ? `HTTP ${link.status_code} ${link.status_code === 429 ? 'Límite' : 'Restringido'}`
                    : `HTTP ${link.status_code} ${trulyBroken ? 'Error' : 'OK'}`
                  : 'Sin respuesta'}
              </span>
              <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
                ·
              </span>
              <span className="text-zinc-500 dark:text-zinc-400">
                {link.tag_type === 'sitemap' ? 'sitemap.xml' : `<${link.tag_type}>`}
              </span>
              <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
                ·
              </span>
              <span className="text-zinc-500 dark:text-zinc-400">{link.response_time_ms} ms</span>
            </div>
            <h2 className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 font-mono break-all leading-snug">
              {link.url}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de inspección"
            className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-md transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-zinc-200 dark:divide-zinc-800">
          {/* Diagnostic Section */}
          <section className="px-4 py-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                Diagnóstico técnico
              </span>
            </div>
            <div
              className={`text-xs sm:text-sm font-semibold ${
                ctx.severity === 'critical'
                  ? 'text-red-600 dark:text-red-400'
                  : ctx.severity === 'warning'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {ctx.headline}
            </div>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
              {ctx.recommendation}
            </p>
            {link.error_detail && (
              <div className="text-xs font-mono text-zinc-700 dark:text-zinc-300 bg-zinc-50 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-md px-2.5 py-1.5 break-words">
                {link.error_detail}
              </div>
            )}
          </section>

          {/* Latency Comparison */}
          <section className="px-4 py-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                Latencia frente al escaneo
              </span>
              <span className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
                {ctx.latencyDeltaMs >= 0 ? `+${ctx.latencyDeltaMs}` : ctx.latencyDeltaMs} ms vs media
              </span>
            </div>

            <div className="h-1.5 w-full bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  trulyBroken
                    ? 'bg-red-500'
                    : 'bg-amber-500'
                }`}
                style={{ width: `${latencyRatioPct}%` }}
              />
            </div>

            <div className="grid grid-cols-3 border border-zinc-200 dark:border-zinc-800 rounded-md divide-x divide-zinc-200 dark:divide-zinc-800 text-center">
              <div className="py-1.5 px-2">
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Este enlace</div>
                <div className="text-xs font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {link.response_time_ms} ms
                </div>
              </div>
              <div className="py-1.5 px-2">
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Media</div>
                <div className="text-xs font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {ctx.avgScanLatencyMs} ms
                </div>
              </div>
              <div className="py-1.5 px-2">
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Pico</div>
                <div className="text-xs font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {ctx.maxScanLatencyMs} ms
                </div>
              </div>
            </div>
          </section>

          {/* URL Anatomy */}
          <section className="px-4 py-3 space-y-1.5">
            <div className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
              Anatomía de la URL
            </div>
            <dl className="space-y-1 text-xs font-mono">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-zinc-500 dark:text-zinc-400 shrink-0">Protocolo</dt>
                <dd className="text-zinc-900 dark:text-zinc-100 truncate">{ctx.protocol}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-zinc-500 dark:text-zinc-400 shrink-0">Host</dt>
                <dd className="text-zinc-900 dark:text-zinc-100 truncate">{ctx.hostname}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-zinc-500 dark:text-zinc-400 shrink-0">Ruta</dt>
                <dd className="text-zinc-900 dark:text-zinc-100 truncate" title={ctx.pathname}>
                  {ctx.pathname}
                </dd>
              </div>
              {ctx.search && (
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-zinc-500 dark:text-zinc-400 shrink-0">Query</dt>
                  <dd className="text-zinc-900 dark:text-zinc-100 truncate" title={ctx.search}>
                    {ctx.search}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {/* Parent Target Context */}
          <section className="px-4 py-3 space-y-1.5">
            <div className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
              Contexto del objetivo auditado
            </div>
            <div className="text-xs font-mono text-zinc-700 dark:text-zinc-300 space-y-1">
              <div className="flex items-center justify-between gap-3">
                <span className="text-zinc-500 dark:text-zinc-400">TLS / Puerto 443</span>
                <span className="truncate">
                  {!scan.ssl || !scan.ssl.is_https
                    ? 'Solo HTTP'
                    : scan.ssl.is_valid && scan.ssl.days_remaining !== null
                      ? `Válido (${scan.ssl.days_remaining} d)`
                      : 'Certificado inválido'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-zinc-500 dark:text-zinc-400">Ejecución</span>
                <span className="truncate">
                  {scan.cache_hit ? 'Cache HIT (Redis)' : scan.worker_id || 'scanner-worker'}
                </span>
              </div>
            </div>
            <ul className="pt-1 space-y-0.5 text-[11px] font-mono">
              {SECURITY_HEADERS.map((h) => {
                const present = Boolean(scan.security_headers[h]);
                return (
                  <li
                    key={h}
                    className={`flex items-center justify-between gap-2 ${
                      present
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-zinc-400 dark:text-zinc-500'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      {present ? (
                        <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <Minus className="w-3 h-3 shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate">{h}</span>
                    </span>
                    <span className="shrink-0">{present ? 'Presente' : 'Ausente'}</span>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Curl Command */}
          <section className="px-4 py-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Verificación manual</span>
              </span>
              <button
                type="button"
                onClick={() => void handleCopy(ctx.curlCommand, 'curl')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline"
              >
                {copiedCurl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCurl ? 'Copiado' : 'Copiar curl'}</span>
              </button>
            </div>
            <pre className="p-2.5 rounded-md bg-zinc-950 text-zinc-200 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all border border-zinc-800">
              {ctx.curlCommand}
            </pre>
          </section>
        </div>

        {/* Drawer Footer Actions */}
        <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0D0D10] flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              onRescanUrl(link.url);
              onClose();
            }}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap"
          >
            <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Auditar este enlace</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy(link.url, 'url')}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
          >
            {copiedUrl ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedUrl ? 'Copiada' : 'Copiar URL'}</span>
          </button>

          {canOpen && (
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Abrir ${link.url} en una nueva pestaña`}
              className="inline-flex items-center justify-center p-2 text-zinc-600 dark:text-zinc-300 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </aside>
    </div>
  );
}
