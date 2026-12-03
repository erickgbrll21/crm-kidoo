import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { can, type Permission, type Profile } from '@kidoo/shared';
import { authStore, adminDb, db, dbAsUser } from '../config/supabase.js';
import { env } from '../config/env.js';
import { forbidden, HttpError } from '../utils/http.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: Profile;
    }
  }
}

const cache = new Map<string, { profile: Profile; until: number }>();
const TTL = 30_000;

const issuer = `${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1`;
type Jwk = JsonWebKey & { kid?: string; alg?: string };
let jwksCache: { keys: Jwk[]; until: number } | null = null;

const b64url = (value: string) => {
  const pad = '='.repeat((4 - (value.length % 4)) % 4);
  return Buffer.from(`${value}${pad}`.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
};

async function loadJwks(): Promise<Jwk[]> {
  if (jwksCache && jwksCache.until > Date.now()) return jwksCache.keys;
  const res = await fetch(`${issuer}/.well-known/jwks.json`);
  if (!res.ok) throw new Error(`jwks_http_${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = body.keys ?? [];
  jwksCache = { keys, until: Date.now() + 10 * 60_000 };
  return keys;
}

/** Valida access tokens ES256/RS256 via JWKS; HS256 legado cai no Auth server. */
async function userIdFromAccessToken(token: string): Promise<string | null> {
  const parts = token.split('.');
  // Tokens de teste / legado sem formato JWT: valida direto no Auth (ou mock).
  if (parts.length !== 3) {
    const { data, error } = await adminDb.auth.getUser(token);
    if (error || !data.user) return null;
    return data.user.id;
  }
  const [headerB64, payloadB64, signatureB64] = parts;

  let header: { alg?: string; kid?: string };
  let payload: { sub?: string; iss?: string; aud?: string | string[]; exp?: number };
  try {
    header = JSON.parse(b64url(headerB64).toString('utf8')) as typeof header;
    payload = JSON.parse(b64url(payloadB64).toString('utf8')) as typeof payload;
  } catch {
    return null;
  }

  if (payload.exp && payload.exp * 1000 <= Date.now()) return null;
  if (payload.iss && payload.iss !== issuer) return null;
  const audience = payload.aud;
  if (audience && !(Array.isArray(audience) ? audience.includes('authenticated') : audience === 'authenticated')) {
    return null;
  }

  if (header.alg === 'ES256' || header.alg === 'RS256') {
    try {
      const keys = await loadJwks();
      const jwk = keys.find((key) => key.kid === header.kid) ?? keys[0];
      if (!jwk) return null;
      const key = createPublicKey({ key: jwk, format: 'jwk' });
      const ok = cryptoVerify(
        header.alg === 'ES256' ? 'SHA256' : 'SHA256',
        Buffer.from(`${headerB64}.${payloadB64}`),
        { key, dsaEncoding: 'ieee-p1363' },
        b64url(signatureB64),
      );
      return ok && typeof payload.sub === 'string' ? payload.sub : null;
    } catch {
      // JWKS/crypto falhou — tenta Auth server abaixo.
    }
  }

  const { data, error } = await adminDb.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user.id;
}

export const authenticate: RequestHandler = async (req, _res, next) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new HttpError(401, 'unauthenticated', 'Faça login para continuar');

  const hit = cache.get(token);
  if (hit && hit.until > Date.now()) {
    req.user = hit.profile;
    authStore.enterWith({ token, client: dbAsUser(token) });
    return next();
  }

  const userId = await userIdFromAccessToken(token);
  if (!userId) throw new HttpError(401, 'session_expired', 'Sua sessão expirou. Entre novamente.');

  const userClient = dbAsUser(token);
  authStore.enterWith({ token, client: userClient });

  let { data: profile, error: profileError } = await userClient
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle<Profile>();
  if (profileError || !profile) {
    const admin = await adminDb.from('profiles').select('*').eq('id', userId).maybeSingle<Profile>();
    profile = admin.data;
    profileError = admin.error;
  }
  if (profileError || !profile) throw forbidden('Perfil não encontrado');
  if (!profile.is_active) throw forbidden('Usuário desativado. Fale com um administrador.');

  if (cache.size > 1000) cache.clear();
  cache.set(token, { profile, until: Date.now() + TTL });
  req.user = profile;
  next();
};

/** Invalida o cache após mudança de papel/status de um usuário. */
export const forgetUser = (userId: string) => {
  for (const [k, v] of cache) if (v.profile.id === userId) cache.delete(k);
};

export const requirePermission =
  (permission: Permission): RequestHandler =>
  (req, _res, next) => {
    if (!can(req.user?.role, permission)) throw forbidden();
    next();
  };

export const currentUser = (req: Request): Profile => {
  if (!req.user) throw new HttpError(401, 'unauthenticated', 'Faça login para continuar');
  return req.user;
};
