import { useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  ClipboardPaste,
  Globe,
  Link2,
  Moon,
  Radar,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { ThemeMode } from '../hooks/useTheme';
import type { ScanLinkLimitOption, ScanMode, ScanRecord } from '../../back/types/linkpulse';
import { BrandMark, type ActiveTab } from './Sidebar';
import { ScrambleText } from './ScrambleText';

interface HomeViewProps {
  initialUrl: string;
  maxLinks: ScanLinkLimitOption;
  onMaxLinksChange: (limit: ScanLinkLimitOption) => void;
  scanMode: ScanMode;
  onScanModeChange: (mode: ScanMode) => void;
  onStartScan: (
    url: string,
    overrideMaxLinks?: ScanLinkLimitOption,
    overrideScanMode?: ScanMode,
  ) => void;
  onOpenConsole: (tab: ActiveTab) => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
  history: ScanRecord[];
  onSelectScan: (scan: ScanRecord) => void;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  isSubmitting: boolean;
}

const EXAMPLE_DOMAINS = [
  { label: 'example.com', url: 'https://example.com' },
  { label: 'wikipedia.org', url: 'https://www.wikipedia.org' },
  { label: 'github.com', url: 'https://github.com' },
];

function normalizeInputUrl(raw: string): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, message: 'Pega o escribe una URL para iniciar la auditoría.' };
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, message: 'Solo se admiten enlaces http:// o https://.' };
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return { ok: false, message: 'Ingresa un dominio válido (por ejemplo, https://tusitio.com).' };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, message: 'El formato del enlace no es válido. Verifica la dirección.' };
  }
}

