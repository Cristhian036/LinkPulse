import type { ScanDiagnostic, ScanRecord } from '../types/linkpulse.ts';

export class ScanAuditError extends Error {
  readonly diagnostic: ScanDiagnostic;

  constructor(diagnostic: ScanDiagnostic) {
    super(diagnostic.summary);
    this.name = 'ScanAuditError';
    this.diagnostic = diagnostic;
  }
}

function extractErrorDetails(err: unknown): { name: string; code: string; message: string } {
  if (!err || typeof err !== 'object') {
    return { name: 'Error', code: '', message: String(err ?? '') };
  }
  const e = err as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
    cause?: unknown;
  };
  const cause =
    e.cause && typeof e.cause === 'object'
      ? (e.cause as { code?: unknown; message?: unknown; name?: unknown })
      : null;

  const name = typeof e.name === 'string' ? e.name : 'Error';
  const code =
    typeof cause?.code === 'string'
      ? cause.code
      : typeof e.code === 'string'
        ? e.code
        : '';
  const message = [
    typeof e.message === 'string' ? e.message : '',
    typeof cause?.message === 'string' ? cause.message : '',
  ]
    .filter(Boolean)
    .join(' — ');

  return { name, code, message };
}

export function classifyFetchFailure(
  err: unknown,
  hostname: string,
  timeoutMs: number,
): ScanDiagnostic {
  const { name, code, message } = extractErrorDetails(err);
  const lower = `${code} ${message}`.toLowerCase();
  const timeoutSec = Math.round(timeoutMs / 1000);

  if (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    code === 'ETIMEDOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  ) {
    return {
      code: 'TIMEOUT',
      severity: 'error',
      title: 'Tiempo de espera agotado',
      summary: `El sitio ${hostname} no respondió dentro del límite de ${timeoutSec} segundos.`,
      evidence: `Límite superado (${timeoutSec}s)${code ? ` · ${code}` : ''}`,
      recommendation:
        'El servidor destino puede estar sobrecargado, caído temporalmente o filtrando tráfico desde la nube. Intenta de nuevo en unos segundos o revisa las reglas de firewall del sitio.',
    };
  }

  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ENODATA' ||
    code === 'ESERVFAIL' ||
    lower.includes('getaddrinfo')
  ) {
    return {
      code: 'DNS_ERROR',
      severity: 'error',
      title: 'Dominio no encontrado (DNS)',
      summary: `No se pudo resolver la dirección IP pública del dominio ${hostname}.`,
      evidence: `Error DNS: ${code || 'ENOTFOUND'}`,
      recommendation:
        'Verifica que la dirección esté escrita correctamente y que el dominio tenga registros DNS públicos activos.',
    };
  }

  if (
    code.startsWith('CERT_') ||
    code.startsWith('ERR_TLS_') ||
    code.startsWith('ERR_SSL_') ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'EPROTO' ||
    lower.includes('certificate') ||
    lower.includes('ssl') ||
    lower.includes('tls')
  ) {
    const certDetail =
      code === 'CERT_HAS_EXPIRED'
        ? 'Certificado SSL/TLS vencido'
        : code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || code === 'SELF_SIGNED_CERT_IN_CHAIN'
          ? 'Certificado autofirmado o cadena incompleta'
          : code === 'ERR_TLS_CERT_ALTNAME_INVALID'
            ? 'El certificado no coincide con el dominio'
            : code || 'Fallo en negociación TLS';

    return {
      code: 'SSL_ERROR',
      severity: 'error',
      title: 'Error de certificado SSL/TLS',
      summary: `La conexión segura HTTPS hacia ${hostname} fue rechazada por un problema de certificado.`,
      evidence: certDetail,
      recommendation:
        'Renueva el certificado SSL/TLS del servidor o completa la cadena de certificados intermedios.',
    };
  }

  return {
    code: 'NETWORK_ERROR',
    severity: 'error',
    title: 'Conexión rechazada o interrumpida',
    summary: `No se pudo establecer conexión estable con ${hostname} antes de recibir respuesta.`,
    evidence: code ? `Código de red: ${code}` : 'Cierre inesperado de conexión',
    recommendation:
      'Confirma que el sitio esté en línea y que no rechace conexiones directas desde servidores externos.',
  };
}

