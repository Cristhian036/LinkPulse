import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Network,
} from 'lucide-react';
import type { LinkCheckResult, ScanRecord } from '../../back/types/linkpulse';
import { isLinkAccessRestricted } from '../../back/lib/scanner-core';

interface SiteMapViewProps {
  scan: ScanRecord;
  links: LinkCheckResult[];
  selectedLink: LinkCheckResult | null;
  onSelectLink: (link: LinkCheckResult) => void;
}

interface MapBranch {
  key: 'internal' | 'external' | 'images' | 'assets';
  title: string;
  subtitle: string;
  icon: typeof Globe;
  items: LinkCheckResult[];
  brokenCount: number;
  restrictedCount: number;
}

const INITIAL_VISIBLE_PER_BRANCH = 12;

function getShortPath(rawUrl: string): { host: string; path: string } {
  try {
    const parsed = new URL(rawUrl);
    const p = `${parsed.pathname}${parsed.search}`;
    return {
      host: parsed.hostname,
      path: p === '/' ? '/ (Inicio)' : p,
    };
  } catch {
    return { host: rawUrl, path: rawUrl };
  }
}

export function SiteMapView({
  scan,
  links,
  selectedLink,
  onSelectLink,
}: SiteMapViewProps) {
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [collapsedBranches, setCollapsedBranches] = useState<Record<string, boolean>>({});
  const [expandedLimits, setExpandedLimits] = useState<Record<string, boolean>>({});

  const targetHost = useMemo(() => {
    try {
      return new URL(scan.target_url).hostname.toLowerCase();
    } catch {
      return '';
    }
  }, [scan.target_url]);

  const branches = useMemo<MapBranch[]>(() => {
    const filtered = onlyIssues
      ? links.filter((l) => l.is_broken || isLinkAccessRestricted(l) || l.response_time_ms >= 1000)
      : links;

    const internal: LinkCheckResult[] = [];
    const external: LinkCheckResult[] = [];
    const images: LinkCheckResult[] = [];
    const assets: LinkCheckResult[] = [];

    for (const link of filtered) {
      if (link.tag_type === 'img') {
        images.push(link);
      } else if (link.tag_type === 'script' || link.tag_type === 'link') {
        assets.push(link);
      } else {
        let host = '';
        try {
          host = new URL(link.url).hostname.toLowerCase();
        } catch {
          host = '';
        }
        if (targetHost && host === targetHost) {
          internal.push(link);
        } else {
          external.push(link);
        }
      }
    }

    const sortBySeverity = (arr: LinkCheckResult[]) =>
      [...arr].sort((a, b) => {
        const score = (l: LinkCheckResult) => {
          const rest = isLinkAccessRestricted(l);
          if (l.is_broken && !rest) return 0;
          if (rest) return 1;
          if (l.response_time_ms >= 1000) return 2;
          return 3;
        };
        return score(a) - score(b);
      });

    const buildBranch = (
      key: MapBranch['key'],
      title: string,
      subtitle: string,
      icon: typeof Globe,
      rawItems: LinkCheckResult[],
    ): MapBranch => {
      const sorted = sortBySeverity(rawItems);
      const restrictedCount = sorted.filter((l) => isLinkAccessRestricted(l)).length;
      const brokenCount = sorted.filter((l) => l.is_broken && !isLinkAccessRestricted(l)).length;
      return {
        key,
        title,
        subtitle,
        icon,
        items: sorted,
        brokenCount,
        restrictedCount,
      };
    };

    return [
      buildBranch('internal', 'Páginas internas', 'Rutas del mismo sitio', Globe, internal),
      buildBranch('external', 'Enlaces externos', 'Sitios de terceros', ExternalLink, external),
      buildBranch('images', 'Imágenes', 'Recursos visuales', ImageIcon, images),
      buildBranch('assets', 'Archivos técnicos', 'Scripts JS y estilos CSS', Code2, assets),
    ].filter((b) => b.items.length > 0);
  }, [links, onlyIssues, targetHost]);

  const totalBroken = useMemo(
    () => links.filter((l) => l.is_broken && !isLinkAccessRestricted(l)).length,
    [links],
  );

  return (
    <div className="p-4 sm:p-5 space-y-5 bg-zinc-50/50 dark:bg-[#0B0B0E]">
      {/* Controles del mapa */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
          <Network className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
          <span>Haz clic en cualquier nodo del mapa para ver su diagnóstico completo.</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-3 text-[11px] text-zinc-600 dark:text-zinc-400 mr-1">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500" /> Bien
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-500" /> Lento / Restr.
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-red-500" /> Roto
            </span>
          </div>

          <button
            type="button"
            onClick={() => setOnlyIssues((prev) => !prev)}
            className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
              onlyIssues
                ? 'bg-red-500/15 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
                : 'bg-white dark:bg-[#141418] border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
            }`}
          >
            {onlyIssues ? 'Mostrando solo problemas' : 'Solo problemas / lentos'}
          </button>
        </div>
      </div>

      {/* Nodo raíz (Sitio principal) */}
      <div className="flex flex-col items-center">
        <div className="w-full max-w-md rounded-xl border-2 border-amber-400/70 dark:border-amber-500/50 bg-white dark:bg-[#141418] px-4 py-3 shadow-xs text-center">
          <div className="text-[11px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
            Sitio principal · Salud {scan.metrics.health_score}/100
          </div>
          <div className="font-mono text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate mt-0.5">
            {scan.target_url}
          </div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
            {links.length} recursos analizados ·{' '}
            <span className={totalBroken > 0 ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-emerald-600 dark:text-emerald-400 font-semibold'}>
              {totalBroken === 0 ? '0 rotos' : `${totalBroken} rotos`}
            </span>
          </div>
        </div>

        {branches.length > 0 && (
          <div className="w-px h-5 bg-zinc-300 dark:bg-zinc-700" aria-hidden="true" />
        )}
      </div>

      {/* Ramas del mapa */}
      {branches.length === 0 ? (
        <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141418] py-10 px-4 text-center space-y-2">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {onlyIssues
              ? 'No hay nodos con errores, restricciones ni respuestas lentas.'
              : 'No hay enlaces para mostrar en el mapa.'}
          </p>
          {onlyIssues && (
            <button
              type="button"
              onClick={() => setOnlyIssues(false)}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25 transition-colors"
            >
              Ver todos los nodos
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {branches.map((branch) => {
            const Icon = branch.icon;
            const isCollapsed = Boolean(collapsedBranches[branch.key]);
            const showAll = Boolean(expandedLimits[branch.key]);
            const visibleItems = showAll
              ? branch.items
              : branch.items.slice(0, INITIAL_VISIBLE_PER_BRANCH);
            const hiddenCount = branch.items.length - visibleItems.length;

            return (
              <div
                key={branch.key}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden flex flex-col"
              >
                {/* Cabecera de rama */}
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedBranches((prev) => ({
                      ...prev,
                      [branch.key]: !prev[branch.key],
                    }))
                  }
                  className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#141418] flex items-center justify-between gap-2 text-left hover:bg-zinc-100/70 dark:hover:bg-[#18181D] transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
                    )}
                    <Icon className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {branch.title} ({branch.items.length})
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {branch.subtitle}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {branch.brokenCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-500/15 text-red-700 dark:text-red-300">
                        {branch.brokenCount} rotos
                      </span>
                    )}
                    {branch.restrictedCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                        {branch.restrictedCount} restr.
                      </span>
                    )}
                    {branch.brokenCount === 0 && branch.restrictedCount === 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                        OK
                      </span>
                    )}
                  </div>
                </button>

                {/* Lista de nodos conectados */}
                {!isCollapsed && (
                  <div className="p-3 pl-5 relative space-y-2">
                    <div
                      className="absolute left-3.5 top-3 bottom-3 w-px bg-zinc-200 dark:bg-zinc-800"
                      aria-hidden="true"
                    />
                    {visibleItems.map((link) => {
                      const restricted = isLinkAccessRestricted(link);
                      const trulyBroken = link.is_broken && !restricted;
                      const isSlow = !trulyBroken && !restricted && link.response_time_ms >= 1000;
                      const isSelected =
                        selectedLink?.url === link.url &&
                        selectedLink?.tag_type === link.tag_type;
                      const { host, path } = getShortPath(link.url);

                      const cardTone = trulyBroken
                        ? 'border-red-300 dark:border-red-900/70 bg-red-50/60 dark:bg-red-950/20 hover:bg-red-50 dark:hover:bg-red-950/35'
                        : restricted || isSlow
                          ? 'border-amber-300 dark:border-amber-900/70 bg-amber-50/50 dark:bg-amber-950/20 hover:bg-amber-50 dark:hover:bg-amber-950/35'
                          : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141418] hover:border-emerald-300 dark:hover:border-emerald-800';

                      return (
                        <div key={`${link.tag_type}-${link.url}`} className="relative pl-3">
                          <span
                            className="absolute -left-1.5 top-1/2 w-3 h-px bg-zinc-200 dark:bg-zinc-800"
                            aria-hidden="true"
                          />
                          <button
                            type="button"
                            onClick={() => onSelectLink(link)}
                            className={`w-full text-left rounded-lg border px-3 py-2 flex items-center justify-between gap-2 transition-colors ${cardTone} ${
                              isSelected ? 'ring-2 ring-amber-500/70' : ''
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {trulyBroken ? (
                                <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                              ) : restricted || isSlow ? (
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div className="font-mono text-xs text-zinc-900 dark:text-zinc-100 truncate">
                                  {branch.key === 'external' ? host : path}
                                </div>
                                {branch.key === 'external' && path !== '/ (Inicio)' && (
                                  <div className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                                    {path}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums">
                              <span
                                className={
                                  trulyBroken
                                    ? 'text-red-700 dark:text-red-300 font-semibold'
                                    : restricted || isSlow
                                      ? 'text-amber-700 dark:text-amber-300 font-semibold'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {link.status_code ?? 'ERR'}
                              </span>
                              {link.response_time_ms > 0 && (
                                <span className="text-zinc-400 dark:text-zinc-500">
                                  {link.response_time_ms}ms
                                </span>
                              )}
                            </div>
                          </button>
                        </div>
                      );
                    })}

                    {hiddenCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedLimits((prev) => ({ ...prev, [branch.key]: true }))
                        }
                        className="ml-3 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline"
                      >
                        Mostrar {hiddenCount} nodos más...
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
