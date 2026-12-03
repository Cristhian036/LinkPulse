import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Circle,
  ExternalLink,
  Globe,
  LogOut,
  Moon,
  Radar,
  ShieldCheck,
  Sun,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { ThemeMode } from '../hooks/useTheme';
import type { ActiveTab } from './Sidebar';

interface ProfileViewProps {
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
}

export function ProfileView({ theme, onSetTheme, onNavigateTab, onOpenAuth }: ProfileViewProps) {
  const {
    user,
    account,
    authLoading,
    signingIn,
    authError,
    signInWithGoogle,
    signOutUser,
    setAccount,
    refreshAccount,
    authorizedFetch,
  } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setDisplayName(account?.display_name || user?.displayName || '');
  }, [account?.display_name, user?.displayName]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [account?.photo_url, user?.photoURL]);

  useEffect(() => {
    if (user) {
      void refreshAccount();
    }
  }, [user, refreshAccount]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = displayName.trim();
    if (cleaned.length < 2) {
      setFeedback({ type: 'err', text: 'Ingresa un nombre visible de al menos 2 caracteres.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ display_name: cleaned }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo actualizar tu perfil.' });
        return;
      }
      setAccount(data);
      setFeedback({ type: 'ok', text: 'Nombre visible actualizado correctamente.' });
    } catch {
      setFeedback({ type: 'err', text: 'Error de conexión al guardar tu perfil.' });
    } finally {
      setSaving(false);
    }
  };

  if (authLoading) {
    return (
      <div className="max-w-6xl mx-auto space-y-6" aria-busy="true">
        <div className="space-y-2">
          <div className="h-7 w-48 bg-zinc-200 dark:bg-zinc-800 rounded animate-pulse" />
          <div className="h-4 w-96 max-w-full bg-zinc-200/70 dark:bg-zinc-800/70 rounded animate-pulse" />
        </div>
        <div className="surface-panel rounded-lg p-6 h-48 animate-pulse" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight text-balance">
            Perfil de cuenta
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
            Administra tu identidad, preferencias de interfaz y el estado de tus canales de monitoreo y Telegram.
          </p>
        </div>

        <section className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
          {/* Primary Action Column */}
          <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-2.5">
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Inicia sesión o crea tu cuenta
              </h2>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-xl">
                Usa tu correo y contraseña o tu cuenta de Google para mantener tus sitios monitoreados, guardar tu historial de auditorías y configurar tu propio bot de alertas en Telegram de forma privada.
              </p>
            </div>

            {authError && (
              <div
                role="alert"
                className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md px-3.5 py-2.5"
              >
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap"
              >
                <span>Iniciar sesión</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
              >
                <span>Crear cuenta</span>
              </button>
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                disabled={signingIn}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                <span>{signingIn ? 'Conectando...' : 'Continuar con Google'}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('scanner')}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Escáner sin cuenta</span>
              </button>
            </div>
          </div>

          {/* Clear Scannable Capabilities List (Nielsen #6 & #10) */}
          <div className="lg:col-span-5 p-6 sm:p-8 bg-zinc-50/70 dark:bg-[#0D0D10] space-y-4">
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Qué incluye tu cuenta personal
            </h3>
            <ul className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80 text-xs">
              <li className="py-3 first:pt-0 flex items-start gap-2.5">
                <Radar className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                    Monitoreo continuo 24/7
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                    Vigila caídas cada 1–15 min y ejecuta auditorías de enlaces y SSL cada 1–24 h.
                  </p>
                </div>
              </li>
              <li className="py-3 flex items-start gap-2.5">
                <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                    Bot de Telegram propio por cuenta
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                    Guarda tu token cifrado, vincula tu Chat ID y recibe alertas instantáneas.
                  </p>
                </div>
              </li>
              <li className="py-3 last:pb-0 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                    Historial persistente y reportes CSV
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                    Conserva todas tus auditorías, tendencias de salud y registros de incidentes.
                  </p>
                </div>
              </li>
            </ul>
          </div>
        </section>
      </div>
    );
  }

  const tg = account?.telegram;
  const prefs = account?.preferences;
  const stats = account?.stats;
  const photoUrl = account?.photo_url || user.photoURL || null;
  const effectiveName =
    account?.display_name || user.displayName || account?.email || user.email || 'Usuario';
  const initials =
    effectiveName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'U';

  const activeRulesCount = prefs
    ? [
        prefs.alert_outage_recovery,
        prefs.alert_ssl_expiring,
        prefs.alert_broken_links,
        prefs.alert_digest,
        prefs.alert_worker_down,
      ].filter(Boolean).length
    : 0;

  const memberSince = account?.created_at
    ? new Date(account.created_at).toLocaleDateString('es-PE', {
        timeZone: 'America/Lima',
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      })
    : 'Reciente';

  const lastDigestText = account?.last_digest_sent_at
    ? new Date(account.last_digest_sent_at).toLocaleString('es-PE', {
        timeZone: 'America/Lima',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : 'Sin envíos registrados';

  const setupChecklist: Array<{
    id: string;
    title: string;
    detail: string;
    done: boolean;
    actionLabel: string;
    targetTab: ActiveTab;
  }> = [
    {
      id: 'account',
      title:
        user.provider === 'password'
          ? 'Cuenta autenticada con correo y contraseña'
          : 'Cuenta autenticada con Google',
      detail: account?.email || user.email || 'Sesión activa',
      done: true,
      actionLabel: 'Activo',
      targetTab: 'profile',
    },
    {
      id: 'bot',
      title: 'Token del bot de Telegram configurado',
      detail: tg?.bot_username
        ? `Bot conectado: @${tg.bot_username}`
        : 'Pega el token obtenido en @BotFather para enviar notificaciones.',
      done: Boolean(tg?.bot_configured),
      actionLabel: tg?.bot_configured ? 'Revisar bot' : 'Configurar bot',
      targetTab: 'telegram',
    },
    {
      id: 'chat',
      title: 'Chat ID de Telegram vinculado',
      detail: tg?.linked
        ? `Destino activo: ${tg.chat_id}`
        : 'Vincula tu chat personal o grupo para recibir alertas en tiempo real.',
      done: Boolean(tg?.linked),
      actionLabel: tg?.linked ? 'Probar canal' : 'Vincular chat',
      targetTab: 'telegram',
    },
    {
      id: 'monitor',
      title: 'Primer sitio en monitoreo continuo',
      detail:
        (stats?.monitors_total ?? 0) > 0
          ? `${stats?.monitors_total} sitio(s) registrado(s) en vigilancia automática.`
          : 'Agrega una página web para vigilar caídas y auditar enlaces automáticamente.',
      done: (stats?.monitors_total ?? 0) > 0,
      actionLabel: (stats?.monitors_total ?? 0) > 0 ? 'Ver monitores' : 'Agregar sitio',
      targetTab: 'monitors',
    },
  ];

  const completedSteps = setupChecklist.filter((step) => step.done).length;
  const hasUnsavedName =
    displayName.trim().length >= 2 &&
    displayName.trim() !== (account?.display_name || user.displayName || '').trim();

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight text-balance">
            Perfil de cuenta
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
            Información de tu cuenta, progreso de configuración, actividad acumulada y preferencias de interfaz.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateTab('telegram')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap"
          >
            <Bell className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Configurar Telegram</span>
          </button>

          {confirmSignOut ? (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 rounded-md transition-colors whitespace-nowrap"
              >
                Confirmar salida
              </button>
              <button
                type="button"
                onClick={() => setConfirmSignOut(false)}
                className="px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-md transition-colors whitespace-nowrap"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmSignOut(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Cerrar sesión</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`text-xs sm:text-sm rounded-md px-4 py-3 border flex items-center justify-between gap-3 ${
            feedback.type === 'err'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/70 text-red-900 dark:text-red-200'
              : 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Cerrar aviso"
            className="text-current opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Account Activity KPI Strip */}
      <section className="surface-panel rounded-lg grid grid-cols-2 lg:grid-cols-4 gap-px bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
        <div className="p-4 bg-white dark:bg-[#111114] space-y-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Sitios monitoreados</span>
          <div className="text-2xl font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {stats?.monitors_total ?? 0}
          </div>
          <div className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            {stats?.monitors_up ?? 0} operativos · {stats?.monitors_down ?? 0} caídos
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-[#111114] space-y-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Auditorías guardadas</span>
          <div className="text-2xl font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
            {stats?.scans_total ?? 0}
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            Historial persistido en cuenta
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-[#111114] space-y-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Alertas enviadas</span>
          <div className="text-2xl font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {stats?.telegram_sent_total ?? 0}
          </div>
          <div className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            de {stats?.incidents_total ?? 0} eventos registrados
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-[#111114] space-y-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Canal Telegram</span>
          <div
            className={`text-lg font-mono font-bold truncate pt-1 ${
              tg?.linked
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {tg?.linked ? 'VINCULADO' : 'PENDIENTE'}
          </div>
          <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 truncate">
            {tg?.bot_username ? `@${tg.bot_username}` : 'Sin bot asignado'}
          </div>
        </div>
      </section>

      {/* Identity & Editable Profile Panel + Guided Setup Checklist */}
      <section className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
        {/* Left: Identity & Name Edit */}
        <div className="lg:col-span-7 flex flex-col">
          <div className="p-5 sm:p-6 flex items-center gap-4 border-b border-zinc-200 dark:border-zinc-800">
            {photoUrl && !avatarFailed ? (
              <img
                src={photoUrl}
                alt={`Foto de perfil de ${effectiveName}`}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-14 h-14 rounded-full object-cover shrink-0 border border-zinc-200 dark:border-zinc-700"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-base font-bold flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}

            <div className="min-w-0 space-y-1">
              <div className="text-lg font-bold text-zinc-900 dark:text-zinc-100 truncate">
                {effectiveName}
              </div>
              <div className="text-xs font-mono text-zinc-600 dark:text-zinc-400 truncate">
                {account?.email || user.email}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <span>
                  {user.provider === 'password'
                    ? 'Acceso con correo y contraseña'
                    : 'Acceso con Google'}
                </span>
                <span aria-hidden="true">·</span>
                <span>Miembro desde {memberSince}</span>
                {account?.id && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">Cuenta #{account.id}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="p-5 sm:p-6 space-y-4 flex-1 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Datos del perfil
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-display-name"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
                  >
                    Nombre visible
                  </label>
                  <input
                    id="profile-display-name"
                    type="text"
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Tu nombre o equipo"
                    className="w-full px-3 py-2 text-xs bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="profile-email"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
                  >
                    Correo electrónico
                  </label>
                  <input
                    id="profile-email"
                    type="email"
                    value={account?.email || user.email || ''}
                    readOnly
                    className="w-full px-3 py-2 text-xs font-mono bg-zinc-100/80 dark:bg-[#111114] border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-500 dark:text-zinc-400 cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {hasUnsavedName
                  ? 'Tienes cambios pendientes por guardar.'
                  : 'Este nombre aparece en la consola y tus reportes.'}
              </p>
              <button
                type="submit"
                disabled={saving || !hasUnsavedName}
                className="px-4 py-2 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {saving ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        </div>

        {/* Right: Guided Setup Checklist (Nielsen #1 & #6) */}
        <div className="lg:col-span-5 p-5 sm:p-6 bg-zinc-50/60 dark:bg-[#0D0D10] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Lista de puesta en marcha
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Progreso de configuración de tu monitoreo y alertas.
              </p>
            </div>
            <span className="font-mono text-xs font-semibold tabular-nums text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
              {completedSteps}/{setupChecklist.length}
            </span>
          </div>

          <div className="h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden" aria-hidden="true">
            <div
              className="h-full bg-amber-500 transition-all duration-300"
              style={{ width: `${Math.round((completedSteps / setupChecklist.length) * 100)}%` }}
            />
          </div>

          <ul className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80 text-xs">
            {setupChecklist.map((item) => (
              <li key={item.id} className="py-3 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {item.done ? (
                    <CheckCircle2
                      className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle
                      className="w-4 h-4 text-zinc-400 dark:text-zinc-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                      {item.title}
                    </div>
                    <p className="text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                </div>
                {item.targetTab !== 'profile' && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab(item.targetTab)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap shrink-0 mt-0.5"
                  >
                    <span>{item.actionLabel}</span>
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Two-Column Split: Telegram Channel Summary + Interface Preferences */}
      <section className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
        {/* Left: Telegram Summary */}
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Canal de Telegram y alertas
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Resumen de la configuración activa para tu cuenta.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('telegram')}
              className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap shrink-0"
            >
              Editar en Telegram
            </button>
          </div>

          <dl className="divide-y divide-zinc-100 dark:divide-zinc-800/70 text-xs">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-500 dark:text-zinc-400">Bot de la cuenta</dt>
              <dd className="font-mono text-zinc-900 dark:text-zinc-100 text-right truncate">
                {tg?.bot_username ? (
                  <a
                    href={`https://t.me/${tg.bot_username}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 hover:underline font-semibold"
                  >
                    <span>@{tg.bot_username}</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                ) : (
                  'Sin configurar'
                )}
              </dd>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-500 dark:text-zinc-400">Token propio</dt>
              <dd className="font-mono text-zinc-900 dark:text-zinc-100 text-right truncate">
                {tg?.uses_custom_bot && tg.bot_token_masked ? tg.bot_token_masked : 'No registrado'}
              </dd>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-500 dark:text-zinc-400">Chat ID de destino</dt>
              <dd className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100 text-right truncate">
                {tg?.chat_id ? tg.chat_id : 'Sin vincular'}
              </dd>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-500 dark:text-zinc-400">Reglas activas</dt>
              <dd className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100 text-right">
                {activeRulesCount} de 5 eventos
              </dd>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-500 dark:text-zinc-400">Resumen periódico</dt>
              <dd className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100 text-right">
                {prefs?.alert_digest ? `Cada ${prefs.digest_interval_hours} h` : 'Desactivado'}
              </dd>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-500 dark:text-zinc-400">Último resumen</dt>
              <dd className="font-mono tabular-nums text-zinc-600 dark:text-zinc-400 text-right">
                {lastDigestText}
              </dd>
            </div>
          </dl>
        </div>

        {/* Right: Appearance & Quick Workspace Navigation */}
        <div className="p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Preferencias de interfaz y accesos
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Personaliza el aspecto visual de la consola y navega rápidamente a tus herramientas.
            </p>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Tema de la consola
            </span>
            <div
              className="grid grid-cols-2 gap-1.5 p-1 bg-zinc-100 dark:bg-[#141418] border border-zinc-200/80 dark:border-zinc-800 rounded-md max-w-xs"
              role="group"
              aria-label="Seleccionar tema de interfaz"
            >
              <button
                type="button"
                onClick={() => onSetTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium rounded transition-colors whitespace-nowrap ${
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
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium rounded transition-colors whitespace-nowrap ${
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

          <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800/70 space-y-2.5">
            <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Accesos directos de tu cuenta
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onNavigateTab('monitors')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
              >
                <Radar className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>Gestionar monitores</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('scanner')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>Abrir escáner</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('telegram')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
              >
                <Bell className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>Alertas Telegram</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