export function HomeView({
  initialUrl,
  maxLinks,
  onMaxLinksChange,
  scanMode,
  onScanModeChange,
  onStartScan,
  onOpenConsole,
  onOpenAuth,
  history,
  onSelectScan,
  theme,
  onSetTheme,
  isSubmitting,
}: HomeViewProps) {
  const { user, authLoading } = useAuth();
  const [urlValue, setUrlValue] = useState(initialUrl);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const recentScans = history.slice(0, 3);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPasteNotice(null);
    const result = normalizeInputUrl(urlValue);
    if (!result.ok) {
      setValidationError(result.message);
      inputRef.current?.focus();
      return;
    }
    setValidationError(null);
    onStartScan(result.url, maxLinks, scanMode);
  };

  const handlePasteFromClipboard = async () => {
    setValidationError(null);
    setPasteNotice(null);

    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      inputRef.current?.focus();
      setPasteNotice('Usa Ctrl+V (o Cmd+V) en el campo para pegar tu enlace.');
      return;
    }

    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        inputRef.current?.focus();
        setPasteNotice('El portapapeles está vacío. Copia un enlace y vuelve a intentar.');
        return;
      }
      setUrlValue(text);
      inputRef.current?.focus();
    } catch {
      inputRef.current?.focus();
      setPasteNotice('El navegador bloqueó la lectura automática. Pega con Ctrl+V o Cmd+V.');
    }
  };

  const handleQuickExample = (url: string) => {
    setValidationError(null);
    setPasteNotice(null);
    setUrlValue(url);
    inputRef.current?.focus();
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F5F4] dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/90 dark:border-zinc-800/90 bg-[#F5F5F4]/90 dark:bg-[#09090B]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-14 sm:h-16 flex items-center justify-between gap-3 sm:gap-8">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#inicio"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="flex items-center gap-2.5 shrink-0 focus-visible:outline-amber-500 rounded-md"
          >
            <BrandMark />
            <ScrambleText
              text="LinkPulse"
              className="text-[16px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap"
            />
          </a>

          {/* Zone 2: Primary Navigation Links */}
          <nav
            aria-label="Módulos de LinkPulse"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600 dark:text-zinc-400"
          >
            <button
              type="button"
              onClick={() => onOpenConsole('scanner')}
              className="hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              Escáner
            </button>
            <button
              type="button"
              onClick={() => onOpenConsole('monitors')}
              className="hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              Monitores
            </button>
            <button
              type="button"
              onClick={() => onOpenConsole('telegram')}
              className="hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              Alertas
            </button>
            <button
              type="button"
              onClick={() => onOpenConsole('observability')}
              className="hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
            >
              Observabilidad
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            {!authLoading && !user ? (
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="px-4 py-2 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Iniciar sesión
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenConsole('scanner')}
                className="px-4 py-2 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Abrir consola
              </button>
            )}
          </div>
        </div>

        {/* Mobile Quick Module Bar */}
        <nav
          aria-label="Módulos móviles de LinkPulse"
          className="md:hidden border-t border-zinc-200/70 dark:border-zinc-800/70 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium text-zinc-600 dark:text-zinc-400"
        >
          <button
            type="button"
            onClick={() => onOpenConsole('scanner')}
            className="hover:text-zinc-950 dark:hover:text-zinc-100 whitespace-nowrap shrink-0"
          >
            Escáner
          </button>
          <button
            type="button"
            onClick={() => onOpenConsole('monitors')}
            className="hover:text-zinc-950 dark:hover:text-zinc-100 whitespace-nowrap shrink-0"
          >
            Monitores
          </button>
          <button
            type="button"
            onClick={() => onOpenConsole('telegram')}
            className="hover:text-zinc-950 dark:hover:text-zinc-100 whitespace-nowrap shrink-0"
          >
            Alertas
          </button>
          <button
            type="button"
            onClick={() => onOpenConsole('observability')}
            className="hover:text-zinc-950 dark:hover:text-zinc-100 whitespace-nowrap shrink-0"
          >
            Observabilidad
          </button>
        </nav>
      </header>

      <main id="inicio" className="flex-1">
        {/* Hero Section with Direct URL Paste & Audit Input */}
        <section className="max-w-6xl mx-auto px-4 sm:px-8 pt-10 sm:pt-20 pb-12 sm:pb-24">
          <div className="max-w-3xl">
            <p className="text-[11px] sm:text-xs font-mono uppercase tracking-[0.12em] sm:tracking-[0.14em] text-amber-700 dark:text-amber-400 mb-3 sm:mb-4">
              Auditoría técnica web · SSL/TLS · Monitoreo continuo
            </p>
            <h1 className="text-[clamp(1.85rem,4.4vw,3.65rem)] leading-[1.09] font-bold tracking-tight text-zinc-950 dark:text-zinc-50 text-balance cursor-default">
              <ScrambleText
                text="Pega un enlace y audita su estado en segundos."
                durationMs={1500}
                delayMs={260}
              />
            </h1>
            <p className="mt-5 text-base sm:text-lg text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-2xl">
              Inspecciona enlaces rotos, recursos JS/SPA, accesos restringidos (401/403),
              certificados SSL y cabeceras de seguridad antes de que afecten a tus usuarios.
            </p>
          </div>

          {/* Interactive URL Paste & Launch Bar */}
          <div className="mt-9 max-w-3xl">
            <form onSubmit={handleSubmit} noValidate>
              <label htmlFor="home-url-input" className="sr-only">
                Dirección URL a auditar
              </label>
              <div
                className={`flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-2 rounded-xl bg-white dark:bg-[#111114] border transition-colors shadow-xs ${
                  validationError
                    ? 'border-red-500 dark:border-red-500/80'
                    : 'border-zinc-300 dark:border-zinc-700/90 focus-within:border-amber-500 dark:focus-within:border-amber-500'
                }`}
              >
                <div className="flex items-center gap-2.5 flex-1 min-w-0 px-2.5 py-1.5">
                  <Link2
                    className="w-4 h-4 text-zinc-400 dark:text-zinc-500 shrink-0"
                    aria-hidden="true"
                  />
                  <input
                    ref={inputRef}
                    id="home-url-input"
                    type="text"
                    inputMode="url"
                    autoComplete="url"
                    spellCheck={false}
                    value={urlValue}
                    onChange={(e) => {
                      setUrlValue(e.target.value);
                      if (validationError) setValidationError(null);
                      if (pasteNotice) setPasteNotice(null);
                    }}
                    placeholder="Pega aquí tu enlace (ej. https://tusitio.com)"
                    className="w-full min-w-0 bg-transparent text-sm sm:text-[15px] font-mono text-zinc-900 dark:text-zinc-100 placeholder:font-sans placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none"
                  />
                  {urlValue.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setUrlValue('');
                        setValidationError(null);
                        setPasteNotice(null);
                        inputRef.current?.focus();
                      }}
                      aria-label="Limpiar enlace"
                      className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded transition-colors shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-zinc-200 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => void handlePasteFromClipboard()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-100 hover:bg-zinc-200/80 dark:bg-[#1A1A1F] dark:hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-none"
                    title="Pegar enlace desde el portapapeles"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Pegar</span>
                  </button>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-none"
                  >
                    <span>{isSubmitting ? 'Iniciando...' : 'Auditar ahora'}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {validationError && (
                <p role="alert" className="mt-2.5 text-xs text-red-600 dark:text-red-400">
                  {validationError}
                </p>
              )}
              {pasteNotice && !validationError && (
                <p className="mt-2.5 text-xs text-amber-700 dark:text-amber-400">{pasteNotice}</p>
              )}
            </form>

            {/* Quiet Controls Row: Scan Depth + Quick Examples / Recent Scans */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 text-xs text-zinc-500 dark:text-zinc-400">
              <div className="flex flex-wrap items-center gap-2">
                {recentScans.length > 0 ? (
                  <>
                    <span className="text-zinc-400 dark:text-zinc-500">Recientes:</span>
                    {recentScans.map((scan, index) => (
                      <span key={scan.job_id} className="inline-flex items-center gap-2">
                        {index > 0 && (
                          <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
                            ·
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectScan(scan)}
                          className="font-mono text-zinc-700 dark:text-zinc-300 hover:text-amber-700 dark:hover:text-amber-400 hover:underline truncate max-w-[190px]"
                        >
                          {scan.target_url.replace(/^https?:\/\//, '')}
                        </button>
                      </span>
                    ))}
                  </>
                ) : (
                  <>
                    <span className="text-zinc-400 dark:text-zinc-500">Probar con:</span>
                    {EXAMPLE_DOMAINS.map((item, index) => (
                      <span key={item.url} className="inline-flex items-center gap-2">
                        {index > 0 && (
                          <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
                            ·
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleQuickExample(item.url)}
                          className="font-mono text-zinc-700 dark:text-zinc-300 hover:text-amber-700 dark:hover:text-amber-400 hover:underline"
                        >
                          {item.label}
                        </button>
                      </span>
                    ))}
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3.5">
                <div
                  role="group"
                  aria-label="Modo de auditoría"
                  className="inline-flex items-center p-0.5 rounded-md bg-zinc-200/75 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800"
                >
                  <button
                    type="button"
                    onClick={() => onScanModeChange('quick')}
                    aria-pressed={scanMode === 'quick'}
                    title="Página actual en 2–4 segundos"
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      scanMode === 'quick'
                        ? 'bg-white dark:bg-[#222227] text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    Rápido
                  </button>
                  <button
                    type="button"
                    onClick={() => onScanModeChange('deep')}
                    aria-pressed={scanMode === 'deep'}
                    title="Rastrea hasta 12 subpáginas internas, sitemap.xml y recursos srcset/data-src"
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      scanMode === 'deep'
                        ? 'bg-amber-500 text-zinc-950 font-semibold shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    Profundo
                  </button>
                </div>

                <span className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                  <span>Alcance:</span>
                  <span className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
                    {user ? 'Todos los enlaces' : 'Hasta 100 enlaces (sin cuenta)'}
                  </span>
                </span>

                <button
                  type="button"
                  onClick={() => onOpenConsole('scanner')}
                  className="inline-flex items-center gap-1 font-medium text-zinc-700 dark:text-zinc-300 hover:text-amber-700 dark:hover:text-amber-400 transition-colors whitespace-nowrap"
                >
                  <span>Ir a la consola</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            {scanMode === 'deep' && (
              <p className="mt-2 text-[11px] text-amber-800 dark:text-amber-400/90">
                Modo profundo activo: rastrea hasta 12 subpáginas internas,{' '}
                <span className="font-mono">sitemap.xml</span> y recursos{' '}
                <span className="font-mono">srcset/data-src</span> (
                {user ? 'todos los enlaces con tu cuenta' : 'hasta 100 enlaces sin cuenta'}).
              </p>
            )}
          </div>
        </section>

        {/* Capabilities Bento Section */}
        <section
          aria-labelledby="capabilities-heading"
          className="border-t border-zinc-200 dark:border-zinc-800/90 bg-white/60 dark:bg-[#0D0D10]/70"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-8 py-12 sm:py-20">
            <div className="max-w-2xl mb-10">
              <h2
                id="capabilities-heading"
                className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50 text-balance"
              >
                Diagnóstico completo desde la primera petición
              </h2>
              <p className="mt-3 text-sm sm:text-base text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Cada auditoría analiza la estructura real de tu sitio y se conecta con las
                herramientas de seguimiento continuo y observabilidad integradas.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* 01 - Wide */}
              <article className="lg:col-span-7 p-6 sm:p-7 rounded-xl bg-white dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 flex flex-col justify-between gap-6">
                <div>
                  <div className="flex items-center justify-between gap-4 mb-4">
                    <span className="text-xs font-mono font-semibold text-amber-700 dark:text-amber-400">
                      01 · Escáner HTML, JS y sitemap
                    </span>
                    <Globe className="w-4 h-4 text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
                  </div>
                  <h3 className="text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                    Detecta enlaces rotos sin falsos positivos de acceso
                  </h3>
                  <p className="mt-2.5 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Verifica enlaces de navegación, hojas de estilo, bundles JavaScript y rutas
                    declaradas en <code className="font-mono text-xs">sitemap.xml</code> o datos
                    embebidos de aplicaciones SPA. Separa errores reales (404, 5xx, timeout) de
                    recursos con acceso restringido (401, 403, 429).
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={() => onOpenConsole('scanner')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                  >
                    <span>Abrir escáner en vivo</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>

              {/* 02 - Narrow */}
              <article className="lg:col-span-5 p-6 sm:p-7 rounded-xl bg-white dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 flex flex-col justify-between gap-6">
                <div>
                  <div className="flex items-center justify-between gap-4 mb-4">
                    <span className="text-xs font-mono font-semibold text-amber-700 dark:text-amber-400">
                      02 · Seguridad y TLS
                    </span>
                    <ShieldCheck
                      className="w-4 h-4 text-zinc-400 dark:text-zinc-500"
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                    Certificados SSL y cabeceras HTTP
                  </h3>
                  <p className="mt-2.5 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Inspecciona el emisor y los días restantes de vigencia TLS junto con{' '}
                    <code className="font-mono text-xs">Strict-Transport-Security</code>,{' '}
                    <code className="font-mono text-xs">X-Frame-Options</code> y{' '}
                    <code className="font-mono text-xs">X-Content-Type-Options</code>.
                  </p>
                </div>
                <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                  Validación SSRF-safe · Exportación CSV
                </div>
              </article>

              {/* 03 - Narrow */}
              <article className="lg:col-span-5 p-6 sm:p-7 rounded-xl bg-white dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 flex flex-col justify-between gap-6">
                <div>
                  <div className="flex items-center justify-between gap-4 mb-4">
                    <span className="text-xs font-mono font-semibold text-amber-700 dark:text-amber-400">
                      03 · Monitoreo 24/7
                    </span>
                    <Radar className="w-4 h-4 text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
                  </div>
                  <h3 className="text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                    Vigilancia programada y avisos por Telegram
                  </h3>
                  <p className="mt-2.5 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Programa revisiones periódicas sobre tus dominios críticos y recibe reportes
                    inmediatos en Telegram cuando el índice de salud cae o surge un enlace roto.
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => onOpenConsole('monitors')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                  >
                    <span>Configurar monitores</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenConsole('telegram')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                  >
                    <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Telegram</span>
                  </button>
                </div>
              </article>

              {/* 04 - Wide */}
              <article className="lg:col-span-7 p-6 sm:p-7 rounded-xl bg-white dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 flex flex-col justify-between gap-6">
                <div>
                  <div className="flex items-center justify-between gap-4 mb-4">
                    <span className="text-xs font-mono font-semibold text-amber-700 dark:text-amber-400">
                      04 · Observabilidad Prometheus
                    </span>
                    <Activity
                      className="w-4 h-4 text-zinc-400 dark:text-zinc-500"
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                    Telemetría en vivo del motor y los contenedores
                  </h3>
                  <p className="mt-2.5 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Consulta percentiles de latencia, rendimiento de caché, volumen de escaneos y
                    gráficos en tiempo real de CPU, memoria y disco expuestos también en formato
                    Prometheus en <code className="font-mono text-xs">/metrics</code>.
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={() => onOpenConsole('observability')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                  >
                    <span>Explorar observabilidad</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Compact 3-Step Workflow Strip */}
        <section
          aria-labelledby="workflow-heading"
          className="border-t border-zinc-200 dark:border-zinc-800/90"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-8 py-12 sm:py-16">
            <h2
              id="workflow-heading"
              className="text-sm font-mono uppercase tracking-[0.12em] text-zinc-500 dark:text-zinc-400 mb-7"
            >
              Flujo de trabajo
            </h2>
            <ol className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#111114]">
              <li className="p-6">
                <div className="text-xs font-mono text-amber-700 dark:text-amber-400 font-semibold">
                  01
                </div>
                <h3 className="mt-2 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Pega tu dirección web
                </h3>
                <p className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Escribe o pega el enlace desde el portapapeles arriba; completamos{' '}
                  <code className="font-mono">https://</code> automáticamente si falta.
                </p>
              </li>
              <li className="p-6">
                <div className="text-xs font-mono text-amber-700 dark:text-amber-400 font-semibold">
                  02
                </div>
                <h3 className="mt-2 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Ejecución paralela en vivo
                </h3>
                <p className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  El escáner inspecciona enlaces, scripts, certificado TLS y cabeceras HTTP con
                  progreso en tiempo real dentro de la consola.
                </p>
              </li>
              <li className="p-6">
                <div className="text-xs font-mono text-amber-700 dark:text-amber-400 font-semibold">
                  03
                </div>
                <h3 className="mt-2 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Exporta o activa seguimiento
                </h3>
                <p className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Descarga el inventario en CSV, compara la evolución del mismo sitio o convierte la
                  URL en un monitor continuo con alertas en Telegram.
                </p>
              </li>
            </ol>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-zinc-200 dark:border-zinc-800/90 bg-white/70 dark:bg-[#0D0D10]">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 py-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
          <div className="flex items-center gap-3">
            <BrandMark />
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              <ScrambleText
                text="LinkPulse"
                scrambleOnMount={false}
                className="font-semibold text-zinc-900 dark:text-zinc-100"
              />
              <span className="mx-2 text-zinc-300 dark:text-zinc-700">·</span>
              <span>Auditoría de enlaces, SSL y observabilidad web</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs">
            <button
              type="button"
              onClick={() => onOpenConsole('scanner')}
              className="text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors"
            >
              Escáner
            </button>
            <button
              type="button"
              onClick={() => onOpenConsole('monitors')}
              className="text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors"
            >
              Monitores
            </button>
            <button
              type="button"
              onClick={() => onOpenConsole('observability')}
              className="text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors"
            >
              Observabilidad
            </button>
            <div
              className="inline-flex items-center gap-1 p-0.5 bg-zinc-100 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 rounded-md"
              role="group"
              aria-label="Cambiar tema"
            >
              <button
                type="button"
                onClick={() => onSetTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                  theme === 'dark'
                    ? 'bg-[#222227] text-amber-400'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <Moon className="w-3 h-3" aria-hidden="true" />
                <span>Oscuro</span>
              </button>
              <button
                type="button"
                onClick={() => onSetTheme('light')}
                aria-pressed={theme === 'light'}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                  theme === 'light'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <Sun className="w-3 h-3" aria-hidden="true" />
                <span>Claro</span>
              </button>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
