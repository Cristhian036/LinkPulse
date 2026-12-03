import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  MinusCircle,
  PlugZap,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type {
  IncidentRecord,
  TelegramBotTestResult,
  TelegramDetectedChat,
  UserAlertPreferences,
} from '../../back/types/linkpulse';

const DIGEST_OPTIONS = [
  { value: 6, label: 'Cada 6 horas' },
  { value: 12, label: 'Cada 12 horas' },
  { value: 24, label: 'Diario (cada 24 horas)' },
  { value: 72, label: 'Cada 3 días' },
];

type DeliveryStatusFilter = 'all' | 'sent' | 'failed' | 'skipped';

interface TelegramAlertsViewProps {
  onGoToScanner?: () => void;
  onOpenAuth?: (mode: 'login' | 'register') => void;
}

export function TelegramAlertsView({ onGoToScanner, onOpenAuth }: TelegramAlertsViewProps) {
  const {
    user,
    account,
    authLoading,
    signingIn,
    authError,
    signInWithGoogle,
    refreshAccount,
    setAccount,
    authorizedFetch,
  } = useAuth();

  const [botTokenInput, setBotTokenInput] = useState('');
  const [showBotToken, setShowBotToken] = useState(false);
  const [botTestResult, setBotTestResult] = useState<TelegramBotTestResult | null>(null);
  const [detectedChats, setDetectedChats] = useState<TelegramDetectedChat[]>([]);
  const [detectWarning, setDetectWarning] = useState<string | null>(null);
  const [detectCheckedOnce, setDetectCheckedOnce] = useState(false);
  const [manualChatId, setManualChatId] = useState('');
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [confirmDeleteToken, setConfirmDeleteToken] = useState(false);
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryStatusFilter>('all');
  const [deliverySearch, setDeliverySearch] = useState('');
  const [showAllDeliveries, setShowAllDeliveries] = useState(false);

  useEffect(() => {
    setManualChatId(account?.telegram.chat_id ?? '');
  }, [account?.telegram.chat_id]);

  const loadDeliveries = useCallback(async () => {
    if (!user) return;
    try {
      const res = await authorizedFetch('/api/incidents');
      if (res.ok) {
        const data = await res.json();
        setIncidents(data.incidents || []);
      }
    } catch {
      // ignore transient error
    }
  }, [authorizedFetch, user]);

  useEffect(() => {
    if (user) {
      void loadDeliveries();
    } else {
      setIncidents([]);
    }
  }, [user, loadDeliveries]);

  // Poll automatically when a /start link code is active and not yet linked
  useEffect(() => {
    if (!user || !account?.telegram.active_link_code || account.telegram.linked) return;
    if (!account.telegram.bot_configured) return;

    const timer = window.setInterval(async () => {
      try {
        const res = await authorizedFetch('/api/account/telegram/check-link', { method: 'POST' });
        if (res.ok) {
          const updated = await res.json();
          setAccount(updated);
          if (updated.telegram?.linked) {
            setFeedback({
              type: 'ok',
              text: 'Tu cuenta de Telegram fue vinculada automáticamente.',
            });
            void loadDeliveries();
          }
        }
      } catch {
        // ignore transient polling failure
      }
    }, 4500);

    return () => window.clearInterval(timer);
  }, [
    user,
    account?.telegram.active_link_code,
    account?.telegram.linked,
    account?.telegram.bot_configured,
    authorizedFetch,
    setAccount,
    loadDeliveries,
  ]);

  const handleTestBotConnection = async () => {
    const candidateToken = botTokenInput.trim();
    if (!candidateToken && !account?.telegram.bot_configured) {
      setFeedback({
        type: 'err',
        text: 'Ingresa primero el token de tu bot obtenido en @BotFather para probar la conexión.',
      });
      return;
    }

    setBusy('test-bot');
    setFeedback(null);
    setDetectWarning(null);
    try {
      const res = await authorizedFetch('/api/account/telegram/verify-bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(candidateToken ? { bot_token: candidateToken } : {}),
      });
      const data = (await res.json()) as TelegramBotTestResult;
      if (!res.ok || !data.ok) {
        setBotTestResult(null);
        setFeedback({
          type: 'err',
          text: data.detail || 'No se pudo establecer conexión con el bot de Telegram.',
        });
        return;
      }

      setBotTestResult(data);
      setDetectedChats(data.recent_chats || []);
      setDetectWarning(data.updates_warning ?? null);
      setDetectCheckedOnce(true);
      setFeedback({
        type: 'ok',
        text: data.bot?.username
          ? `Conexión verificada con @${data.bot.username}. Sigue las instrucciones para obtener y guardar tu Chat ID.`
          : 'Conexión verificada correctamente con el bot de Telegram.',
      });
    } catch {
      setFeedback({
        type: 'err',
        text: 'Error de red al probar la conexión con la API de Telegram.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleDetectRecentChats = async () => {
    const candidateToken = botTokenInput.trim();
    if (!candidateToken && !account?.telegram.bot_configured) {
      setFeedback({
        type: 'err',
        text: 'Ingresa o guarda el token de tu bot en el Paso 1 antes de detectar tu Chat ID.',
      });
      return;
    }

    setBusy('detect-chat');
    setFeedback(null);
    setDetectWarning(null);
    try {
      const res = await authorizedFetch('/api/account/telegram/detect-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(candidateToken ? { bot_token: candidateToken } : {}),
      });
      const data = (await res.json()) as TelegramBotTestResult;
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          text: data.detail || 'No se pudieron consultar los mensajes recientes del bot.',
        });
        return;
      }

      setBotTestResult(data);
      const chats = data.recent_chats || [];
      setDetectedChats(chats);
      setDetectWarning(data.updates_warning ?? null);
      setDetectCheckedOnce(true);

      if (chats.length > 0) {
        setFeedback({
          type: 'ok',
          text: `Se ${chats.length === 1 ? 'detectó 1 chat reciente' : `detectaron ${chats.length} chats recientes`}. Pulsa "Usar y guardar" en tu chat.`,
        });
      } else if (!data.updates_warning) {
        setFeedback({
          type: 'err',
          text: 'No se encontraron mensajes recientes en el bot. Abre el enlace directo al bot, pulsa Iniciar o envíale un mensaje y vuelve a pulsar Detectar.',
        });
      }
    } catch {
      setFeedback({
        type: 'err',
        text: 'Error de red al consultar actualizaciones recientes del bot.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleApplyDetectedChatId = async (chat: TelegramDetectedChat) => {
    setBusy(`apply-chat-${chat.chat_id}`);
    setFeedback(null);
    setManualChatId(chat.chat_id);
    try {
      const res = await authorizedFetch('/api/account/telegram', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chat.chat_id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo guardar el Chat ID.' });
        return;
      }
      setAccount(data);
      setFeedback({
        type: 'ok',
        text: `Chat ID ${chat.chat_id} (${chat.title}) guardado en tu cuenta. Ya puedes pulsar "Probar notificación".`,
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveBotToken = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('save-token');
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/telegram/bot-token', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bot_token: botTokenInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo validar el token del bot.' });
        return;
      }
      setAccount(data);
      setBotTokenInput('');
      setShowBotToken(false);
      if (data.telegram?.bot_username) {
        setBotTestResult((prev) => ({
          ok: true,
          bot: {
            id: prev?.bot?.id ?? null,
            first_name: prev?.bot?.first_name ?? null,
            username: data.telegram.bot_username,
            bot_url: `https://t.me/${data.telegram.bot_username}`,
            can_join_groups: prev?.bot?.can_join_groups ?? true,
          },
          recent_chats: prev?.recent_chats ?? detectedChats,
          updates_warning: prev?.updates_warning ?? null,
        }));
      }
      setFeedback({
        type: 'ok',
        text: data.telegram?.bot_username
          ? `Bot @${data.telegram.bot_username} verificado y guardado de forma cifrada en tu cuenta.`
          : 'Token del bot verificado y guardado en tu cuenta.',
      });
    } catch {
      setFeedback({ type: 'err', text: 'Error de conexión al validar el token del bot.' });
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteBotToken = async () => {
    setBusy('delete-token');
    setConfirmDeleteToken(false);
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/telegram/bot-token', {
        method: 'DELETE',
      });
      if (res.ok) {
        const data = await res.json();
        setAccount(data);
        setBotTokenInput('');
        setBotTestResult(null);
        setDetectedChats([]);
        setDetectWarning(null);
        setDetectCheckedOnce(false);
        setFeedback({ type: 'ok', text: 'Token del bot eliminado de tu cuenta.' });
      }
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateLinkCode = async () => {
    setBusy('link-code');
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/telegram/link-code', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo generar el código.' });
        return;
      }
      await refreshAccount();
      setFeedback({
        type: 'ok',
        text: data.link_url
          ? 'Enlace generado (válido por 10 minutos). Abre tu bot en Telegram y pulsa Iniciar.'
          : 'Código temporal generado. Guarda primero el token de tu bot en el Paso 1 para obtener el enlace directo.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleCheckLink = async () => {
    setBusy('check-link');
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/telegram/check-link', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo comprobar la vinculación.' });
        return;
      }
      setAccount(data);
      if (data.telegram?.linked) {
        setFeedback({ type: 'ok', text: 'Vinculación confirmada con Telegram.' });
      } else {
        setFeedback({
          type: 'err',
          text: 'Todavía no se recibió el comando /start en el bot. Pulsa Iniciar en Telegram e inténtalo de nuevo.',
        });
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSaveManualChatId = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('save-chat');
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/telegram', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: manualChatId.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo guardar el Chat ID.' });
        return;
      }
      setAccount(data);
      setFeedback({
        type: 'ok',
        text: 'Chat ID guardado. Puedes enviar un mensaje de prueba para verificar la entrega.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleUnlink = async () => {
    setBusy('unlink');
    setConfirmUnlink(false);
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/telegram', { method: 'DELETE' });
      if (res.ok) {
        const data = await res.json();
        setAccount(data);
        setManualChatId('');
        setFeedback({ type: 'ok', text: 'Telegram desvinculado de tu cuenta.' });
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSendTest = async () => {
    setBusy('test');
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/telegram/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: manualChatId.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo entregar la prueba.' });
        await loadDeliveries();
        return;
      }
      if (data.account) setAccount(data.account);
      setFeedback({ type: 'ok', text: 'Mensaje de prueba enviado correctamente a Telegram.' });
      await loadDeliveries();
    } finally {
      setBusy(null);
    }
  };

  const handleSendDigestNow = async () => {
    setBusy('digest');
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/telegram/digest', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo enviar el resumen.' });
        await loadDeliveries();
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Resumen de salud enviado a Telegram (${data.monitors_included} sitio${data.monitors_included === 1 ? '' : 's'}).`,
      });
      await Promise.all([refreshAccount(), loadDeliveries()]);
    } finally {
      setBusy(null);
    }
  };

  const handleTogglePreference = async (
    key: keyof UserAlertPreferences,
    value: boolean | number,
  ) => {
    setBusy(`pref-${key}`);
    setFeedback(null);
    try {
      const res = await authorizedFetch('/api/account/telegram', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: value }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.detail || 'No se pudo guardar la preferencia.' });
        return;
      }
      setAccount(data);
    } finally {
      setBusy(null);
    }
  };

  const handleCopyCommand = async (code: string) => {
    try {
      await navigator.clipboard.writeText(`/start ${code}`);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const deliveryCounts = useMemo(() => {
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    for (const item of incidents) {
      if (item.telegram_status === 'sent') sent += 1;
      else if (item.telegram_status === 'failed') failed += 1;
      else skipped += 1;
    }
    return { all: incidents.length, sent, failed, skipped };
  }, [incidents]);

  const filteredDeliveries = useMemo(() => {
    const q = deliverySearch.trim().toLowerCase();
    return incidents.filter((item) => {
      if (deliveryFilter === 'sent' && item.telegram_status !== 'sent') return false;
      if (deliveryFilter === 'failed' && item.telegram_status !== 'failed') return false;
      if (
        deliveryFilter === 'skipped' &&
        (item.telegram_status === 'sent' || item.telegram_status === 'failed')
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.detail.toLowerCase().includes(q) ||
        (item.telegram_error?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [incidents, deliveryFilter, deliverySearch]);

  const visibleDeliveries = showAllDeliveries
    ? filteredDeliveries
    : filteredDeliveries.slice(0, 10);

  if (authLoading) {
    return (
      <div className="max-w-6xl mx-auto space-y-6" aria-busy="true" aria-label="Cargando configuración de Telegram">
        <div className="space-y-2">
          <div className="h-7 w-56 rounded bg-zinc-200 dark:bg-zinc-800 animate-pulse" />
          <div className="h-4 w-96 max-w-full rounded bg-zinc-200/70 dark:bg-zinc-800/70 animate-pulse" />
        </div>
        <div className="surface-panel rounded-lg p-6 grid grid-cols-1 sm:grid-cols-3 gap-6">
          {[1, 2, 3].map((n) => (
            <div key={n} className="space-y-2">
              <div className="h-3 w-24 rounded bg-zinc-200 dark:bg-zinc-800 animate-pulse" />
              <div className="h-6 w-36 rounded bg-zinc-200 dark:bg-zinc-800 animate-pulse" />
              <div className="h-3 w-44 rounded bg-zinc-200/70 dark:bg-zinc-800/70 animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight">
            Alertas y reportes por Telegram
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
            Conecta tu chat o grupo de Telegram para recibir alertas de caídas, SSL por vencer, nuevos enlaces rotos y resúmenes periódicos.
          </p>
        </div>

        <section className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
          <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <h2 className="text-base sm:text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                Inicia sesión para vincular tu canal de Telegram
              </h2>
              <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-xl">
                Cada cuenta configura su propio bot cifrado y su destino de Telegram mediante enlace automático <span className="font-mono">/start</span> o ingresando manualmente su <span className="font-mono">Chat ID</span>.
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
              {onOpenAuth && (
                <>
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
                </>
              )}

              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                disabled={signingIn}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                <span>{signingIn ? 'Conectando...' : 'Continuar con Google'}</span>
              </button>

              {onGoToScanner && (
                <button
                  type="button"
                  onClick={onGoToScanner}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors whitespace-nowrap"
                >
                  <span>Escáner sin cuenta</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 p-6 sm:p-8 bg-zinc-50/60 dark:bg-[#0D0D10] space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Qué podrás configurar aquí
            </h3>
            <ul className="space-y-3.5 text-xs text-zinc-600 dark:text-zinc-400">
              <li className="flex items-start gap-2.5">
                <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">Token de bot propio y cifrado</div>
                  <p className="mt-0.5 leading-relaxed">Prueba tu token de @BotFather en vivo y guárdalo cifrado solo para tu cuenta.</p>
                </div>
              </li>
              <li className="flex items-start gap-2.5">
                <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">Detección rápida de Chat ID</div>
                  <p className="mt-0.5 leading-relaxed">Vincula chats privados o grupos con /start, detección automática o ingreso manual.</p>
                </div>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">Control granular por evento</div>
                  <p className="mt-0.5 leading-relaxed">Activa alertas de caídas, SSL próximo a vencer, enlaces rotos y resúmenes periódicos.</p>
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

  const RULE_ROWS: Array<{
    key: keyof UserAlertPreferences;
    title: string;
    description: string;
    checked: boolean;
  }> = [
    {
      key: 'alert_outage_recovery',
      title: 'Caída y recuperación del sitio web',
      description:
        'Notifica tras confirmar doble fallo consecutivo (DOWN) y vuelve a avisar cuando el sitio se recupera indicando la duración total fuera de línea.',
      checked: prefs?.alert_outage_recovery ?? true,
    },
    {
      key: 'alert_ssl_expiring',
      title: 'Certificado SSL próximo a vencer (< 15 días)',
      description:
        'Dispara una alerta preventiva en auditorías programadas cuando el certificado TLS de un sitio tenga menos días que el umbral configurado.',
      checked: prefs?.alert_ssl_expiring ?? true,
    },
    {
      key: 'alert_broken_links',
      title: 'Nuevos enlaces rotos tras auditoría',
      description:
        'Envía el detalle cuando una auditoría continua detecta enlaces 404/500 o un incremento respecto a la auditoría anterior.',
      checked: prefs?.alert_broken_links ?? true,
    },
    {
      key: 'alert_digest',
      title: 'Resumen periódico de salud de mis sitios',
      description:
        'Consolidado automático con estado UP/DOWN, índice de salud, enlaces rotos y vigencia SSL de todos tus sitios registrados.',
      checked: prefs?.alert_digest ?? true,
    },
    {
      key: 'alert_worker_down',
      title: 'Caída y recuperación de workers internos',
      description:
        'Avisa cuando una réplica de scanner-worker reporta up == 0 en Observabilidad y cuando retoma el procesamiento.',
      checked: prefs?.alert_worker_down ?? true,
    },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight text-balance">
            Alertas Telegram
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
            Vincula tu cuenta mediante enlace directo al bot (<span className="font-mono">/start</span>) o con tu <span className="font-mono">Chat ID</span> manual y controla qué eventos se envían.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {tg?.linked && (
            <button
              type="button"
              onClick={() => void handleSendDigestNow()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{busy === 'digest' ? 'Enviando...' : 'Enviar resumen ahora'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleSendTest()}
            disabled={busy !== null || (!tg?.linked && !manualChatId.trim())}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{busy === 'test' ? 'Enviando...' : 'Probar notificación'}</span>
          </button>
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

      {/* 3-Step Setup Progress Strip (Visibility of System Status) */}
      {(() => {
        const step1Done = Boolean(tg?.bot_configured);
        const step2Done = Boolean(tg?.linked);
        const step3Done = deliveryCounts.sent > 0;
        const steps = [
          {
            num: '1',
            label: 'Token del bot',
            detail: tg?.bot_username
              ? `@${tg.bot_username}`
              : step1Done
                ? 'Configurado'
                : 'Pendiente',
            done: step1Done,
          },
          {
            num: '2',
            label: 'Vincular Chat ID',
            detail: step2Done ? `ID ${tg?.chat_id}` : 'Pendiente',
            done: step2Done,
          },
          {
            num: '3',
            label: 'Probar envío',
            detail: step3Done
              ? `${deliveryCounts.sent} enviado${deliveryCounts.sent === 1 ? '' : 's'}`
              : 'Sin envíos aún',
            done: step3Done,
          },
        ];

        return (
          <section
            aria-label="Progreso de configuración de Telegram"
            className="surface-panel rounded-lg grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden"
          >
            {steps.map((step) => (
              <div key={step.num} className="px-4 py-3 flex items-center gap-3">
                {step.done ? (
                  <CheckCircle2
                    className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle
                    className="w-4 h-4 text-zinc-400 dark:text-zinc-600 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    Paso {step.num} · {step.label}
                  </div>
                  <div
                    className={`text-[11px] font-mono truncate ${
                      step.done
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    {step.done ? `Completado · ${step.detail}` : step.detail}
                  </div>
                </div>
              </div>
            ))}
          </section>
        );
      })()}

      {/* Connection Status Summary Strip */}
      <section className="surface-panel rounded-lg grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
        <div className="p-4 space-y-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Bot de tu cuenta</span>
          <div
            className={`text-lg font-mono font-bold truncate ${
              tg?.bot_configured
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {tg?.bot_username
              ? `@${tg.bot_username}`
              : tg?.bot_configured
                ? 'Configurado'
                : 'Sin token'}
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono truncate">
            {tg?.uses_custom_bot && tg.bot_token_masked
              ? `Token propio · ${tg.bot_token_masked}`
              : tg?.bot_configured
                ? 'Usando bot por defecto'
                : 'Ingresa tu token de @BotFather'}
          </div>
        </div>

        <div className="p-4 space-y-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Estado de vínculo de chat</span>
          <div
            className={`text-lg font-mono font-bold ${
              tg?.linked
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {tg?.linked ? 'VINCULADO' : 'SIN VINCULAR'}
          </div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono truncate">
            {tg?.linked
              ? `${tg.username ? `@${tg.username} · ` : ''}Chat ID ${tg.chat_id}`
              : 'Vincula vía /start o Chat ID'}
          </div>
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Cuenta autenticada</span>
            <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {account?.display_name || account?.email}
            </div>
            <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 truncate">
              {account?.email}
            </div>
          </div>
          {tg?.linked && (
            confirmUnlink ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleUnlink()}
                  disabled={busy !== null}
                  className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                >
                  Confirmar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmUnlink(false)}
                  disabled={busy !== null}
                  className="px-2 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmUnlink(true)}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Desvincular</span>
              </button>
            )
          )}
        </div>
      </section>

      {/* Step 1: Per-Account Bot Token Configuration & Live Connection Test */}
      {(() => {
        const activeBotUsername = botTestResult?.bot?.username ?? tg?.bot_username ?? null;
        const activeBotUrl =
          botTestResult?.bot?.bot_url ??
          (activeBotUsername ? `https://t.me/${activeBotUsername}` : null);
        const hasBotReady = Boolean(activeBotUsername || tg?.bot_configured);
        const tokenUnsaved = Boolean(botTokenInput.trim() && botTestResult?.ok);

        return (
          <section className="surface-panel rounded-lg overflow-hidden">
            <form onSubmit={handleSaveBotToken}>
              <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Paso 1 · Token de tu Bot de Telegram (por cuenta)
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                      Crea tu bot en <span className="font-mono">@BotFather</span> con <span className="font-mono">/newbot</span>, pega el token aquí, prueba la conexión y guárdalo cifrado para tu cuenta.
                    </p>
                  </div>
                </div>

                {tg?.uses_custom_bot && (
                  confirmDeleteToken ? (
                    <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-auto">
                      <button
                        type="button"
                        onClick={() => void handleDeleteBotToken()}
                        disabled={busy !== null}
                        className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                      >
                        Confirmar borrado
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteToken(false)}
                        disabled={busy !== null}
                        className="px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors whitespace-nowrap"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteToken(true)}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Eliminar token</span>
                    </button>
                  )
                )}
              </div>

              <div className="p-5 space-y-3">
                <div className="flex flex-col md:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <input
                      id="telegram-bot-token"
                      type={showBotToken ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      value={botTokenInput}
                      onChange={(e) => setBotTokenInput(e.target.value)}
                      placeholder={
                        tg?.uses_custom_bot && tg.bot_token_masked
                          ? `Token activo: ${tg.bot_token_masked} (pega uno nuevo para reemplazarlo)`
                          : 'Ej. 7123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
                      }
                      aria-label="Token del bot de Telegram"
                      className="w-full pl-3.5 pr-10 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowBotToken((v) => !v)}
                      aria-label={showBotToken ? 'Ocultar token' : 'Mostrar token'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 p-0.5"
                    >
                      {showBotToken ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleTestBotConnection()}
                      disabled={busy !== null || (!botTokenInput.trim() && !tg?.bot_configured)}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-800 dark:text-zinc-100 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                    >
                      <PlugZap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      <span>{busy === 'test-bot' ? 'Probando...' : 'Probar conexión'}</span>
                    </button>

                    <button
                      type="submit"
                      disabled={busy !== null || !botTokenInput.trim()}
                      className="flex-1 sm:flex-none px-4 py-2 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                    >
                      {busy === 'save-token' ? 'Guardando...' : 'Guardar token'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span>
                    Usa <strong>Probar conexión</strong> para verificar tu token en vivo con Telegram antes o después de guardarlo.
                  </span>
                  {activeBotUsername && (
                    <span className="font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                      Bot verificado: @{activeBotUsername}
                      {botTestResult?.bot?.id ? ` · ID ${botTestResult.bot.id}` : ''}
                    </span>
                  )}
                </div>

                {tokenUnsaved && (
                  <div className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-md px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Conexión comprobada con <strong>@{activeBotUsername}</strong>. Recuerda pulsar <strong>Guardar token</strong> para conservarlo cifrado en tu cuenta.
                    </span>
                  </div>
                )}
              </div>
            </form>

            {/* Verified Bot Instructions & Direct Telegram Link + Chat ID Auto-Detector */}
            {hasBotReady && (
              <div className="px-5 py-4 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-[#0D0D10] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                      <span>
                        Cómo obtener y guardar tu Chat ID
                        {activeBotUsername ? ` con @${activeBotUsername}` : ''}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {botTestResult?.bot?.first_name
                        ? `Bot conectado: ${botTestResult.bot.first_name} (@${activeBotUsername})`
                        : activeBotUsername
                          ? `Bot listo: @${activeBotUsername}`
                          : 'Bot operativo'}
                      {botTestResult?.bot?.can_join_groups ? ' · Compatible con grupos' : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {activeBotUrl && (
                      <a
                        href={activeBotUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap"
                      >
                        <span>Abrir @{activeBotUsername} en Telegram</span>
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleDetectRecentChats()}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-800 dark:text-zinc-100 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                    >
                      <Search className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      <span>{busy === 'detect-chat' ? 'Buscando chats...' : 'Detectar mi Chat ID'}</span>
                    </button>
                  </div>
                </div>

                <ol className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-zinc-600 dark:text-zinc-400 pt-1">
                  <li className="space-y-1">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                      01. Inicia conversación con el bot
                    </div>
                    <p className="leading-relaxed">
                      Pulsa <strong>Abrir {activeBotUsername ? `@${activeBotUsername}` : 'el bot'} en Telegram</strong> y haz clic en <strong>Iniciar</strong> (o envíale cualquier mensaje como <span className="font-mono">hola</span>). Para grupos, añádelo al grupo y escribe un mensaje.
                    </p>
                  </li>
                  <li className="space-y-1">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                      02. Obtén tu Chat ID
                    </div>
                    <p className="leading-relaxed">
                      Vuelve aquí y pulsa <strong>Detectar mi Chat ID</strong> para que LinkPulse lea tu chat automáticamente. También puedes obtener tu ID numérico escribiendo a <span className="font-mono">@userinfobot</span>.
                    </p>
                  </li>
                  <li className="space-y-1">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                      03. Guarda y verifica el envío
                    </div>
                    <p className="leading-relaxed">
                      Haz clic en <strong>Usar y guardar</strong> en el chat detectado (o pégalo abajo en <strong>Opción 2</strong>) y luego pulsa <strong>Probar notificación</strong> arriba.
                    </p>
                  </li>
                </ol>

                {detectWarning && (
                  <div className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-md px-3.5 py-2.5">
                    {detectWarning}
                  </div>
                )}

                {detectedChats.length > 0 && (
                  <div className="border border-zinc-200 dark:border-zinc-800 rounded-md bg-white dark:bg-[#111114] overflow-hidden">
                    <div className="px-3.5 py-2 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-1 text-xs">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        Chats recientes detectados en @{activeBotUsername || 'tu bot'} ({detectedChats.length})
                      </span>
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Selecciona uno para guardarlo en tu cuenta
                      </span>
                    </div>
                    <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                      {detectedChats.map((chat) => {
                        const isCurrent = tg?.chat_id === chat.chat_id;
                        return (
                          <div
                            key={chat.chat_id}
                            className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                                {chat.title}
                              </div>
                              <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate">
                                Chat ID: {chat.chat_id} · {chat.type === 'private' ? 'Chat privado' : chat.type}
                                {chat.username ? ` · @${chat.username}` : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleApplyDetectedChatId(chat)}
                              disabled={busy !== null}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                                isCurrent
                                  ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60'
                                  : 'text-zinc-950 bg-amber-500 hover:bg-amber-400'
                              }`}
                            >
                              {busy === `apply-chat-${chat.chat_id}`
                                ? 'Guardando...'
                                : isCurrent
                                  ? 'Chat activo'
                                  : 'Usar y guardar'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {detectCheckedOnce && detectedChats.length === 0 && !detectWarning && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Aún no aparecen mensajes recientes en el bot. Abre <strong>@{activeBotUsername}</strong> en Telegram, envíale <span className="font-mono">/start</span> o <span className="font-mono">hola</span> y vuelve a pulsar <strong>Detectar mi Chat ID</strong>.
                  </p>
                )}
              </div>
            )}
          </section>
        );
      })()}

      {/* Step 2: Dual Linking Frame: /start Automatic + Manual Chat ID */}
      <section className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
        {/* Left: Automatic /start Linking */}
        <div className="p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Opción 1: Vinculación automática con el bot (/start)
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
              Genera un código único de 10 minutos, abre el bot en Telegram y pulsa <strong>Iniciar</strong> para conectar tu chat automáticamente.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleGenerateLinkCode()}
              disabled={busy !== null}
              className="px-3.5 py-2 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md transition-colors"
            >
              {busy === 'link-code' ? 'Generando...' : 'Generar enlace de vinculación'}
            </button>

            {tg?.active_link_code && (
              <button
                type="button"
                onClick={() => void handleCheckLink()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-md transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${busy === 'check-link' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Verificar vinculación</span>
              </button>
            )}
          </div>

          {tg?.active_link_code && (
            <div className="p-3.5 rounded-md bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-zinc-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">Comando temporal activo:</span>
                <button
                  type="button"
                  onClick={() => void handleCopyCommand(tg.active_link_code!)}
                  className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 hover:underline font-medium"
                >
                  {copiedCmd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCmd ? 'Copiado' : 'Copiar comando'}</span>
                </button>
              </div>
              <div className="font-mono text-xs text-zinc-900 dark:text-zinc-100 bg-white dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 rounded px-3 py-2 break-all">
                /start {tg.active_link_code}
              </div>
              {tg.link_url && (
                <a
                  href={tg.link_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                >
                  <span>Abrir @{tg.bot_username} en Telegram</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              )}
            </div>
          )}
        </div>

        {/* Right: Manual Chat ID */}
        <form onSubmit={handleSaveManualChatId} className="p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Opción 2: Ingreso manual de Chat ID
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
              Ideal para grupos o canales de operación. Escribe el identificador numérico (negativo si es un grupo) y envíate una prueba.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="manual-chat-id"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              Telegram Chat ID
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="manual-chat-id"
                type="text"
                value={manualChatId}
                onChange={(e) => setManualChatId(e.target.value)}
                placeholder="Ej. 123456789 o -1001987654321"
                className="flex-1 px-3 py-2 text-xs font-mono bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={busy !== null}
                className="px-4 py-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100 bg-zinc-100 dark:bg-[#222227] hover:bg-zinc-200 dark:hover:bg-zinc-700 border border-zinc-300 dark:border-zinc-700 rounded-md transition-colors whitespace-nowrap"
              >
                {busy === 'save-chat' ? 'Guardando...' : 'Guardar Chat ID'}
              </button>
            </div>
          </div>

          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Asegúrate de haber iniciado conversación con el bot (o haberlo añadido como miembro/administrador del grupo) para que Telegram permita la entrega de mensajes.
          </p>
        </form>
      </section>

      {/* Alert Rules Matrix (All 5 Confirmed Events) */}
      <section className="surface-panel rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Reglas de notificación en Telegram
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Activa o desactiva cada tipo de evento de manera independiente para tu cuenta.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label
              htmlFor="digest-interval"
              className="text-xs text-zinc-500 dark:text-zinc-400 whitespace-nowrap"
            >
              Frecuencia resumen:
            </label>
            <select
              id="digest-interval"
              value={prefs?.digest_interval_hours ?? 24}
              onChange={(e) =>
                void handleTogglePreference('digest_interval_hours', Number(e.target.value))
              }
              disabled={busy !== null}
              className="px-2.5 py-1.5 text-xs font-mono bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-amber-500"
            >
              {DIGEST_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
          {RULE_ROWS.map((rule) => (
            <div
              key={rule.key}
              className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 hover:bg-zinc-50/70 dark:hover:bg-[#18181B]/50 transition-colors"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {rule.title}
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-2xl">
                  {rule.description}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span
                  className={`text-[11px] font-mono font-semibold whitespace-nowrap ${
                    rule.checked
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  {busy === `pref-${rule.key}`
                    ? 'Guardando...'
                    : rule.checked
                      ? 'Activada'
                      : 'Desactivada'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={rule.checked}
                  aria-label={`${rule.title}: ${rule.checked ? 'activada' : 'desactivada'}`}
                  disabled={busy !== null}
                  onClick={() => void handleTogglePreference(rule.key, !rule.checked)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    rule.checked
                      ? 'bg-amber-500'
                      : 'bg-zinc-300 dark:bg-zinc-700'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      rule.checked ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Delivery Log */}
      <section className="surface-panel rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Registro de envíos a Telegram ({incidents.length})
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Historial de alertas, pruebas y resúmenes procesados para tu cuenta.
            </p>
          </div>

          {incidents.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
              <div
                className="flex flex-wrap items-center rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] p-0.5 text-[11px] max-w-full"
                role="tablist"
                aria-label="Filtrar envíos por estado"
              >
                {(
                  [
                    { id: 'all', label: `Todos (${deliveryCounts.all})` },
                    { id: 'sent', label: `Enviados (${deliveryCounts.sent})` },
                    { id: 'failed', label: `Errores (${deliveryCounts.failed})` },
                    { id: 'skipped', label: `Omitidos (${deliveryCounts.skipped})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={deliveryFilter === tab.id}
                    onClick={() => {
                      setDeliveryFilter(tab.id);
                      setShowAllDeliveries(false);
                    }}
                    className={`px-2 py-1 rounded font-mono transition-colors whitespace-nowrap ${
                      deliveryFilter === tab.id
                        ? 'bg-white dark:bg-[#18181B] text-zinc-900 dark:text-zinc-100 font-semibold shadow-2xs'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-auto">
                <Search
                  className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={deliverySearch}
                  onChange={(e) => setDeliverySearch(e.target.value)}
                  placeholder="Buscar evento o detalle..."
                  aria-label="Buscar en registro de envíos"
                  className="pl-8 pr-7 py-1.5 text-xs bg-zinc-50 dark:bg-[#09090B] border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-amber-500 w-full sm:w-56"
                />
                {deliverySearch && (
                  <button
                    type="button"
                    onClick={() => setDeliverySearch('')}
                    aria-label="Limpiar búsqueda de envíos"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {incidents.length === 0 ? (
          <div className="p-8 text-center space-y-2.5">
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Sin notificaciones enviadas todavía. Envía una prueba para confirmar que Telegram recibe tus avisos.
            </p>
            <button
              type="button"
              onClick={() => void handleSendTest()}
              disabled={busy !== null || (!tg?.linked && !manualChatId.trim())}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md transition-colors"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Enviar notificación de prueba</span>
            </button>
          </div>
        ) : filteredDeliveries.length === 0 ? (
          <div className="p-8 text-center space-y-2.5">
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Ningún envío coincide con los filtros actuales.
            </p>
            <button
              type="button"
              onClick={() => {
                setDeliveryFilter('all');
                setDeliverySearch('');
              }}
              className="px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-500/12 hover:bg-amber-500/20 rounded-md transition-colors"
            >
              Restablecer filtros
            </button>
          </div>
        ) : (
          <>
            {/* Mobile Deliveries (< md) */}
            <div className="md:hidden divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {visibleDeliveries.map((item) => (
                <div key={`m-${item.id}`} className="p-4 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      {item.title}
                    </span>
                    <span className="font-mono shrink-0">
                      {item.telegram_status === 'sent' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Enviado</span>
                        </span>
                      ) : item.telegram_status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-semibold">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Error</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-zinc-500 dark:text-zinc-400">
                          <MinusCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Omitido</span>
                        </span>
                      )}
                    </span>
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-400 break-words leading-relaxed">
                    {item.telegram_error
                      ? `${item.detail} · ${item.telegram_error}`
                      : item.detail}
                  </p>
                  <div className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    {new Date(item.created_at).toLocaleString('es-PE', {
                      timeZone: 'America/Lima',
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop & Tablet Table (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#0D0D10] text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    <th className="py-2.5 px-5">Evento</th>
                    <th className="py-2.5 px-4">Detalle</th>
                    <th className="py-2.5 px-4">Estado</th>
                    <th className="py-2.5 px-5 text-right">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70 text-xs">
                  {visibleDeliveries.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-zinc-50 dark:hover:bg-[#18181B]/70 transition-colors"
                    >
                      <td className="py-2.5 px-5 font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                        {item.title}
                      </td>
                      <td
                        className="py-2.5 px-4 text-zinc-600 dark:text-zinc-400 max-w-md truncate"
                        title={
                          item.telegram_error
                            ? `${item.detail} · ${item.telegram_error}`
                            : item.detail
                        }
                      >
                        {item.telegram_error
                          ? `${item.detail} · ${item.telegram_error}`
                          : item.detail}
                      </td>
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        {item.telegram_status === 'sent' ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Enviado</span>
                          </span>
                        ) : item.telegram_status === 'failed' ? (
                          <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400 font-semibold">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Error</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                            <MinusCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Omitido</span>
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                        {new Date(item.created_at).toLocaleString('es-PE', {
                          timeZone: 'America/Lima',
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-2.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#0D0D10] flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="font-mono tabular-nums">
                Mostrando {visibleDeliveries.length} de {filteredDeliveries.length} envíos
              </span>
              {filteredDeliveries.length > 10 && (
                <button
                  type="button"
                  onClick={() => setShowAllDeliveries((prev) => !prev)}
                  className="font-medium text-amber-700 dark:text-amber-400 hover:underline"
                >
                  {showAllDeliveries
                    ? 'Mostrar menos'
                    : `Ver todos (${filteredDeliveries.length})`}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
