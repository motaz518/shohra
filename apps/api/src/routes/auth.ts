import { Router } from 'express';
import { FLAG_CATALOGUE, ROLE_PERMISSIONS, type Role } from '@shohra/shared';
import {
  ah,
  auditFromReq,
  bearerToken,
  clientIp,
  guardFlag,
  HttpError,
  optionalAuth,
  rateLimit,
  requireAuth,
  resolveAuth,
  type AppContext,
  type AuthedRequest,
} from '../core';
import { hashPassword, randomId, signToken, uuid, verifyPassword } from '../security';
import { deliverMail } from '../mail';
import { toUserDTO, type SessionRecord, type Store, type UserRecord, type VerificationTokenRecord } from '../store';

export function publicUser(store: Store, user: UserRecord) {
  return {
    ...toUserDTO(user),
    permissions: ROLE_PERMISSIONS[user.role],
    flags: Object.fromEntries(store.featureFlags.map((f) => [f.key, f.enabled])),
    payoutBlocked: !!store.isCreatorPayoutBlocked(user.id),
  };
}

export function createSession(store: Store, env: AppContext['env'], user: UserRecord, req: AuthedRequest): { token: string; sid: string; expiresAt: string } {
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const sid = randomId('sess');
  const expiresAt = new Date((now + env.ACCESS_TOKEN_TTL_SEC) * 1000).toISOString();
  const session: SessionRecord = {
    sid,
    userId: user.id,
    ip: clientIp(req),
    device: String(req.body?.device ?? 'Web'),
    userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200),
    createdAt: new Date(nowMs).toISOString(),
    lastSeenAt: new Date(nowMs).toISOString(),
    expiresAt,
  };
  store.sessions.push(session);
  if (store.sessions.length > 500) store.sessions.splice(0, store.sessions.length - 500);
  const token = signToken(
    { sub: user.id, role: user.role, jti: uuid(), sid, iat: now, exp: now + env.ACCESS_TOKEN_TTL_SEC },
    env.JWT_SECRET,
  );
  user.lastIp = session.ip;
  user.lastDevice = session.device;
  return { token, sid, expiresAt };
}

export function createEmailVerification(ctx: AppContext, user: UserRecord) {
  return createVerification(ctx, user, 'email_verify');
}

export function createVerification(ctx: AppContext, user: UserRecord, kind: 'email_verify' | 'password_reset') {
  const { store, env } = ctx;
  for (const t of store.verificationTokens) {
    if (t.userId === user.id && t.kind === kind && !t.usedAt) t.usedAt = new Date().toISOString();
  }
  const now = Date.now();
  const token: VerificationTokenRecord = {
    id: randomId('vt'),
    userId: user.id,
    kind,
    token: `${randomId('tok').replace('tok_', '')}${randomId('t').replace('t_', '')}`,
    code: kind === 'email_verify' ? String(Math.floor(100000 + Math.random() * 900000)) : undefined,
    expiresAt: new Date(now + (kind === 'email_verify' ? 24 * 3600_000 : 30 * 60_000)).toISOString(),
    createdAt: new Date(now).toISOString(),
  };
  store.verificationTokens.push(token);
  if (store.verificationTokens.length > 2000) store.verificationTokens.splice(0, store.verificationTokens.length - 2000);
  const route = store.mailRoutes.find((m) => m.purpose === (kind === 'email_verify' ? 'noreply' : 'security'));
  const from = route?.enabled ? route.address : env.MAIL_FROM;
  const link = `${env.APP_URL}/login?${kind === 'email_verify' ? 'verify' : 'reset'}=${encodeURIComponent(token.token)}`;
  const subject = kind === 'email_verify' ? 'Shohra — verify your email' : 'Shohra — reset your password';
  const body =
    kind === 'email_verify'
      ? `Your Shohra verification code is ${token.code}. Open ${link} to verify your email. The code expires in 24 hours.`
      : `Open ${link} to set a new password. The link expires in 30 minutes. If you did not ask for this, ignore this message.`;
  store.mailOutbox.push({ id: randomId('mail'), to: user.email, from, subject, body, kind, createdAt: new Date().toISOString() });
  if (store.mailOutbox.length > 500) store.mailOutbox.splice(0, store.mailOutbox.length - 500);
  void deliverMail(env.RESEND_API_KEY, { to: user.email, from, subject, body });
  return token;
}

