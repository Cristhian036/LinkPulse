import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import type { UserAccountSummary } from '../../back/types/linkpulse';

export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  provider: 'google' | 'password';
}

interface AuthActionResult {
  ok: boolean;
  error?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  account: UserAccountSummary | null;
  authLoading: boolean;
  signingIn: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<boolean>;
  signInWithPassword: (email: string, password: string) => Promise<AuthActionResult>;
  registerWithPassword: (params: {
    displayName: string;
    email: string;
    password: string;
  }) => Promise<AuthActionResult>;
  signOutUser: () => Promise<void>;
  refreshAccount: () => Promise<UserAccountSummary | null>;
  setAccount: (next: UserAccountSummary | null) => void;
  authorizedFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const LOCAL_AUTH_TOKEN_STORAGE_KEY = 'linkpulse-auth-token';

function readStoredLocalToken(): string | null {
  try {
    const val = window.localStorage.getItem(LOCAL_AUTH_TOKEN_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredLocalToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(LOCAL_AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(LOCAL_AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors (e.g. private browsing restrictions)
  }
}

function mapFirebaseUser(fbUser: FirebaseUser): AuthUser {
  return {
    uid: fbUser.uid,
    email: fbUser.email,
    displayName: fbUser.displayName,
    photoURL: fbUser.photoURL,
    provider: 'google',
  };
}

function mapLocalAccountToUser(acc: UserAccountSummary): AuthUser {
  return {
    uid: acc.uid,
    email: acc.email,
    displayName: acc.display_name,
    photoURL: acc.photo_url,
    provider: 'password',
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [account, setAccount] = useState<UserAccountSummary | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Persist local password-auth Bearer token in localStorage so sessions survive page reloads
  const localTokenRef = useRef<string | null>(readStoredLocalToken());
  const firebaseUserRef = useRef<FirebaseUser | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const authorizedFetch = useCallback(
    async (input: string, init: RequestInit = {}): Promise<Response> => {
      const headers = new Headers(init.headers);
      if (localTokenRef.current) {
        headers.set('Authorization', `Bearer ${localTokenRef.current}`);
      } else {
        const fbUser = firebaseUserRef.current ?? auth.currentUser;
        if (fbUser) {
          try {
            const idToken = await fbUser.getIdToken();
            headers.set('Authorization', `Bearer ${idToken}`);
          } catch {
            // Proceed without header if token refresh failed
          }
        }
      }
      return fetch(input, { ...init, headers });
    },
    [],
  );

  const refreshAccount = useCallback(async (): Promise<UserAccountSummary | null> => {
    const hasSession = Boolean(localTokenRef.current || firebaseUserRef.current || auth.currentUser);
    if (!hasSession) {
      setAccount(null);
      return null;
    }
    try {
      const res = await authorizedFetch('/api/account/me');
      if (!res.ok) {
        if (res.status === 401 && localTokenRef.current) {
          localTokenRef.current = null;
          writeStoredLocalToken(null);
          setUser(null);
          setAccount(null);
        }
        return null;
      }
      const data = (await res.json()) as UserAccountSummary;
      setAccount(data);
      if (localTokenRef.current) {
        setUser(mapLocalAccountToUser(data));
      }
      return data;
    } catch {
      return null;
    }
  }, [authorizedFetch]);

  useEffect(() => {
    let active = true;
    const storedToken = localTokenRef.current;

    if (storedToken) {
      void refreshAccount().finally(() => {
        if (active) setAuthLoading(false);
      });
    }

    const unsubscribe = onAuthStateChanged(auth, async (nextFbUser) => {
      firebaseUserRef.current = nextFbUser;
      // If a local password session is active, do not override it when Firebase reports null
      if (localTokenRef.current) {
        if (active) setAuthLoading(false);
        return;
      }

      setAuthError(null);
      if (nextFbUser) {
        setUser(mapFirebaseUser(nextFbUser));
        await refreshAccount();
      } else {
        setUser(null);
        setAccount(null);
      }
      if (active) setAuthLoading(false);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [refreshAccount]);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const credential = await signInWithPopup(auth, googleAuthProvider);
      localTokenRef.current = null;
      writeStoredLocalToken(null);
      firebaseUserRef.current = credential.user;
      setUser(mapFirebaseUser(credential.user));
      await refreshAccount();
      return true;
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Se cerró la ventana de inicio de sesión antes de completar el acceso.');
      } else {
        setAuthError('No se pudo iniciar sesión con Google. Inténtalo nuevamente.');
      }
      return false;
    } finally {
      setSigningIn(false);
    }
  }, [refreshAccount]);

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<AuthActionResult> => {
      setSigningIn(true);
      setAuthError(null);
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim(), password }),
        });
        const data = await res.json();
        if (!res.ok) {
          const message = data.detail || 'Correo electrónico o contraseña incorrectos.';
          setAuthError(message);
          return { ok: false, error: message };
        }

        if (auth.currentUser) {
          try {
            await signOut(auth);
          } catch {
            // ignore Firebase signOut failure when switching to local session
          }
        }
        firebaseUserRef.current = null;
        localTokenRef.current = data.token as string;
        writeStoredLocalToken(data.token as string);
        const acc = data.account as UserAccountSummary;
        setAccount(acc);
        setUser(mapLocalAccountToUser(acc));
        return { ok: true };
      } catch {
        const message = 'Error de conexión al iniciar sesión. Inténtalo nuevamente.';
        setAuthError(message);
        return { ok: false, error: message };
      } finally {
        setSigningIn(false);
      }
    },
    [],
  );

  const registerWithPassword = useCallback(
    async (params: {
      displayName: string;
      email: string;
      password: string;
    }): Promise<AuthActionResult> => {
      setSigningIn(true);
      setAuthError(null);
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            display_name: params.displayName.trim(),
            email: params.email.trim(),
            password: params.password,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          const message = data.detail || 'No se pudo completar el registro.';
          setAuthError(message);
          return { ok: false, error: message };
        }

        if (auth.currentUser) {
          try {
            await signOut(auth);
          } catch {
            // ignore
          }
        }
        firebaseUserRef.current = null;
        localTokenRef.current = data.token as string;
        writeStoredLocalToken(data.token as string);
        const acc = data.account as UserAccountSummary;
        setAccount(acc);
        setUser(mapLocalAccountToUser(acc));
        return { ok: true };
      } catch {
        const message = 'Error de conexión al crear la cuenta. Inténtalo nuevamente.';
        setAuthError(message);
        return { ok: false, error: message };
      } finally {
        setSigningIn(false);
      }
    },
    [],
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    const activeLocalToken = localTokenRef.current;
    localTokenRef.current = null;
    writeStoredLocalToken(null);
    if (activeLocalToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${activeLocalToken}` },
        });
      } catch {
        // Best-effort revocation
      }
    }
    if (auth.currentUser) {
      try {
        await signOut(auth);
      } catch {
        // ignore
      }
    }
    firebaseUserRef.current = null;
    setUser(null);
    setAccount(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        account,
        authLoading,
        signingIn,
        authError,
        clearAuthError,
        signInWithGoogle,
        signInWithPassword,
        registerWithPassword,
        signOutUser,
        refreshAccount,
        setAccount,
        authorizedFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe utilizarse dentro de AuthProvider.');
  }
  return ctx;
}
