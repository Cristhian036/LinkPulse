import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  Globe,
  Lock,
  Mail,
  Radar,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export type AuthViewMode = 'login' | 'register';

interface AuthViewProps {
  mode: AuthViewMode;
  onChangeMode: (mode: AuthViewMode) => void;
  onSuccess: () => void;
  onGoToScanner: () => void;
}

function GoogleMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.8-5.4 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12S6.7 21.6 12 21.6c6.9 0 9.2-4.8 9.2-7.3 0-.5-.1-.9-.1-1.3H12z"
      />
    </svg>
  );
}

export function AuthView({ mode, onChangeMode, onSuccess, onGoToScanner }: AuthViewProps) {
  const {
    signingIn,
    authError,
    clearAuthError,
    signInWithGoogle,
    signInWithPassword,
    registerWithPassword,
  } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setLocalError(null);
    clearAuthError();
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
  }, [mode, clearAuthError]);

  const hasMinLen = password.length >= 8;
  const hasLetterAndNumber = /[a-zA-Z]/.test(password) && /\d/.test(password);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;

  const displayedError = localError || authError;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setLocalError('Ingresa una dirección de correo electrónico válida.');
      return;
    }

    if (mode === 'register') {
      const cleanedName = displayName.trim();
      if (cleanedName.length < 2) {
        setLocalError('Ingresa tu nombre completo (al menos 2 caracteres).');
        return;
      }
      if (!hasMinLen || !hasLetterAndNumber) {
        setLocalError('La contraseña debe tener al menos 8 caracteres e incluir letras y números.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Las contraseñas no coinciden. Verifica ambos campos.');
        return;
      }

      const result = await registerWithPassword({
        displayName: cleanedName,
        email: trimmedEmail,
        password,
      });
      if (result.ok) {
        onSuccess();
      }
      return;
    }

    if (!password) {
      setLocalError('Ingresa tu contraseña para continuar.');
      return;
    }

    const result = await signInWithPassword(trimmedEmail, password);
    if (result.ok) {
      onSuccess();
    }
  };

  const handleGoogleAccess = async () => {
    setLocalError(null);
    clearAuthError();
    const ok = await signInWithGoogle();
    if (ok) {
      onSuccess();
    }
  };

  const isRegister = mode === 'register';

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight text-balance">
          {isRegister ? 'Crear cuenta en LinkPulse' : 'Iniciar sesión en LinkPulse'}
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
          {isRegister
            ? 'Regístrate con tu correo y contraseña o usa tu cuenta de Google para monitorear tus sitios web y recibir alertas en Telegram.'
            : 'Accede con tu correo y contraseña o continúa con Google para administrar tus monitores, auditorías y canal de Telegram.'}
        </p>
      </div>

      <section className="surface-panel rounded-lg grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-hidden">
        {/* Left: Login / Register Form */}
        <div className="lg:col-span-7 p-6 sm:p-8 space-y-6">
          {/* Mode Switcher */}
          <div
            className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 dark:bg-[#141418] border border-zinc-200 dark:border-zinc-800 rounded-md max-w-sm"
            role="tablist"
            aria-label="Cambiar entre iniciar sesión y registrarse"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isRegister}
              onClick={() => onChangeMode('login')}
              className={`py-2 px-3 text-xs font-semibold rounded transition-colors ${
                !isRegister
                  ? 'bg-white dark:bg-[#222227] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isRegister}
              onClick={() => onChangeMode('register')}
              className={`py-2 px-3 text-xs font-semibold rounded transition-colors ${
                isRegister
                  ? 'bg-white dark:bg-[#222227] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              Crear cuenta
            </button>
          </div>

          {displayedError && (
            <div
              role="alert"
              className="text-xs sm:text-sm text-red-800 dark:text-red-200 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-md px-3.5 py-2.5 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{displayedError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4 max-w-lg" noValidate>
            {isRegister && (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-display-name"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Nombre completo
                </label>
                <div className="relative">
                  <User
                    className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-display-name"
                    type="text"
                    autoComplete="name"
                    maxLength={80}
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Ej. Ana Martínez"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:bg-white dark:focus:bg-[#09090B] focus:outline-none focus:border-amber-500 transition-colors"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Correo electrónico
              </label>
              <div className="relative">
                <Mail
                  className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="tu@correo.com"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:bg-white dark:focus:bg-[#09090B] focus:outline-none focus:border-amber-500 transition-colors"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Contraseña
              </label>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isRegister ? 'new-password' : 'current-password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isRegister ? 'Mínimo 8 caracteres (letras y números)' : 'Tu contraseña'}
                  className="w-full pl-9 pr-10 py-2 text-sm bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:bg-white dark:focus:bg-[#09090B] focus:outline-none focus:border-amber-500 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>

              {isRegister && (
                <ul className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                  <li
                    className={`inline-flex items-center gap-1.5 ${
                      hasMinLen
                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    {hasMinLen ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>Mínimo 8 caracteres</span>
                  </li>
                  <li
                    className={`inline-flex items-center gap-1.5 ${
                      hasLetterAndNumber
                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    {hasLetterAndNumber ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <Circle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>Letras y números</span>
                  </li>
                </ul>
              )}
            </div>

            {isRegister && (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Confirmar contraseña
                </label>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repite tu contraseña"
                    className="w-full pl-9 pr-10 py-2 text-sm bg-zinc-50 dark:bg-[#09090B] border border-zinc-300 dark:border-zinc-800 rounded-md text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:bg-white dark:focus:bg-[#09090B] focus:outline-none focus:border-amber-500 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={showConfirmPassword ? 'Ocultar confirmación' : 'Mostrar confirmación'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {confirmPassword.length > 0 && !passwordsMatch && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">
                    Las contraseñas todavía no coinciden.
                  </p>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={signingIn}
              className="w-full py-2.5 px-4 text-xs font-semibold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-md transition-colors"
            >
              {signingIn
                ? isRegister
                  ? 'Creando cuenta...'
                  : 'Verificando credenciales...'
                : isRegister
                  ? 'Crear cuenta'
                  : 'Iniciar sesión'}
            </button>
          </form>

          {/* Divider + Google OAuth Option */}
          <div className="max-w-lg space-y-4">
            <div className="relative flex items-center">
              <div className="flex-1 border-t border-zinc-200 dark:border-zinc-800" />
              <span className="px-3 text-[11px] text-zinc-500 dark:text-zinc-400">
                {isRegister ? 'o regístrate con' : 'o continúa con'}
              </span>
              <div className="flex-1 border-t border-zinc-200 dark:border-zinc-800" />
            </div>

            <button
              type="button"
              onClick={() => void handleGoogleAccess()}
              disabled={signingIn}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium text-zinc-800 dark:text-zinc-100 bg-white dark:bg-[#18181B] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 rounded-md transition-colors"
            >
              <GoogleMark />
              <span>Continuar con Google</span>
            </button>

            <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span>
                {isRegister ? '¿Ya tienes una cuenta?' : '¿Aún no tienes cuenta?'}{' '}
                <button
                  type="button"
                  onClick={() => onChangeMode(isRegister ? 'login' : 'register')}
                  className="font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                >
                  {isRegister ? 'Inicia sesión' : 'Regístrate aquí'}
                </button>
              </span>

              <button
                type="button"
                onClick={onGoToScanner}
                className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
              >
                <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Volver al escáner</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right: Scannable Benefits & Account Security */}
        <div className="lg:col-span-5 p-6 sm:p-8 bg-zinc-50/70 dark:bg-[#0D0D10] flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Qué obtienes con tu cuenta de LinkPulse
            </h2>
            <ul className="divide-y divide-zinc-200/80 dark:divide-zinc-800/80 text-xs">
              <li className="py-3.5 first:pt-0 flex items-start gap-2.5">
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
              <li className="py-3.5 flex items-start gap-2.5">
                <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                    Bot de Telegram privado por cuenta
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                    Guarda tu token cifrado, vincula tu Chat ID y recibe alertas instantáneas.
                  </p>
                </div>
              </li>
              <li className="py-3.5 last:pb-0 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                    Historial persistente y exportación CSV
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                    Conserva todas tus auditorías, tendencias de salud y registros de incidentes.
                  </p>
                </div>
              </li>
            </ul>
          </div>

          <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Tus credenciales se almacenan protegidas con hash seguro en PostgreSQL y tus tokens de Telegram se cifran en el servidor.
          </div>
        </div>
      </section>
    </div>
  );
}
