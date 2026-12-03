import { useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  Globe,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  Radar,
  Search,
  Sun,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { computeSessionSummary } from '../../back/lib/scanner-core';
import type { ThemeMode } from '../hooks/useTheme';
import type { ScanRecord } from '../../back/types/linkpulse';
import { ScrambleText } from './ScrambleText';

export type ActiveTab =
  | 'scanner'
  | 'audits'
  | 'monitors'
  | 'telegram'
  | 'observability'
  | 'profile'
  | 'login'
  | 'register';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onGoHome?: () => void;
  history: ScanRecord[];
  activeJobId: string | null;
  onSelectScan: (scan: ScanRecord) => void;
  onClearHistory?: () => Promise<boolean>;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
}

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  shortcut: string;
  icon: typeof Globe;
}> = [
  { id: 'scanner', label: 'Escáner', shortcut: '1', icon: Globe },
  { id: 'audits', label: 'Auditorías', shortcut: '2', icon: ListChecks },
  { id: 'monitors', label: 'Monitores', shortcut: '3', icon: Radar },
  { id: 'telegram', label: 'Alertas Telegram', shortcut: '4', icon: Bell },
  { id: 'observability', label: 'Observabilidad', shortcut: '5', icon: Activity },
  { id: 'profile', label: 'Perfil', shortcut: '6', icon: User },
];

