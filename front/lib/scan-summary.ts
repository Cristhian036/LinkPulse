import type { ScanRecord } from '../../back/types/linkpulse';

export const SECURITY_HEADER_META = {
  'Strict-Transport-Security': {
    short: 'HSTS',
    plainTitle: 'HTTPS obligatorio',
    hint: 'Fuerza a usar siempre conexión cifrada segura.',
  },
  'X-Frame-Options': {
    short: 'X-Frame-Options',
    plainTitle: 'Anticlonación (iframes)',
    hint: 'Evita que incrusten tu web en páginas falsas.',
  },
  'X-Content-Type-Options': {
    short: 'X-Content-Type-Options',
    plainTitle: 'Archivos seguros',
    hint: 'Impide ejecutar archivos con tipo disfrazado.',
  },
} as const;

export function getSpeedRating(ms: number): {
  label: string;
  toneClass: string;
} {
  if (!ms || ms <= 0) {
    return { label: 'Sin medir', toneClass: 'text-zinc-500 dark:text-zinc-400' };
  }
  if (ms <= 350) {
    return { label: 'Muy rápida', toneClass: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (ms <= 750) {
    return { label: 'Rápida', toneClass: 'text-emerald-600 dark:text-emerald-400' };
  }
  if (ms <= 1500) {
    return { label: 'Normal', toneClass: 'text-amber-600 dark:text-amber-400' };
  }
  return { label: 'Lenta', toneClass: 'text-red-600 dark:text-red-400' };
}

export function getHumanOriginLabel(scan: ScanRecord): string {
  if (scan.cache_hit) return 'Caché rápida (1 min)';
  if (scan.worker_id === 'monitor-scheduler') return 'Revisión automática';
  return 'Escáner manual';
}

export function buildPlainLanguageVerdict(
  scan: ScanRecord,
  brokenCount: number,
  restrictedCount: number,
): {
  headline: string;
  summary: string;
  tone: 'ok' | 'warn' | 'danger';
  tips: string[];
} {
  const score = scan.metrics?.health_score ?? 0;
  const total = scan.links?.length ?? scan.metrics?.total_links ?? 0;
  const headers = scan.security_headers ?? {
    'Strict-Transport-Security': null,
    'X-Frame-Options': null,
    'X-Content-Type-Options': null,
  };
  const missingHeaders = (
    Object.keys(SECURITY_HEADER_META) as Array<keyof typeof SECURITY_HEADER_META>
  ).filter((key) => !headers[key]);

  const ssl = scan.ssl;
  const sslOk = Boolean(ssl?.is_https && ssl.is_valid && (ssl.days_remaining ?? 0) >= 15);
  const sslDays = ssl?.days_remaining ?? null;

  const tips: string[] = [];
  if (brokenCount > 0) {
    tips.push(
      `Revisa y corrige los ${brokenCount} ${brokenCount === 1 ? 'enlace roto' : 'enlaces rotos'} en la pestaña Enlaces.`,
    );
  }
  if (ssl && ssl.is_https && !ssl.is_valid) {
    tips.push('Tu certificado HTTPS tiene un error; renuévalo o revísalo en tu hosting.');
  } else if (ssl && ssl.is_https && sslDays !== null && sslDays < 30) {
    tips.push(`Tu certificado HTTPS vence en ${sslDays} días; verifica la renovación automática.`);
  } else if (ssl && !ssl.is_https) {
    tips.push('El sitio no usa HTTPS; activa un certificado SSL para proteger a tus visitantes.');
  }

  if (missingHeaders.length > 0) {
    const names = missingHeaders.map((k) => SECURITY_HEADER_META[k].short).join(' y ');
    tips.push(
      `Para subir tu nota hacia 100/100, activa ${names} en la configuración de tu servidor o hosting.`,
    );
  }

  if (restrictedCount > 0 && brokenCount === 0) {
    tips.push(
      `${restrictedCount} ${restrictedCount === 1 ? 'enlace bloqueó' : 'enlaces bloquearon'} al robot automático (403/429), pero suelen abrir normal en navegador.`,
    );
  }

  let tone: 'ok' | 'warn' | 'danger' = 'ok';
  let headline = `Tu sitio está saludable (${score}/100)`;

  if (brokenCount > 0 || score < 50 || (ssl?.is_https && !ssl.is_valid)) {
    tone = brokenCount > 0 && score < 70 ? 'danger' : 'warn';
    headline =
      brokenCount > 0
        ? `Atención: ${brokenCount} ${brokenCount === 1 ? 'enlace roto detectado' : 'enlaces rotos detectados'} (${score}/100)`
        : `Requiere atención (${score}/100)`;
  } else if (missingHeaders.length > 0 || (sslDays !== null && sslDays < 30)) {
    tone = 'ok';
    headline = `Tu sitio funciona bien (${score}/100)`;
  }

  const linkPart =
    brokenCount === 0
      ? `Los ${total} enlaces revisados funcionan bien`
      : `${brokenCount} de ${total} enlaces fallaron al cargar`;

  const sslPart = !ssl?.is_https
    ? 'no usa candado HTTPS'
    : !ssl.is_valid
      ? 'su candado HTTPS tiene errores'
      : sslDays !== null
        ? `candado HTTPS activo (${sslDays} días restantes)`
        : 'candado HTTPS activo';

  const headerPart =
    missingHeaders.length === 0
      ? 'tiene todas las protecciones básicas activas'
      : `faltan ${missingHeaders.length} protecciones de seguridad opcionales`;

  return {
    headline,
    summary: `${linkPart}, ${sslPart} y ${headerPart}.`,
    tone,
    tips,
  };
}
