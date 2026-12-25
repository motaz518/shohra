import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { can, type FlagKey, type Permission, type Role } from '@shohra/shared';
import type { ApiEnv } from './env';
import type { EventBus } from './realtime';
import { verifyToken, type TokenPayload } from './security';
import type { SessionRecord, Store, UserRecord } from './store';

export interface AppContext {
  store: Store;
  env: ApiEnv;
  bus: EventBus;
}

export interface AuthedRequest extends Request {
  authUser?: UserRecord;
  authToken?: TokenPayload;
  authSession?: SessionRecord;
  rawBody?: string;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const ROLE_RANK: Record<Role, number> = {
  SUPER_ADMIN: 100,
  ADMIN: 80,
  MODERATOR: 60,
  FINANCE_OPS: 50,
  CREATOR: 30,
  SUBSCRIBER: 20,
  GUEST: 0,
};

export function roleRank(role: string | undefined): number {
  return ROLE_RANK[role as Role] ?? 0;
}

export function clientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim() || req.ip || '127.0.0.1';
  return raw.replace(/^::ffff:/, '');
}

export function bearerToken(req: Request): string | undefined {
  const h = req.headers.authorization;
  if (h && h.toLowerCase().startsWith('bearer ')) return h.slice(7).trim();
  const cookie = req.headers.cookie;
  if (cookie) {
    for (const part of cookie.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === 'shohra_token') return decodeURIComponent(rest.join('='));
    }
  }
  return undefined;
}

type AuthResult =
  | { ok: true; user: UserRecord; token: TokenPayload; session: SessionRecord }
  | { ok: false; status: number; code: string; message: string };

/** Validate JWT + server-side session + revocation list + account status. */
export function resolveAuth(ctx: AppContext, token: string | undefined): AuthResult | null {
  if (!token) return null;
  const payload = verifyToken(token, ctx.env.JWT_SECRET);
  if (!payload || !payload.sub || !payload.sid) {
    return { ok: false, status: 401, code: 'TOKEN_INVALID', message: 'Token is invalid or expired.' };
  }
  const store = ctx.store;
  const session = store.sessions.find((s) => s.sid === payload.sid && s.userId === payload.sub);
  if (!session) return { ok: false, status: 401, code: 'SESSION_UNKNOWN', message: 'Session is not recognized.' };
  if (session.revokedAt) return { ok: false, status: 401, code: 'SESSION_REVOKED', message: 'Session was revoked.' };
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    return { ok: false, status: 401, code: 'SESSION_EXPIRED', message: 'Session has expired.' };
  }
  // Compare revocations with the session creation time (milliseconds), not with the
  // token "iat" (seconds), so a session created right after "revoke all" stays valid.
  const sessionCreatedMs = new Date(session.createdAt).getTime();
  for (const rev of store.sessionRevocations) {
    if (rev.userId !== payload.sub) continue;
    if (rev.scope === 'token' && rev.jti === payload.jti) {
      return { ok: false, status: 401, code: 'TOKEN_REVOKED', message: 'Token was revoked.' };
    }
    if (rev.scope === 'session' && (rev.sid === payload.sid || rev.jti === payload.jti)) {
      return { ok: false, status: 401, code: 'SESSION_REVOKED', message: 'Session was revoked.' };
    }
    if (rev.scope === 'all' && rev.revokedBefore && new Date(rev.revokedBefore).getTime() > sessionCreatedMs) {
      return { ok: false, status: 401, code: 'SESSION_REVOKED', message: 'All sessions were revoked.' };
    }
  }
  const user = store.userById(payload.sub);
  if (!user) return { ok: false, status: 401, code: 'USER_UNKNOWN', message: 'User no longer exists.' };
  if (user.status === 'banned') {
    return { ok: false, status: 403, code: 'ACCOUNT_BANNED', message: 'This account is banned.' };
  }
  if (user.status === 'suspended') {
    return { ok: false, status: 403, code: 'ACCOUNT_SUSPENDED', message: 'This account is suspended.' };
  }
  // Role is always read from the database record, never trusted from the token.
  if (user.role !== payload.role) {
    return { ok: false, status: 401, code: 'TOKEN_STALE', message: 'Role changed. Sign in again.' };
  }
  return { ok: true, user, token: payload, session };
}

export function requireAuth(ctx: AppContext): RequestHandler {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    const result = resolveAuth(ctx, bearerToken(req));
    if (!result) return next(new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
    if (!result.ok) return next(new HttpError(result.status, result.code, result.message));
    req.authUser = result.user;
    req.authToken = result.token;
    req.authSession = result.session;
    result.session.lastSeenAt = new Date().toISOString();
    next();
  };
}

/** Attach the user when a valid token is present; otherwise continue as guest. */
export function optionalAuth(ctx: AppContext): RequestHandler {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    const result = resolveAuth(ctx, bearerToken(req));
    if (result && result.ok) {
      req.authUser = result.user;
      req.authToken = result.token;
      req.authSession = result.session;
    }
    next();
  };
}

export function requirePerm(permission: Permission): RequestHandler {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    if (!req.authUser) return next(new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
    if (!can(req.authUser.role, permission)) {
      return next(new HttpError(403, 'FORBIDDEN', `Missing permission: ${permission}`));
    }
    next();
  };
}

/** Mandatory email verification gate for money and publishing actions. */
export function requireVerified(ctx: AppContext): RequestHandler {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    if (!req.authUser) return next(new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
    if (!req.authUser.emailVerified) {
      return next(new HttpError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email address to continue.', { verificationRequired: true }));
    }
    next();
  };
}

/** Kill-switch middleware: blocks the route with 423 when the feature flag is off. */
export function guardFlag(ctx: AppContext, key: FlagKey): RequestHandler {
  return (_req: Request, _res: Response, next: NextFunction) => {
    if (!ctx.store.isFlagEnabled(key)) {
      return next(new HttpError(423, 'FEATURE_DISABLED', `Feature "${key}" is disabled by an administrator.`, { flag: key }));
    }
    next();
  };
}

/** Simple fixed-window in-memory rate limiter (per route + IP). */
export function rateLimit(ctx: AppContext, name: string, limit: number, windowMs = 60_000): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${name}:${clientIp(req)}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > limit) {
      ctx.store.metrics.rateLimitHits += 1;
      res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000));
      return next(new HttpError(429, 'RATE_LIMITED', 'Too many requests. Try again later.'));
    }
    next();
  };
}

/** Request timing + latency metrics. */
export function metricsMiddleware(ctx: AppContext): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      ctx.store.metrics.requests += 1;
      const arr = ctx.store.metrics.latencies;
      arr.push(Math.round(ms * 10) / 10);
      if (arr.length > 500) arr.shift();
    });
    next();
  };
}

export function auditFromReq(
  req: AuthedRequest,
  ctx: AppContext,
  action: string,
  targetType: string,
  targetId: string,
  before?: unknown,
  after?: unknown,
): void {
  ctx.store.audit({
    actorId: req.authUser?.id,
    actorRole: req.authUser?.role,
    action,
    targetType,
    targetId,
    before,
    after,
    ip: clientIp(req),
    userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200),
  });
}

/** Wrap async route handlers so rejections reach the error middleware. */
export function ah(fn: (req: AuthedRequest, res: Response, next: NextFunction) => unknown | Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as AuthedRequest, res, next)).catch(next);
  };
}