function detectWafProvider(headers: Headers, bodySample: string): string | null {
  const server = (headers.get('server') || '').toLowerCase();
  const body = bodySample.toLowerCase();

  if (
    headers.get('cf-mitigated') ||
    (headers.get('cf-ray') &&
      (body.includes('just a moment') ||
        body.includes('attention required') ||
        body.includes('cloudflare') ||
        body.includes('challenge-platform'))) ||
    (server.includes('cloudflare') && body.includes('enable javascript and cookies'))
  ) {
    return 'Cloudflare';
  }
  if (headers.get('x-datadome') || body.includes('datadome')) {
    return 'DataDome';
  }
  if (headers.get('x-sucuri-id') || server.includes('sucuri') || body.includes('sucuri website firewall')) {
    return 'Sucuri WAF';
  }
  if (headers.get('x-iinfo') || body.includes('incapsula') || body.includes('imperva')) {
    return 'Imperva / Incapsula';
  }
  if (server.includes('akamaighost') || headers.get('akamai-grn') || body.includes('akamai')) {
    return 'Akamai';
  }
  if (body.includes('perimeterx') || body.includes('px-captcha')) {
    return 'PerimeterX';
  }
  if (headers.get('x-amzn-waf-action') || body.includes('aws waf')) {
    return 'AWS WAF';
  }
  if (
    body.includes('captcha') ||
    body.includes('access denied') ||
    body.includes('bot detection') ||
    body.includes('verify you are human') ||
    body.includes('automated access')
  ) {
    return 'WAF / Anti-bots';
  }
  return null;
}

