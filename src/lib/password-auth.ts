import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

const SESSION_PREFIX = 'lp1';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const FALLBACK_SESSION_KEY = crypto.randomBytes(32);

// In-memory revocation list for logged-out local session tokens (jti -> expMs)
const revokedJtis = new Map<string, number>();

// Simple sliding-window rate limiter for auth endpoints
const authRateWindows = new Map<string, { count: number; resetAt: number }>();

function getSigningKey(): Buffer {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return FALLBACK_SESSION_KEY;
}

function purgeExpiredRevocations(): void {
  const now = Date.now();
  for (const [jti, exp] of revokedJtis.entries()) {
    if (exp <= now) {
      revokedJtis.delete(jti);
    }
  }
}

export function normalizeAndValidateEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned.length < 5 || cleaned.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) return null;
  return cleaned;
}

export function validateDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (cleaned.length < 2 || cleaned.length > 80) return null;
  return cleaned;
}

export function validatePasswordStrength(raw: unknown): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Ingresa una contraseña válida.' };
  }
  if (raw.length < 8) {
    return { ok: false, error: 'La contraseña debe tener al menos 8 caracteres.' };
  }
  if (raw.length > 128) {
    return { ok: false, error: 'La contraseña no puede superar los 128 caracteres.' };
  }
  if (!/[a-zA-Z]/.test(raw) || !/\d/.test(raw)) {
    return {
      ok: false,
      error: 'La contraseña debe incluir al menos una letra y un número.',
    };
  }
  return { ok: true, password: raw };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;

  try {
    const expected = Buffer.from(hashHex, 'hex');
    const derived = (await scryptAsync(password, salt, expected.length)) as Buffer;
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

interface LocalSessionPayload {
  sub: number;
  uid: string;
  jti: string;
  iat: number;
  exp: number;
}

export function isLocalSessionToken(token: string): boolean {
  return token.startsWith(`${SESSION_PREFIX}.`);
}

export function signSessionToken(userId: number, uid: string): string {
  const now = Date.now();
  const payload: LocalSessionPayload = {
    sub: userId,
    uid,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const signingInput = `${SESSION_PREFIX}.${encodedPayload}`;
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${sig}`;
}

export function verifySessionToken(
  token: string,
): { userId: number; uid: string; jti: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== SESSION_PREFIX) return null;

  const [prefix, encodedPayload, encodedSig] = parts;
  const signingInput = `${prefix}.${encodedPayload}`;
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(signingInput)
    .digest('base64url');

  const sigBuf = Buffer.from(encodedSig, 'utf-8');
  const expBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf-8'),
    ) as Partial<LocalSessionPayload>;
    if (
      typeof parsed.sub !== 'number' ||
      !Number.isSafeInteger(parsed.sub) ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.jti !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }

    if (parsed.exp <= Date.now()) {
      return null;
    }

    purgeExpiredRevocations();
    if (revokedJtis.has(parsed.jti)) {
      return null;
    }

    return {
      userId: parsed.sub,
      uid: parsed.uid,
      jti: parsed.jti,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  const verified = verifySessionToken(token);
  if (!verified) return;
  purgeExpiredRevocations();
  revokedJtis.set(verified.jti, verified.exp);
}

export function checkAuthRateLimit(key: string, maxAttempts = 20, windowMs = 15 * 60 * 1000): boolean {
  const now = Date.now();
  const entry = authRateWindows.get(key);
  if (!entry || entry.resetAt <= now) {
    authRateWindows.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) {
    return false;
  }
  entry.count += 1;
  return true;
}