export function authRouter(ctx: AppContext): Router {
  const { store, env } = ctx;
  const r = Router();

  r.post(
    '/auth/login',
    rateLimit(ctx, 'login', 30, 60_000),
    ah((req, res) => {
      const email = String(req.body?.email ?? '').trim();
      const password = String(req.body?.password ?? '');
      const user = store.userByEmail(email);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        store.audit({ action: 'auth.login_failed', targetType: 'user', targetId: user?.id ?? email, ip: clientIp(req), actorRole: 'GUEST' });
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is not correct.');
      }
      if (user.status === 'banned') {
        throw new HttpError(403, 'ACCOUNT_BANNED', 'This account is banned.');
      }
      if (user.status === 'suspended') {
        throw new HttpError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended.');
      }
      const { token, sid, expiresAt } = createSession(store, env, user, req);
      auditFromReq(req, ctx, 'auth.login', 'user', user.id, undefined, { session: sid });
      store.audit({ actorId: user.id, actorRole: user.role, action: 'auth.login', targetType: 'user', targetId: user.id, after: { session: sid }, ip: clientIp(req) });
      res.setHeader('Set-Cookie', `shohra_token=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${env.ACCESS_TOKEN_TTL_SEC}`);
      res.json({ token, expiresAt, user: publicUser(store, user) });
    }),
  );

  r.post(
    '/auth/signup',
    rateLimit(ctx, 'signup', 20, 60_000),
    guardFlag(ctx, 'signups'),
    ah((req, res) => {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const name = String(req.body?.name ?? '').trim();
      const password = String(req.body?.password ?? '');
      const requestedRole = String(req.body?.role ?? 'SUBSCRIBER').toUpperCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'INVALID_EMAIL', 'Enter a valid email.');
      if (name.length < 2 || name.length > 80) throw new HttpError(400, 'INVALID_NAME', 'Enter your name.');
      if (password.length < 8) throw new HttpError(400, 'WEAK_PASSWORD', 'Use at least 8 characters.');
      if (store.userByEmail(email)) throw new HttpError(409, 'EMAIL_TAKEN', 'Email is already registered.');
      // Self-service signup can never grant staff roles.
      const role: Role = requestedRole === 'CREATOR' ? 'CREATOR' : 'SUBSCRIBER';
      const baseHandle = name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '') || 'user';
      let handle = baseHandle;
      let n = 1;
      while (store.userByHandle(handle)) handle = `${baseHandle}${n++}`;
      const user: UserRecord = {
        id: randomId('u'),
        email,
        passwordHash: hashPassword(password),
        hasPassword: true,
        emailVerified: false,
        counters: { profileViews: 0, loginStreak: 0, unreadBadges: 0, onboardingStep: 0, testMetric: 0 },
        name,
        handle,
        role,
        status: 'active',
        kycStatus: role === 'CREATOR' ? 'pending' : 'none',
        riskFlags: [],
        walletCents: 0,
        hue: Math.floor(Math.random() * 360),
        createdAt: new Date().toISOString(),
        ...(role === 'CREATOR' ? { subPriceCents: 999, bio: '' } : {}),
      };
      store.users.push(user);
      if (role === 'CREATOR') {
        store.kycCases.push({ id: randomId('kyc'), userId: user.id, docType: 'pending', docRef: `KYC-${Math.floor(1000 + Math.random() * 9000)}`, status: 'pending', submittedAt: new Date().toISOString() });
      }
      const { token, sid, expiresAt } = createSession(store, env, user, req);
      store.audit({ actorId: user.id, actorRole: user.role, action: 'auth.signup', targetType: 'user', targetId: user.id, after: { role, email, emailVerified: false }, ip: clientIp(req) });
      // Send the verification code/link right away (mandatory before paying or publishing).
      const vtoken = createEmailVerification(ctx, user);
      res.status(201).json({
        token,
        expiresAt,
        user: publicUser(store, user),
        verificationRequired: true,
        ...(process.env.NODE_ENV !== 'production' && vtoken ? { devPreview: { token: vtoken.token, code: vtoken.code } } : {}),
      });
      void sid;
    }),
  );

  r.post(
    '/auth/logout',
    requireAuth(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const sid = req.authToken!.sid;
      const s = store.sessions.find((x) => x.sid === sid);
      if (s) s.revokedAt = new Date().toISOString();
      store.sessionRevocations.push({ id: randomId('rev'), userId: user.id, scope: 'session', sid, jti: req.authToken!.jti, reason: 'logout', revokedBy: user.id, createdAt: new Date().toISOString() });
      auditFromReq(req, ctx, 'auth.logout', 'session', sid);
      res.setHeader('Set-Cookie', 'shohra_token=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
      res.json({ ok: true });
    }),
  );

  r.get(
    '/auth/me',
    optionalAuth(ctx),
    ah((req, res) => {
      // Report the precise reason a token was rejected (revoked/suspended) instead of silently downgrading.
      const token = bearerToken(req);
      if (!req.authUser && token) {
        const result = resolveAuth(ctx, token);
        if (result && !result.ok) throw new HttpError(result.status, result.code, result.message);
      }
      if (!req.authUser) return res.json({ user: null, flags: Object.fromEntries(store.featureFlags.map((f) => [f.key, f.enabled])) });
      res.json({ user: publicUser(store, req.authUser), flags: Object.fromEntries(store.featureFlags.map((f) => [f.key, f.enabled])) });
    }),
  );

  r.get('/flags', (_req, res) => {
    res.json({
      flags: FLAG_CATALOGUE.map((def) => ({ ...def, enabled: store.flag(def.key).enabled })),
    });
  });

  return r;
}