export function classifyHttpResponse(params: {
  status: number;
  headers: Headers;
  rawBody: string;
  contentType: string;
  extractedLinksCount: number;
  staticAnchorCount?: number;
  sitemapCount?: number;
  assetCount?: number;
  embeddedJsonCount?: number;
}): { fatal?: ScanDiagnostic; warning?: ScanDiagnostic } {
  const {
    status,
    headers,
    rawBody,
    contentType,
    extractedLinksCount,
    staticAnchorCount = extractedLinksCount,
    sitemapCount = 0,
    assetCount = 0,
    embeddedJsonCount = 0,
  } = params;
  const sample = rawBody.slice(0, 8000);
  const wafProvider = detectWafProvider(headers, sample);

  // 1. Explicit authentication requirement
  if (status === 401 || (status === 403 && Boolean(headers.get('www-authenticate')))) {
    return {
      fatal: {
        code: 'AUTH_REQUIRED',
        severity: 'error',
        title: 'Página protegida con autenticación',
        summary: `El servidor exige credenciales o inicio de sesión (HTTP ${status}) para leer esta ruta.`,
        evidence: `HTTP ${status}${headers.get('www-authenticate') ? ' · Cabecera WWW-Authenticate presente' : ''}`,
        recommendation:
          'Audita una URL pública que no requiera iniciar sesión o habilita acceso de solo lectura para pruebas.',
        http_status: status,
      },
    };
  }

  // 2. WAF / Anti-bot blocking (403, 429, 503) or challenge page on 200
  if (
    (status === 403 || status === 429 || status === 503) &&
    (Boolean(wafProvider) || extractedLinksCount === 0)
  ) {
    const providerLabel = wafProvider || (status === 429 ? 'Límite de peticiones (Rate Limit)' : 'WAF / Anti-bots');
    return {
      fatal: {
        code: 'WAF_BLOCKED',
        severity: 'error',
        title: `Bloqueo anti-bots (${providerLabel})`,
        summary: `El sitio rechazó la petición automatizada con HTTP ${status} antes de entregar el contenido.`,
        evidence: `HTTP ${status} · Protección detectada: ${providerLabel}`,
        recommendation:
          'Si administras este dominio, agrega la IP de tu servidor o un encabezado autorizado a la lista blanca (WAF Allowlist).',
        http_status: status,
      },
    };
  }

  if (status < 400 && wafProvider && extractedLinksCount <= 1) {
    return {
      warning: {
        code: 'WAF_BLOCKED',
        severity: 'warning',
        title: `Posible pantalla de verificación (${wafProvider})`,
        summary: `El sitio devolvió una página intermedia de verificación con solo ${extractedLinksCount} enlace(s) visibles.`,
        evidence: `HTTP ${status} · Señales de ${wafProvider}`,
        recommendation:
          'El firewall devolvió un reto de navegador en lugar del contenido real. Si es tu sitio, permite el acceso en tu WAF.',
        http_status: status,
      },
    };
  }

  // 3. Other HTTP 4xx / 5xx errors with no auditable links
  if (status >= 400 && extractedLinksCount === 0) {
    return {
      fatal: {
        code: 'HTTP_ERROR',
        severity: 'error',
        title: `Respuesta de error HTTP ${status}`,
        summary: `El servidor respondió con código HTTP ${status} y no devolvió contenido auditable.`,
        evidence: `HTTP ${status} · Content-Type: ${contentType || 'no especificado'}`,
        recommendation:
          'Verifica que la URL exista, no haya sido eliminada y esté disponible públicamente.',
        http_status: status,
      },
    };
  }

  // 4. Non-HTML response (JSON API, PDF, image, plain text without HTML)
  const looksLikeHtml =
    contentType.includes('html') ||
    contentType.includes('xhtml') ||
    /<(!doctype\s+html|html\b|head\b|body\b|a\s+href)/i.test(sample);

  if (!looksLikeHtml && extractedLinksCount === 0) {
    return {
      warning: {
        code: 'NON_HTML',
        severity: 'warning',
        title: 'El recurso no es una página HTML',
        summary: `La URL devolvió contenido "${contentType || 'sin tipo HTML'}", por lo que no contiene enlaces web estándar.`,
        evidence: `HTTP ${status} · Content-Type: ${contentType || 'desconocido'}`,
        recommendation:
          'Ingresa la URL de una página web HTML (por ejemplo la portada o una subpágina) en lugar de un endpoint JSON o archivo directo.',
        http_status: status,
      },
    };
  }

  // 5. Client-side JS-rendered SPA detection (with or without fallback discovery)
  if (staticAnchorCount <= 3 && rawBody.length > 0) {
    const scriptMatches = rawBody.match(/<script\b/gi) ?? [];
    const scriptCount = scriptMatches.length;
    const hasNoscriptJs =
      /<noscript[\s\S]*?(javascript|habilita|enable|activar|browser)/i.test(rawBody);
    const detectedFrameworks: string[] = [];
    if (/__next_data__|\/_next\/static/i.test(rawBody)) detectedFrameworks.push('Next.js');
    else if (/id=["'](?:root|react-root|app-root)["']|data-reactroot/i.test(rawBody))
      detectedFrameworks.push('React');
    if (/__nuxt__|id=["']__nuxt["']/i.test(rawBody)) detectedFrameworks.push('Nuxt/Vue');
    if (/ng-version=|app-root/i.test(rawBody)) detectedFrameworks.push('Angular');
    if (/<script[^>]+type=["']module["']/i.test(rawBody) && detectedFrameworks.length === 0)
      detectedFrameworks.push('SPA JS');

    if (scriptCount >= 3 || hasNoscriptJs || detectedFrameworks.length > 0) {
      const signals: string[] = [];
      if (detectedFrameworks.length > 0) signals.push(detectedFrameworks.join('/'));
      if (scriptCount > 0) signals.push(`${scriptCount} scripts en HTML`);
      if (hasNoscriptJs) signals.push('aviso <noscript>');

      const fallbackParts: string[] = [];
      if (sitemapCount > 0) fallbackParts.push(`${sitemapCount} ruta(s) de sitemap.xml`);
      if (embeddedJsonCount > 0) fallbackParts.push(`${embeddedJsonCount} enlace(s) JSON embebido`);
      if (assetCount > 0) fallbackParts.push(`${assetCount} recurso(s) JS/CSS`);

      if (fallbackParts.length > 0 && extractedLinksCount > staticAnchorCount) {
        return {
          warning: {
            code: 'SPA_JS_ONLY',
            severity: 'warning',
            title: 'Sitio JS/SPA auditado con respaldo automático',
            summary: `El HTML inicial solo incluía ${staticAnchorCount} enlace(s) <a>; se amplió la auditoría automáticamente con ${fallbackParts.join(', ')}.`,
            evidence: `HTTP ${status} · ${signals.join(' · ')}`,
            recommendation:
              'Los recursos JS/CSS, rutas del sitemap, certificado SSL y cabeceras se evaluaron correctamente. Para extraer enlaces generados dinámicamente en pantalla sin sitemap se requiere un navegador headless (Playwright).',
            http_status: status,
          },
        };
      }

      return {
        warning: {
          code: 'SPA_JS_ONLY',
          severity: 'warning',
          title: 'Sitio renderizado con JavaScript (SPA)',
          summary: `Solo se detectaron ${extractedLinksCount} enlace(s) en el HTML inicial porque esta página genera su contenido al ejecutar JavaScript en el navegador.`,
          evidence: `HTTP ${status} · ${signals.join(' · ')}`,
          recommendation:
            'El certificado SSL y las cabeceras de seguridad sí se auditaron correctamente. Para extraer enlaces generados por JS cuando no hay sitemap público se requiere un navegador headless (Playwright).',
          http_status: status,
        },
      };
    }
  }

  return {};
}

export function classifyPreflightRejection(detail: string): ScanDiagnostic {
  const lower = detail.toLowerCase();
  if (lower.includes('dns') || lower.includes('resolver')) {
    return {
      code: 'DNS_ERROR',
      severity: 'error',
      title: 'Dominio no encontrado (DNS)',
      summary: detail,
      evidence: 'Resolución DNS fallida antes de conectar',
      recommendation:
        'Comprueba que el dominio esté bien escrito y tenga registros DNS públicos activos.',
    };
  }
  return {
    code: 'PRIVATE_NETWORK',
    severity: 'error',
    title: 'Dirección bloqueada por seguridad',
    summary: detail,
    evidence: 'Protección anti-SSRF (solo URLs públicas http:// o https://)',
    recommendation:
      'Ingresa una dirección web pública accesible desde Internet; las direcciones locales o privadas están restringidas.',
  };
}

/**
 * Fallback inference for older scans loaded from PostgreSQL before `diagnostic` was attached.
 */
export function resolveScanDiagnostic(scan: ScanRecord | null): ScanDiagnostic | null {
  if (!scan) return null;
  if (scan.diagnostic) return scan.diagnostic;

  if (scan.status === 'FAILED' && scan.error_message) {
    const msg = scan.error_message;
    const lower = msg.toLowerCase();
    if (lower.includes('timeout') || lower.includes('tiempo de espera')) {
      return {
        code: 'TIMEOUT',
        severity: 'error',
        title: 'Tiempo de espera agotado',
        summary: msg,
        evidence: 'Sin respuesta dentro del límite de tiempo',
        recommendation:
          'El servidor destino tardó demasiado o bloquea conexiones externas. Reintenta el escaneo o verifica la accesibilidad del sitio.',
      };
    }
    if (lower.includes('waf') || lower.includes('anti-bots') || lower.includes('403') || lower.includes('429')) {
      return {
        code: 'WAF_BLOCKED',
        severity: 'error',
        title: 'Bloqueo anti-bots / WAF',
        summary: msg,
        evidence: 'Acceso automatizado rechazado por el servidor destino',
        recommendation:
          'Si administras este sitio, agrega tu servidor a la lista blanca del WAF (Cloudflare/CDN).',
      };
    }
    if (lower.includes('dns') || lower.includes('enotfound')) {
      return {
        code: 'DNS_ERROR',
        severity: 'error',
        title: 'Dominio no encontrado (DNS)',
        summary: msg,
        evidence: 'Error de resolución DNS',
        recommendation: 'Revisa que el dominio exista y esté escrito correctamente.',
      };
    }
    if (lower.includes('ssl') || lower.includes('tls') || lower.includes('certificado')) {
      return {
        code: 'SSL_ERROR',
        severity: 'error',
        title: 'Error de certificado SSL/TLS',
        summary: msg,
        evidence: 'Fallo en la verificación TLS',
        recommendation: 'Verifica que el certificado HTTPS del sitio sea válido y no haya expirado.',
      };
    }
    return {
      code: 'NETWORK_ERROR',
      severity: 'error',
      title: 'No se pudo completar la lectura',
      summary: msg,
      evidence: 'Fallo durante la conexión con el servidor destino',
      recommendation: 'Comprueba que la URL esté accesible públicamente y vuelve a intentarlo.',
    };
  }

  if (scan.status === 'COMPLETED' && scan.metrics.total_links <= 2) {
    return {
      code: 'SPA_JS_ONLY',
      severity: 'warning',
      title: 'Pocos enlaces en el HTML inicial',
      summary: `Solo se detectaron ${scan.metrics.total_links} enlace(s) en la respuesta HTML inicial. Esto suele ocurrir en aplicaciones cargadas con JavaScript (SPA) o páginas protegidas.`,
      evidence: `${scan.metrics.total_links} enlace(s) estáticos detectados · Re-escanea para obtener diagnóstico detallado`,
      recommendation:
        'Vuelve a ejecutar el escaneo para inspeccionar señales de SPA o WAF en detalle. El certificado SSL y las cabeceras HTTP sí fueron evaluados.',
    };
  }

  return null;
}