function formatShortTime(iso: string): string {
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'ahora';
  if (diffSec < 3600) return `hace ${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `hace ${Math.floor(diffSec / 3600)}h`;
  return new Date(iso).toLocaleDateString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: 'short' });
}

export function BrandMark() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="24" height="24" rx="5" fill="#18181B" />
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="23"
        rx="4.5"
        stroke="#F59E0B"
        strokeOpacity="0.45"
      />
      <path
        d="M4.5 12.5H8.2L10.3 7.5L13.4 16.5L15.6 12.5H19.5"
        stroke="#F59E0B"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Sidebar({
  activeTab,
  onSelectTab,
  onGoHome,
  history,
  activeJobId,
  onSelectScan,
  onClearHistory,
  mobileOpen,
  onCloseMobile,
  theme,
  onSetTheme,
}: SidebarProps) {
  const { user, account, signOutUser } = useAuth();
  const [historyFilter, setHistoryFilter] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);
  const session = useMemo(() => computeSessionSummary(history), [history]);

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return history;
    return history.filter((item) => item.target_url.toLowerCase().includes(q));
  }, [history, historyFilter]);

  const sidebarBody = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0D0D10] border-r border-zinc-200 dark:border-zinc-800/90 overflow-hidden">
      {/* Brand Header */}
      <div className="h-14 px-4 border-b border-zinc-200 dark:border-zinc-800/90 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={() => {
            if (onGoHome) {
              onGoHome();
            } else {
              onSelectTab('scanner');
            }
            onCloseMobile();
          }}
          title="Volver a la página de inicio"
          className="flex items-center gap-2.5 min-w-0 text-left rounded-md focus-visible:outline-amber-500"
        >
          <BrandMark />
          <ScrambleText
            text="LinkPulse"
            className="text-[16px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0"
          />
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Cerrar menú lateral"
          className="lg:hidden p-1.5 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded-md transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Navegación principal" className="p-3 space-y-0.5 shrink-0">
        <div className="px-2.5 pb-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-500">
          Consola
        </div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              title={`${item.label} (atajo de teclado: ${item.shortcut})`}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-amber-500/12 dark:bg-amber-500/14 text-amber-800 dark:text-amber-300 font-semibold'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-zinc-400 dark:text-zinc-500'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              <kbd className="hidden lg:inline text-[10px] font-mono text-zinc-400 dark:text-zinc-600 shrink-0">
                {item.shortcut}
              </kbd>
            </button>
          );
        })}
      </nav>

      {/* Session Health Summary Strip (Clear Human Labels — Nielsen #2) */}
      <div className="px-3 pb-3 shrink-0">
        <div className="grid grid-cols-3 border border-zinc-200 dark:border-zinc-800 rounded-md divide-x divide-zinc-200 dark:divide-zinc-800 bg-zinc-50/70 dark:bg-[#111114]">
          <div className="px-1.5 py-2 text-center" title="Puntaje promedio de salud en la sesión">
            <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Salud</div>
            <div
              className={`text-xs font-mono font-semibold tabular-nums mt-0.5 ${
                session.avgHealthScore === null
                  ? 'text-zinc-400 dark:text-zinc-500'
                  : session.avgHealthScore >= 80
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : session.avgHealthScore >= 50
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-red-600 dark:text-red-400'
              }`}
            >
              {session.avgHealthScore !== null ? `${session.avgHealthScore}` : '—'}
            </div>
          </div>
          <div className="px-1.5 py-2 text-center" title="Auditorías completadas">
            <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Escaneos</div>
            <div className="text-xs font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
              {session.completedScans}
            </div>
          </div>
          <div className="px-1.5 py-2 text-center" title="Total de enlaces rotos encontrados">
            <div className="text-[10px] text-zinc-500 dark:text-zinc-400">Rotos</div>
            <div
              className={`text-xs font-mono font-semibold tabular-nums mt-0.5 ${
                session.totalBrokenLinks > 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-zinc-900 dark:text-zinc-100'
              }`}
            >
              {session.totalBrokenLinks}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Scans List (Scrollable middle region so Footer never clips) */}
      <div className="pt-3 px-3 border-t border-zinc-200/80 dark:border-zinc-800/80 flex-1 min-h-0 flex flex-col">
        <div className="flex items-center justify-between mb-2 px-1.5 shrink-0 gap-2">
          <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            Escaneos recientes
          </span>
          {history.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500">
                {filteredHistory.length}
                {historyFilter.trim() ? `/${history.length}` : ''}
              </span>
              {onClearHistory && (
                confirmClear ? (
                  <div className="inline-flex items-center gap-1 text-[10px]">
                    <button
                      type="button"
                      disabled={clearingHistory}
                      onClick={async () => {
                        setClearingHistory(true);
                        await onClearHistory();
                        setClearingHistory(false);
                        setConfirmClear(false);
                        setHistoryFilter('');
                      }}
                      className="px-1.5 py-0.5 font-semibold text-white bg-red-600 hover:bg-red-500 rounded transition-colors disabled:opacity-50"
                    >
                      {clearingHistory ? '...' : 'Sí'}
                    </button>
                    <button
                      type="button"
                      disabled={clearingHistory}
                      onClick={() => setConfirmClear(false)}
                      className="px-1.5 py-0.5 text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 rounded"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    title="Limpiar historial de escaneos"
                    aria-label="Limpiar historial de escaneos"
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    <span>Limpiar</span>
                  </button>
                )
              )}
            </div>
          )}
        </div>

        {history.length > 3 && (
          <div className="relative mb-2 shrink-0">
            <Search
              className="w-3 h-3 text-zinc-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={historyFilter}
              onChange={(e) => setHistoryFilter(e.target.value)}
              placeholder="Filtrar historial..."
              aria-label="Filtrar escaneos recientes"
              className="w-full pl-7 pr-2.5 py-1.5 text-[11px] bg-zinc-50 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-amber-500"
            />
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto">
          {history.length === 0 ? (
            <div className="px-1.5 py-2 space-y-2">
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Aún no hay auditorías registradas en esta sesión.
              </p>
              {activeTab !== 'scanner' && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectTab('scanner');
                    onCloseMobile();
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                >
                  <span>Abrir escáner</span>
                </button>
              )}
            </div>
          ) : filteredHistory.length === 0 ? (
            <div className="px-1.5 py-2 space-y-1.5">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Sin coincidencias para &ldquo;{historyFilter}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setHistoryFilter('')}
                className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline"
              >
                Limpiar búsqueda
              </button>
            </div>
          ) : (
            <ul className="space-y-1 pb-3">
              {filteredHistory.map((item) => {
                const isSelected = activeTab === 'scanner' && activeJobId === item.job_id;
                const score = item.status === 'COMPLETED' ? item.metrics.health_score : 0;
                const barColor =
                  score >= 80
                    ? 'bg-emerald-500'
                    : score >= 50
                      ? 'bg-amber-500'
                      : 'bg-red-500';
                return (
                  <li key={item.job_id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectScan(item);
                        onSelectTab('scanner');
                        onCloseMobile();
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-md transition-colors border ${
                        isSelected
                          ? 'bg-zinc-100 dark:bg-[#18181B] border-zinc-300 dark:border-zinc-700'
                          : 'border-transparent hover:bg-zinc-50 dark:hover:bg-[#141418]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono truncate text-zinc-900 dark:text-zinc-100 font-medium">
                          {item.target_url.replace(/^https?:\/\//, '')}
                        </span>
                        <span className="text-[10px] text-zinc-400 dark:text-zinc-500 whitespace-nowrap shrink-0">
                          {formatShortTime(item.created_at)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                        <span
                          className={
                            item.status === 'FAILED'
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : item.status === 'COMPLETED'
                                ? score >= 80
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : score >= 50
                                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                    : 'text-red-600 dark:text-red-400 font-semibold'
                                : 'text-amber-600 dark:text-amber-400 font-semibold'
                          }
                        >
                          {item.status === 'COMPLETED'
                            ? `${score}/100 · ${item.metrics.broken_links} rotos`
                            : item.status === 'FAILED'
                              ? 'Error'
                              : 'En curso'}
                        </span>
                        <span className="truncate">
                          {item.cache_hit ? 'Caché' : 'Worker'}
                        </span>
                      </div>
                      {item.status === 'COMPLETED' && (
                        <div
                          className="mt-1.5 h-0.5 w-full bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden"
                          aria-hidden="true"
                        >
                          <div className={`h-full ${barColor}`} style={{ width: `${score}%` }} />
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* Account & Theme Footer (Always visible, never clipped) */}
      <div className="p-3 border-t border-zinc-200 dark:border-zinc-800/90 space-y-2 shrink-0 bg-white dark:bg-[#0D0D10]">
        {user && (
          <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md bg-zinc-50 dark:bg-[#141418] border border-zinc-200/80 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => {
                onSelectTab('profile');
                onCloseMobile();
              }}
              className="flex items-center gap-2 min-w-0 flex-1 text-left rounded hover:opacity-90 transition-opacity"
              aria-label="Abrir perfil de cuenta"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-full shrink-0 border border-zinc-200 dark:border-zinc-700"
                />
              ) : (
                <div className="w-6 h-6 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[11px] font-bold flex items-center justify-center shrink-0">
                  {(account?.display_name || user.email || 'U').slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {account?.display_name || user.displayName || user.email}
                </div>
                <div className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 truncate">
                  {account?.telegram.linked ? 'Telegram vinculado' : 'Ver perfil'}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              title="Cerrar sesión"
              aria-label="Cerrar sesión"
              className="p-1 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 rounded transition-colors shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div
          className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 dark:bg-[#141418] border border-zinc-200/80 dark:border-zinc-800 rounded-md"
          role="group"
          aria-label="Selector de tema claro y oscuro"
        >
          <button
            type="button"
            onClick={() => onSetTheme('dark')}
            aria-pressed={theme === 'dark'}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              theme === 'dark'
                ? 'bg-[#222227] text-amber-400 shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Moon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Oscuro</span>
          </button>
          <button
            type="button"
            onClick={() => onSetTheme('light')}
            aria-pressed={theme === 'light'}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              theme === 'light'
                ? 'bg-white text-zinc-900 shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Claro</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[260px] shrink-0 h-screen sticky top-0">
        {sidebarBody}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-zinc-950/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-72 max-w-[85vw] h-full">{sidebarBody}</aside>
        </div>
      )}
    </>
  );
}

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onGoHome?: () => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
  onOpenMobile: () => void;
}

const BREADCRUMBS: Record<ActiveTab, { root: string; page: string }> = {
  scanner: { root: 'LinkPulse', page: 'Escáner en Vivo' },
  audits: { root: 'LinkPulse', page: 'Listas de Auditorías' },
  monitors: { root: 'LinkPulse', page: 'Monitores Continuos' },
  telegram: { root: 'LinkPulse', page: 'Alertas Telegram' },
  observability: { root: 'LinkPulse', page: 'Observabilidad' },
  profile: { root: 'LinkPulse', page: 'Perfil de cuenta' },
  login: { root: 'LinkPulse', page: 'Iniciar sesión' },
  register: { root: 'LinkPulse', page: 'Crear cuenta' },
};

export function TopBar({
  activeTab,
  onSelectTab,
  onGoHome,
  onOpenAuth,
  onOpenMobile,
}: TopBarProps) {
  const { user, authLoading } = useAuth();
  const crumb = BREADCRUMBS[activeTab];
  const isAuthPage = activeTab === 'login' || activeTab === 'register';

  return (
    <header className="h-14 bg-white/95 dark:bg-[#0D0D10]/95 backdrop-blur-sm border-b border-zinc-200 dark:border-zinc-800/90 px-4 sm:px-8 flex items-center justify-between gap-3 sm:gap-6 sticky top-0 z-20">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Abrir menú lateral"
          className="lg:hidden p-1.5 -ml-1.5 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-md transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>
        <nav aria-label="Ruta de navegación" className="flex items-center gap-2 text-sm min-w-0">
          <button
            type="button"
            onClick={() => (onGoHome ? onGoHome() : onSelectTab('scanner'))}
            className="text-zinc-400 dark:text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 font-medium hidden sm:inline whitespace-nowrap transition-colors"
          >
            {crumb.root}
          </button>
          <span className="text-zinc-300 dark:text-zinc-700 hidden sm:inline" aria-hidden="true">
            /
          </span>
          <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {crumb.page}
          </span>
        </nav>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {!authLoading && !user && !isAuthPage && (
          <>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="px-2.5 sm:px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="px-3 sm:px-3.5 py-1.5 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap"
            >
              Crear cuenta
            </button>
          </>
        )}

        {activeTab !== 'scanner' && (user || isAuthPage) && (
          <button
            type="button"
            onClick={() => onSelectTab('scanner')}
            className="px-3.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Ir al escáner
          </button>
        )}
      </div>
    </header>
  );
}
