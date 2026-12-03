import { useCallback, useEffect, useRef, useState } from 'react';
import { AuditsListView } from './components/AuditsListView';
import { AuthView, type AuthViewMode } from './components/AuthView';
import { HomeView } from './components/HomeView';
import { MonitorsView } from './components/MonitorsView';
import { ObservabilityView } from './components/ObservabilityView';
import { ProfileView } from './components/ProfileView';
import { ScannerView } from './components/ScannerView';
import { Sidebar, TopBar, type ActiveTab } from './components/Sidebar';
import { TelegramAlertsView } from './components/TelegramAlertsView';
import { useAuth } from './contexts/AuthContext';
import { useTheme } from './hooks/useTheme';
import type { ScanDiagnostic, ScanLinkLimitOption, ScanMode, ScanRecord } from '../back/types/linkpulse';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export default function App() {
  const { theme, isDark, setTheme } = useTheme();
  const { user, authLoading, authorizedFetch } = useAuth();
  const [showHome, setShowHome] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('scanner');
  const [authReturnTab, setAuthReturnTab] = useState<ActiveTab>('profile');
  const [mobileOpen, setMobileOpen] = useState(false);
  const hasAutoEnteredRef = useRef(false);

  const [urlInput, setUrlInput] = useState('');
  const [maxLinks, setMaxLinks] = useState<ScanLinkLimitOption>(100);
  const [scanMode, setScanMode] = useState<ScanMode>('deep');
  const [monitorPrefillUrl, setMonitorPrefillUrl] = useState<string | null>(null);
  const [currentScan, setCurrentScan] = useState<ScanRecord | null>(null);
  const [history, setHistory] = useState<ScanRecord[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPolling, setIsPolling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [preflightDiagnostic, setPreflightDiagnostic] = useState<ScanDiagnostic | null>(null);

  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setIsPolling(false);
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const res = await authorizedFetch('/api/scans');
      if (res.ok) {
        const data = await res.json();
        setHistory(data.scans || []);
      }
    } catch {
      // ignore transient errors
    }
  }, [authorizedFetch]);

  useEffect(() => {
    setMaxLinks(user ? 10000 : 100);
  }, [user]);

  useEffect(() => {
    void refreshHistory();
    return () => stopPolling();
  }, [refreshHistory, stopPolling, user?.uid]);

  useEffect(() => {
    const hasActive = history.some((s) => s.status === 'PENDING' || s.status === 'RUNNING');
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      void refreshHistory();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [history, refreshHistory]);

  useEffect(() => {
    if (!authLoading && user && !hasAutoEnteredRef.current) {
      hasAutoEnteredRef.current = true;
      setShowHome(false);
      setActiveTab('scanner');
    } else if (!authLoading && !user) {
      hasAutoEnteredRef.current = false;
    }
  }, [authLoading, user]);

  useEffect(() => {
    if (user && (activeTab === 'login' || activeTab === 'register')) {
      setActiveTab(authReturnTab);
    }
  }, [user, activeTab, authReturnTab]);

  const handleOpenAuth = useCallback(
    (mode: AuthViewMode, returnTo?: ActiveTab) => {
      setShowHome(false);
      if (returnTo && returnTo !== 'login' && returnTo !== 'register') {
        setAuthReturnTab(returnTo);
      } else if (activeTab !== 'login' && activeTab !== 'register') {
        setAuthReturnTab(activeTab === 'scanner' ? 'profile' : activeTab);
      }
      setActiveTab(mode);
    },
    [activeTab],
  );

  // Global keyboard shortcuts: 1-5 for switching views inside the console
  useEffect(() => {
    if (showHome) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableElement(e.target)) {
        return;
      }

      if (e.key === '1') {
        setActiveTab('scanner');
      } else if (e.key === '2') {
        setActiveTab('audits');
      } else if (e.key === '3') {
        setActiveTab('monitors');
      } else if (e.key === '4') {
        setActiveTab('telegram');
      } else if (e.key === '5') {
        setActiveTab('observability');
      } else if (e.key === '6') {
        setActiveTab('profile');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showHome]);

  const startPolling = useCallback(
    (jobId: string) => {
      stopPolling();
      setIsPolling(true);

      const checkOnce = async () => {
        try {
          const res = await authorizedFetch(`/api/scans/${encodeURIComponent(jobId)}`);
          const data = await res.json();
          if (!res.ok) {
            stopPolling();
            setErrorMsg(data.detail || 'No se pudo consultar el estado del escaneo.');
            return;
          }

          setCurrentScan(data);

          if (data.status === 'COMPLETED' || data.status === 'FAILED') {
            stopPolling();
            if (data.status === 'FAILED') {
              setErrorMsg(data.error_message || 'El escaneo falló durante la ejecución.');
            }
            void refreshHistory();
          }
        } catch {
          stopPolling();
          setErrorMsg('Error de conexión mientras se consultaba el estado del escaneo.');
        }
      };

      void checkOnce();
      pollTimerRef.current = window.setInterval(() => {
        void checkOnce();
      }, 600);
    },
    [authorizedFetch, refreshHistory, stopPolling],
  );

  const handleScanModeChange = useCallback((nextMode: ScanMode) => {
    setScanMode(nextMode);
  }, []);

  const handleSubmitScan = useCallback(
    async (
      rawUrl: string,
      overrideMaxLinks?: ScanLinkLimitOption,
      overrideScanMode?: ScanMode,
    ) => {
      const effectiveMaxLinks = overrideMaxLinks ?? maxLinks;
      const effectiveScanMode = overrideScanMode ?? scanMode;
      setErrorMsg(null);
      setPreflightDiagnostic(null);
      stopPolling();
      setIsSubmitting(true);

      try {
        const res = await authorizedFetch('/api/scans', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: rawUrl,
            max_links: effectiveMaxLinks,
            scan_mode: effectiveScanMode,
          }),
        });
        const data = await res.json();

        if (!res.ok) {
          setCurrentScan(null);
          setErrorMsg(data.detail || 'La URL fue rechazada por las reglas de validación.');
          setPreflightDiagnostic((data.diagnostic as ScanDiagnostic | undefined) ?? null);
          return;
        }

        if (res.status === 200 && data.status === 'COMPLETED') {
          setCurrentScan(data);
          void refreshHistory();
        } else {
          setCurrentScan({
            job_id: data.job_id,
            target_url: data.target_url,
            status: 'PENDING',
            source: 'worker',
            cache_hit: false,
            worker_id: null,
            metrics: {
              total_links: 0,
              valid_links: 0,
              broken_links: 0,
              broken_ratio_pct: 0,
              health_score: 0,
              scan_duration_ms: null,
              max_links_applied: effectiveMaxLinks,
              scan_mode: effectiveScanMode,
              pages_crawled: 0,
            },
            security_headers: {
              'Strict-Transport-Security': null,
              'X-Frame-Options': null,
              'X-Content-Type-Options': null,
            },
            ssl: null,
            links: [],
            error_message: null,
            created_at: new Date().toISOString(),
            completed_at: null,
          });
          startPolling(data.job_id);
        }
      } catch {
        setErrorMsg('Error de red al comunicarse con el servidor LinkPulse.');
      } finally {
        setIsSubmitting(false);
      }
    },
    [authorizedFetch, maxLinks, refreshHistory, scanMode, startPolling, stopPolling],
  );

  const handleSelectScan = useCallback(
    (scan: ScanRecord) => {
      stopPolling();
      setErrorMsg(scan.error_message);
      setPreflightDiagnostic(null);
      setUrlInput(scan.target_url);
      setCurrentScan(scan);
      setShowHome(false);
      setActiveTab('scanner');
      if (scan.status === 'PENDING' || scan.status === 'RUNNING') {
        startPolling(scan.job_id);
      }
    },
    [startPolling, stopPolling],
  );

  const handleStartScanFromHome = useCallback(
    (
      normalizedUrl: string,
      overrideMaxLinks?: ScanLinkLimitOption,
      overrideScanMode?: ScanMode,
    ) => {
      setUrlInput(normalizedUrl);
      if (overrideScanMode) {
        setScanMode(overrideScanMode);
      }
      if (overrideMaxLinks) {
        setMaxLinks(overrideMaxLinks);
      }
      setShowHome(false);
      setActiveTab('scanner');
      void handleSubmitScan(normalizedUrl, overrideMaxLinks, overrideScanMode);
    },
    [handleSubmitScan],
  );

  const handleOpenConsole = useCallback((tab: ActiveTab) => {
    setShowHome(false);
    setActiveTab(tab);
  }, []);

  const handleMonitorUrlFromScanner = useCallback((url: string) => {
    setMonitorPrefillUrl(url);
    setActiveTab('monitors');
  }, []);

  const handleSendScanToTelegram = useCallback(
    async (jobId: string): Promise<{ ok: boolean; message: string }> => {
      if (!user) {
        return {
          ok: false,
          message: 'Inicia sesión y vincula tu cuenta en Alertas Telegram para enviar reportes.',
        };
      }
      try {
        const res = await authorizedFetch(`/api/scans/${encodeURIComponent(jobId)}/telegram`, {
          method: 'POST',
        });
        const data = await res.json();
        if (!res.ok) {
          return {
            ok: false,
            message: data.detail || 'No se pudo entregar el reporte en Telegram.',
          };
        }
        return { ok: true, message: 'Reporte de auditoría enviado correctamente a Telegram.' };
      } catch {
        return { ok: false, message: 'Error de conexión al enviar el reporte a Telegram.' };
      }
    },
    [authorizedFetch, user],
  );

  const handleClearHistory = useCallback(
    async (targetUrl?: string): Promise<boolean> => {
      try {
        const endpoint = targetUrl
          ? `/api/scans?target_url=${encodeURIComponent(targetUrl)}`
          : '/api/scans';
        const res = await authorizedFetch(endpoint, { method: 'DELETE' });
        if (!res.ok) return false;

        if (targetUrl) {
          setHistory((prev) => prev.filter((item) => item.target_url.trim() !== targetUrl.trim()));
          setCurrentScan((prev) => {
            if (prev && prev.target_url.trim() === targetUrl.trim()) {
              stopPolling();
              return null;
            }
            return prev;
          });
        } else {
          stopPolling();
          setHistory([]);
          setCurrentScan(null);
          setErrorMsg(null);
        }
        return true;
      } catch {
        return false;
      }
    },
    [authorizedFetch, stopPolling],
  );

  const handleDownloadCsv = useCallback(
    async (jobId: string) => {
      try {
        const res = await authorizedFetch(`/api/scans/${encodeURIComponent(jobId)}/csv`);
        if (!res.ok) return;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `linkpulse-${jobId}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } catch {
        // ignore download error
      }
    },
    [authorizedFetch],
  );

  if (showHome) {
    return (
      <HomeView
        initialUrl={urlInput}
        maxLinks={maxLinks}
        onMaxLinksChange={setMaxLinks}
        scanMode={scanMode}
        onScanModeChange={handleScanModeChange}
        onStartScan={handleStartScanFromHome}
        onOpenConsole={handleOpenConsole}
        onOpenAuth={(mode) => handleOpenAuth(mode, 'scanner')}
        history={history}
        onSelectScan={handleSelectScan}
        theme={theme}
        onSetTheme={setTheme}
        isSubmitting={isSubmitting}
      />
    );
  }

  return (
    <div className="min-h-screen flex bg-[#F5F5F4] dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onGoHome={() => setShowHome(true)}
        history={history}
        activeJobId={currentScan?.job_id ?? null}
        onSelectScan={handleSelectScan}
        onClearHistory={() => handleClearHistory()}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        theme={theme}
        onSetTheme={setTheme}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onGoHome={() => setShowHome(true)}
          onOpenAuth={(mode) => handleOpenAuth(mode)}
          onOpenMobile={() => setMobileOpen(true)}
        />

        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-7">
          {activeTab === 'scanner' && (
            <ScannerView
              urlInput={urlInput}
              onUrlInputChange={setUrlInput}
              maxLinks={maxLinks}
              onMaxLinksChange={setMaxLinks}
              scanMode={scanMode}
              onScanModeChange={handleScanModeChange}
              onSubmitScan={(url, overrideLimit, overrideMode) =>
                void handleSubmitScan(url, overrideLimit, overrideMode)
              }
              currentScan={currentScan}
              history={history}
              onSelectScan={handleSelectScan}
              onMonitorUrl={handleMonitorUrlFromScanner}
              onSendScanToTelegram={handleSendScanToTelegram}
              onDownloadCsv={handleDownloadCsv}
              isSubmitting={isSubmitting}
              isPolling={isPolling}
              errorMsg={errorMsg}
              preflightDiagnostic={preflightDiagnostic}
              isDark={isDark}
            />
          )}

          {activeTab === 'audits' && (
            <AuditsListView
              history={history}
              activeJobId={currentScan?.job_id ?? null}
              onRefresh={() => void refreshHistory()}
              onClearHistory={handleClearHistory}
              onGoToScanner={() => setActiveTab('scanner')}
              onGoToMonitors={() => setActiveTab('monitors')}
              onMonitorUrl={handleMonitorUrlFromScanner}
              onSendScanToTelegram={handleSendScanToTelegram}
              onDownloadCsv={handleDownloadCsv}
              onSubmitScan={(url, overrideLimit, overrideMode) =>
                void handleSubmitScan(url, overrideLimit, overrideMode)
              }
              maxLinks={maxLinks}
              onMaxLinksChange={setMaxLinks}
              scanMode={scanMode}
              onScanModeChange={handleScanModeChange}
              isSubmitting={isSubmitting}
              isPolling={isPolling}
              isDark={isDark}
            />
          )}

          {activeTab === 'monitors' && (
            <MonitorsView
              prefillUrl={monitorPrefillUrl}
              onClearPrefill={() => setMonitorPrefillUrl(null)}
              onOpenTelegramTab={() => setActiveTab('telegram')}
              onOpenAuth={(mode) => handleOpenAuth(mode, 'monitors')}
              onAuditCompleted={() => void refreshHistory()}
            />
          )}

          {activeTab === 'telegram' && (
            <TelegramAlertsView
              onGoToScanner={() => setActiveTab('scanner')}
              onOpenAuth={(mode) => handleOpenAuth(mode, 'telegram')}
            />
          )}

          {activeTab === 'observability' && (
            <ObservabilityView
              onGoToScanner={() => setActiveTab('scanner')}
              isDark={isDark}
              refreshSignal={0}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              theme={theme}
              onSetTheme={setTheme}
              onNavigateTab={setActiveTab}
              onOpenAuth={(mode) => handleOpenAuth(mode, 'profile')}
            />
          )}

          {(activeTab === 'login' || activeTab === 'register') && (
            <AuthView
              mode={activeTab}
              onChangeMode={(nextMode) => setActiveTab(nextMode)}
              onSuccess={() => setActiveTab(authReturnTab)}
              onGoToScanner={() => setActiveTab('scanner')}
            />
          )}
        </main>
      </div>
    </div>
  );
}
