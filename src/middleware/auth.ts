import type { NextFunction, Request, Response } from 'express';
import { getOrCreateUser, getUserById, type DbUser } from '../db/repository.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { isLocalSessionToken, verifySessionToken } from '../lib/password-auth.ts';

export interface AuthenticatedPrincipal {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
  provider: 'google' | 'password';
}

export interface AuthRequest extends Request {
  user?: AuthenticatedPrincipal;
  dbUser?: DbUser;
}

async function resolveBearerUser(authHeader: string | undefined): Promise<{
  decoded: AuthenticatedPrincipal;
  dbUser: DbUser;
} | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  if (isLocalSessionToken(token)) {
    const payload = verifySessionToken(token);
    if (!payload) return null;
    const dbUser = await getUserById(payload.userId);
    if (!dbUser || dbUser.uid !== payload.uid) return null;
    return {
      decoded: {
        uid: dbUser.uid,
        email: dbUser.email,
        name: dbUser.displayName ?? undefined,
        picture: dbUser.photoUrl ?? undefined,
        provider: 'password',
      },
      dbUser,
    };
  }

  const decoded = await adminAuth.verifyIdToken(token);
  const email = decoded.email || `${decoded.uid}@linkpulse.local`;
  const displayName = typeof decoded.name === 'string' ? decoded.name : null;
  const photoUrl = typeof decoded.picture === 'string' ? decoded.picture : null;

  const dbUser = await getOrCreateUser(decoded.uid, email, displayName, photoUrl);
  return {
    decoded: {
      uid: decoded.uid,
      email,
      name: displayName ?? undefined,
      picture: photoUrl ?? undefined,
      provider: 'google',
    },
    dbUser,
  };
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ detail: 'Debes iniciar sesión para acceder a este recurso.' });
    return;
  }

  try {
    const resolved = await resolveBearerUser(authHeader);
    if (!resolved) {
      res.status(401).json({ detail: 'Token de sesión inválido o ausente.' });
      return;
    }
    req.user = resolved.decoded;
    req.dbUser = resolved.dbUser;
    next();
  } catch (error) {
    console.error('Authentication verification failed:', error);
    res.status(401).json({ detail: 'Sesión inválida o expirada. Inicia sesión nuevamente.' });
  }
}

export async function optionalAuth(
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next();
    return;
  }

  try {
    const resolved = await resolveBearerUser(authHeader);
    if (resolved) {
      req.user = resolved.decoded;
      req.dbUser = resolved.dbUser;
    }
  } catch {
    // Allow guest access on optional routes if token is stale
  }
  next();
}
