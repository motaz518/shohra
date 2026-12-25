import { Router, type Response } from 'express';
import {
  ah,
  auditFromReq,
  clientIp,
  HttpError,
  optionalAuth,
  rateLimit,
  requireAuth,
  type AppContext,
  type AuthedRequest,
} from '../core';
import { hashPassword, randomId, signToken, verifyPassword, verifyToken, type TokenPayload } from '../security';
import type { Role } from '@shohra/shared';
import { deliverMail } from '../mail';
import type { Store, UserRecord, VerificationTokenRecord } from '../store';
import { createSession, publicUser } from './auth';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const VERIFY_TTL_MS = 24 * 3600_000;
const RESET_TTL_MS = 30 * 60_000;

function sixDigitCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function newToken(store: Store, userId: string, kind: VerificationTokenRecord['kind'], ttlMs: number): VerificationTokenRecord {
  // Invalidate earlier unused tokens of the same kind for this user.
  for (const t of store.verificationTokens) {
    if (t.userId === userId && t.kind === kind && !t.usedAt) t.usedAt = new Date().toISOString();
  }
  const now = Date.now();
  const token: VerificationTokenRecord = {
    id: randomId('vt'),
    userId,
    kind,
    token: randomId('tok').replace('tok_', '') + randomId('t').replace('t_', ''),
    code: kind === 'email_verify' ? sixDigitCode() : undefined,
    expiresAt: new Date(now + ttlMs).toISOString(),
    createdAt: new Date(now).toISOString(),
  };
  store.verificationTokens.push(token);
  if (store.verificationTokens.length > 2000) store.verificationTokens.splice(0, store.verificationTokens.length - 2000);
  return token;
}

function sendMail(ctx: AppContext, kind: 'email_verify' | 'password_reset', to: string, token: VerificationTokenRecord): void {
  const { store, env } = ctx;
  const route = store.mailRoutes.find((m) => m.purpose === (kind === 'email_verify' ? 'noreply' : 'security'));
  const from = route?.enabled ? route.address : env.MAIL_FROM;
  const link = `${env.APP_URL}/login?${kind === 'email_verify' ? 'verify' : 'reset'}=${encodeURIComponent(token.token)}`;
  const subject = kind === 'email_verify' ? 'Shohra — verify your email' : 'Shohra — reset your password';
  const body =
    kind === 'email_verify'
      ? `Your Shohra verification code is ${token.code}. Open ${link} to verify your email. The code expires in 24 hours.`
      : `Open ${link} to set a new password. The link expires in 30 minutes. If you did not ask for this, ignore this message.`;
  store.mailOutbox.push({ id: randomId('mail'), to, from, subject, body, kind, createdAt: new Date().toISOString() });
  if (store.mailOutbox.length > 500) store.mailOutbox.splice(0, store.mailOutbox.length - 500);
  void deliverMail(env.RESEND_API_KEY, { to, from, subject, body });
}

function devSecret(token: VerificationTokenRecord): { token: string; code?: string } | undefined {
  return process.env.NODE_ENV === 'production' ? undefined : { token: token.token, ...(token.code ? { code: token.code } : {}) };
}

function isDev(): boolean {
  return process.env.NODE_ENV !== 'production';
}

// ---------------------------------------------------------------------------
// OAuth identity helpers
// ---------------------------------------------------------------------------
interface OAuthIdentity {
  provider: 'google' | 'x';
  providerAccountId: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

interface OAuthStatePayload extends TokenPayload {
  typ: 'oauth_state';
  provider: 'google' | 'x';
  mode: 'login' | 'link';
  linkUserId?: string;
  popup?: boolean;
}

interface SandboxCodePayload extends TokenPayload {
  typ: 'oauth_sandbox';
  provider: 'google' | 'x';
  email: string;
  emailVerified?: boolean;
  name: string;
}

const OAUTH_PROVIDERS = ['google', 'x'] as const;

function providerConfigured(env: AppContext['env'], provider: 'google' | 'x'): boolean {
  return provider === 'google'
    ? !!env.OAUTH_GOOGLE_CLIENT_ID && !!env.OAUTH_GOOGLE_CLIENT_SECRET
    : !!env.OAUTH_X_CLIENT_ID && !!env.OAUTH_X_CLIENT_SECRET;
}

function redirectUri(env: AppContext['env'], provider: string): string {
  return `${env.APP_URL.replace(/\/$/, '')}/api/auth/oauth/${provider}/callback`;
}

function signState(env: AppContext['env'], data: Omit<OAuthStatePayload, 'typ' | 'sub' | 'role' | 'jti' | 'sid' | 'iat' | 'exp'>): string {
  const now = Math.floor(Date.now() / 1000);
  return signToken(
    { typ: 'oauth_state', sub: 'oauth_state', role: 'OAUTH_STATE', jti: randomId('st'), sid: 'state', iat: now, exp: now + 600, ...data } as unknown as TokenPayload,
    env.JWT_SECRET,
  );
}

async function exchangeRealCode(env: AppContext['env'], provider: 'google' | 'x', code: string): Promise<OAuthIdentity> {
  if (provider === 'google') {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.OAUTH_GOOGLE_CLIENT_ID,
        client_secret: env.OAUTH_GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri(env, 'google'),
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) throw new HttpError(400, 'OAUTH_EXCHANGE_FAILED', 'Google rejected the sign-in code.');
    const tokenJson = (await tokenRes.json()) as { access_token: string };
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (!infoRes.ok) throw new HttpError(400, 'OAUTH_PROFILE_FAILED', 'Could not read the Google profile.');
    const info = (await infoRes.json()) as { id: string; email?: string; verified_email?: boolean; name?: string };
    if (!info.email) throw new HttpError(400, 'OAUTH_NO_EMAIL', 'The Google account has no email address.');
    return { provider, providerAccountId: String(info.id), email: info.email.toLowerCase(), emailVerified: info.verified_email !== false, name: info.name || info.email.split('@')[0] };
  }
  const tokenRes = await fetch('https://api.twitter.com/2/oauth2/token', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: `Basic ${Buffer.from(`${env.OAUTH_X_CLIENT_ID}:${env.OAUTH_X_CLIENT_SECRET}`).toString('base64')}`,
    },
    body: new URLSearchParams({ code, grant_type: 'authorization_code', redirect_uri: redirectUri(env, 'x'), client_id: env.OAUTH_X_CLIENT_ID }),
  });
  if (!tokenRes.ok) throw new HttpError(400, 'OAUTH_EXCHANGE_FAILED', 'X rejected the sign-in code.');
  const tokenJson = (await tokenRes.json()) as { access_token: string };
  const meRes = await fetch('https://api.twitter.com/2/users/me?user.fields=name,username,verified,confirmed_email', {
    headers: { authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (!meRes.ok) throw new HttpError(400, 'OAUTH_PROFILE_FAILED', 'Could not read the X profile.');
  const me = (await meRes.json()) as { data?: { id: string; name?: string; username?: string; verified?: boolean; confirmed_email?: string } };
  if (!me.data?.id) throw new HttpError(400, 'OAUTH_PROFILE_FAILED', 'Could not read the X profile.');
  const email = (me.data.confirmed_email ?? '').toLowerCase();
  if (!email) throw new HttpError(400, 'OAUTH_NO_EMAIL', 'X did not share an email address. Add one to your X account or use email sign-in.');
  return { provider, providerAccountId: String(me.data.id), email, emailVerified: true, name: me.data.name || me.data.username || 'X user' };
}

function uniqueHandle(store: Store, name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '') || 'user';
  let handle = base;
  let n = 1;
  while (store.userByHandle(handle)) handle = `${base}${n++}`;
  return handle;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
export function identityRouter(ctx: AppContext): Router {
  const { store, env } = ctx;
  const r = Router();

  // ---------------- Email verification ----------------
  r.post(
    '/auth/verify/send',
    requireAuth(ctx),
    rateLimit(ctx, 'verify-send', 5, 10 * 60_000),
    ah((req, res) => {
      const user = req.authUser!;
      if (user.emailVerified) return res.json({ ok: true, alreadyVerified: true });
      const token = newToken(store, user.id, 'email_verify', VERIFY_TTL_MS);
      sendMail(ctx, 'email_verify', user.email, token);
      auditFromReq(req, ctx, 'auth.verify_sent', 'user', user.id);
      res.json({ ok: true, sent: true, expiresAt: token.expiresAt, ...(isDev() ? { devPreview: devSecret(token) } : {}) });
    }),
  );

  r.post(
    '/auth/verify/confirm',
    rateLimit(ctx, 'verify-confirm', 10, 10 * 60_000),
    ah((req, res) => {
      const tokenStr = String(req.body?.token ?? '').trim();
      const code = String(req.body?.code ?? '').trim();
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      let record: VerificationTokenRecord | undefined;
      if (tokenStr) {
        record = store.verificationTokens.find((t) => t.kind === 'email_verify' && t.token === tokenStr);
      } else if (code && email) {
        const user = store.userByEmail(email);
        const candidates = store.verificationTokens.filter((t) => t.kind === 'email_verify' && !t.usedAt && t.code === code && (!user || t.userId === user.id));
        record = candidates.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      }
      if (!record || record.usedAt || new Date(record.expiresAt).getTime() <= Date.now()) {
        throw new HttpError(400, 'VERIFICATION_INVALID', 'The verification code or link is not valid or has expired.');
      }
      const user = store.userById(record.userId);
      if (!user) throw new HttpError(404, 'NOT_FOUND', 'Account not found.');
      record.usedAt = new Date().toISOString();
      const before = { emailVerified: user.emailVerified };
      user.emailVerified = true;
      store.audit({ actorId: user.id, actorRole: user.role, action: 'auth.email_verified', targetType: 'user', targetId: user.id, before, after: { emailVerified: true }, ip: clientIp(req) });
      res.json({ ok: true, user: publicUser(store, user) });
    }),
  );

  // ---------------- Password reset (verified email only) ----------------
  r.post(
    '/auth/password/forgot',
    rateLimit(ctx, 'password-forgot', 5, 15 * 60_000),
    ah((req, res) => {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) throw new HttpError(400, 'INVALID_EMAIL', 'Enter a valid email.');
      const user = store.userByEmail(email);
      // Always answer the same way so the endpoint cannot be used to probe accounts.
      let devPreview: { token: string } | undefined;
      if (user && user.emailVerified && user.status !== 'banned' && user.status !== 'suspended') {
        const token = newToken(store, user.id, 'password_reset', RESET_TTL_MS);
        sendMail(ctx, 'password_reset', user.email, token);
        store.audit({ actorId: user.id, actorRole: user.role, action: 'auth.password_reset_requested', targetType: 'user', targetId: user.id, ip: clientIp(req) });
        if (isDev()) devPreview = { token: token.token };
      }
      res.json({ ok: true, message: 'If this email is verified, a reset link is on the way.', ...(devPreview ? { devPreview } : {}) });
    }),
  );

  r.post(
    '/auth/password/reset',
    rateLimit(ctx, 'password-reset', 10, 15 * 60_000),
    ah((req, res) => {
      const tokenStr = String(req.body?.token ?? '').trim();
      const password = String(req.body?.password ?? '');
      if (password.length < 8) throw new HttpError(400, 'WEAK_PASSWORD', 'Use at least 8 characters.');
      const record = store.verificationTokens.find((t) => t.kind === 'password_reset' && t.token === tokenStr);
      if (!record || record.usedAt || new Date(record.expiresAt).getTime() <= Date.now()) {
        throw new HttpError(400, 'RESET_TOKEN_INVALID', 'The reset link is not valid or has expired.');
      }
      const user = store.userById(record.userId);
      if (!user) throw new HttpError(404, 'NOT_FOUND', 'Account not found.');
      if (!user.emailVerified) throw new HttpError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email before resetting the password.');
      record.usedAt = new Date().toISOString();
      user.passwordHash = hashPassword(password);
      user.hasPassword = true;
      // Password change ends every existing session.
      const now = new Date().toISOString();
      for (const s of store.sessions) if (s.userId === user.id && !s.revokedAt) s.revokedAt = now;
      store.sessionRevocations.push({ id: randomId('rev'), userId: user.id, scope: 'all', revokedBefore: now, reason: 'password reset', createdAt: now });
      store.audit({ actorId: user.id, actorRole: user.role, action: 'auth.password_reset', targetType: 'user', targetId: user.id, ip: clientIp(req) });
      res.json({ ok: true, message: 'Password updated. Sign in with your new password.' });
    }),
  );

  // ---------------- OAuth (Google / X) ----------------
  r.get('/auth/oauth/providers', (_req, res) => {
    const sandbox = env.NODE_ENV !== 'production';
    res.json({
      google: providerConfigured(env, 'google') || sandbox,
      x: providerConfigured(env, 'x') || sandbox,
      configured: { google: providerConfigured(env, 'google'), x: providerConfigured(env, 'x') },
    });
  });

  r.get(
    '/auth/oauth/:provider/start',
    rateLimit(ctx, 'oauth-start', 30, 60_000),
    ah((req, res) => {
      const provider = String(req.params.provider) as 'google' | 'x';
      if (!OAUTH_PROVIDERS.includes(provider)) throw new HttpError(400, 'INVALID_PROVIDER', 'Provider must be google or x.');
      const popup = req.query.popup === '1';
      const state = signState(env, { provider, mode: 'login', popup });
      if (providerConfigured(env, provider)) {
        const url =
          provider === 'google'
            ? `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
                client_id: env.OAUTH_GOOGLE_CLIENT_ID,
                redirect_uri: redirectUri(env, provider),
                response_type: 'code',
                scope: 'openid email profile',
                state,
                prompt: 'select_account',
              })}`
            : `https://twitter.com/i/oauth2/authorize?${new URLSearchParams({
                response_type: 'code',
                client_id: env.OAUTH_X_CLIENT_ID,
                redirect_uri: redirectUri(env, provider),
                scope: 'tweet.read users.read users.email',
                state,
              })}`;
        return res.json({ provider, configured: true, url, state });
      }
      // No provider keys configured (dev/test): use a signed sandbox identity code.
      if (env.NODE_ENV === 'production') {
        throw new HttpError(503, 'OAUTH_NOT_CONFIGURED', `${provider === 'google' ? 'Google' : 'X'} sign-in is not configured yet.`);
      }
      const sandboxEmail = String(req.query.email ?? `demo.${provider}@shohra.app`).toLowerCase();
      const now = Math.floor(Date.now() / 1000);
      const code = signToken(
        {
          typ: 'oauth_sandbox',
          provider,
          sub: `oauth:${provider}:sandbox_${sandboxEmail}`,
          role: 'OAUTH_SANDBOX',
          sid: sandboxEmail,
          jti: randomId('sb'),
          iat: now,
          exp: now + 300,
          email: sandboxEmail,
          emailVerified: true,
          name: req.query.name ? String(req.query.name) : provider === 'google' ? 'Google Demo' : 'X Demo',
        } as unknown as TokenPayload,
        env.JWT_SECRET,
      );
      const url = `/api/auth/oauth/${provider}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
      res.json({ provider, configured: false, sandbox: true, url, state });
    }),
  );

  r.get(
    '/auth/oauth/:provider/callback',
    rateLimit(ctx, 'oauth-callback', 30, 60_000),
    ah(async (req, res) => {
      const provider = String(req.params.provider) as 'google' | 'x';
      if (!OAUTH_PROVIDERS.includes(provider)) throw new HttpError(400, 'INVALID_PROVIDER', 'Provider must be google or x.');
      const code = String(req.query.code ?? '');
      const stateToken = String(req.query.state ?? '');
      const state = verifyToken(stateToken, env.JWT_SECRET) as unknown as OAuthStatePayload | null;
      if (!state || state.typ !== 'oauth_state' || state.provider !== provider) {
        throw new HttpError(400, 'OAUTH_STATE_INVALID', 'OAuth state is invalid or expired. Start again.');
      }
      if (!code) throw new HttpError(400, 'OAUTH_CODE_MISSING', 'Authorization code is missing.');

      let identity: OAuthIdentity;
      const sandbox = verifyToken(code, env.JWT_SECRET) as unknown as SandboxCodePayload | null;
      if (sandbox && sandbox.typ === 'oauth_sandbox' && sandbox.provider === provider) {
        identity = {
          provider,
          providerAccountId: sandbox.sub.replace(`oauth:${provider}:`, ''),
          email: String(sandbox.email ?? '').toLowerCase(),
          emailVerified: sandbox.emailVerified !== false,
          name: String(sandbox.name ?? 'Shohra user'),
        };
      } else {
        if (!providerConfigured(env, provider)) throw new HttpError(503, 'OAUTH_NOT_CONFIGURED', 'This sign-in provider is not configured.');
        identity = await exchangeRealCode(env, provider, code);
      }
      if (!EMAIL_RE.test(identity.email)) throw new HttpError(400, 'OAUTH_NO_EMAIL', 'The provider did not return a valid email.');

      const finish = (user: UserRecord, sid: string, token: string, expiresAt: string, created: boolean, linked: boolean) => {
        const payload = { token, expiresAt, user: publicUser(store, user), created, linked };
        if (state.popup) {
          const html = `<!doctype html><meta charset="utf-8"><title>Shohra</title><script>try{window.opener&&window.opener.postMessage(${JSON.stringify(
            JSON.stringify({ type: 'shohra-oauth', ...payload }),
          )},'*')}finally{window.close()}</script><p>Sign-in complete. You can close this window.</p>`;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          return res.send(html);
        }
        res.json(payload);
        void sid;
      };

      // ---- Link to an already signed-in account ----
      if (state.mode === 'link') {
        const actor = store.userById(String(state.linkUserId ?? ''));
        if (!actor) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in again to link an account.');
        const existing = store.oauthAccounts.find((o) => o.provider === provider && o.providerAccountId === identity.providerAccountId);
        if (existing && existing.userId !== actor.id) throw new HttpError(409, 'OAUTH_ALREADY_LINKED', 'This account is already linked to another Shohra user.');
        if (existing) throw new HttpError(409, 'OAUTH_PROVIDER_ALREADY_LINKED', `Your account already has ${provider === 'google' ? 'Google' : 'X'} linked.`);
        store.oauthAccounts.push({ id: randomId('oa'), userId: actor.id, provider, providerAccountId: identity.providerAccountId, email: identity.email, linkedAt: new Date().toISOString() });
        store.audit({ actorId: actor.id, actorRole: actor.role, action: 'auth.oauth_link', targetType: 'user', targetId: actor.id, after: { provider }, ip: clientIp(req) });
        const s = createSession(store, env, actor, req as AuthedRequest);
        return finish(actor, s.sid, s.token, s.expiresAt, false, true);
      }

      // ---- Login / signup / merge ----
      let account = store.oauthAccounts.find((o) => o.provider === provider && o.providerAccountId === identity.providerAccountId);
      let user = account ? store.userById(account.userId) : undefined;
      let created = false;
      let linked = account ? false : true;

      if (!user) {
        const byEmail = store.userByEmail(identity.email);
        if (byEmail) {
          // Account-merge safety: only merge into an existing account when the
          // provider vouches for the email. Otherwise the user must sign in and link.
          if (!identity.emailVerified) throw new HttpError(409, 'OAUTH_EMAIL_UNVERIFIED', 'The provider did not verify this email. Sign in with your password and link the account instead.');
          if (byEmail.status === 'banned' || byEmail.status === 'suspended') throw new HttpError(403, byEmail.status === 'banned' ? 'ACCOUNT_BANNED' : 'ACCOUNT_SUSPENDED', 'This account is not active.');
          account = { id: randomId('oa'), userId: byEmail.id, provider, providerAccountId: identity.providerAccountId, email: identity.email, linkedAt: new Date().toISOString() };
          store.oauthAccounts.push(account);
          user = byEmail;
          if (!user.emailVerified) user.emailVerified = true;
          store.audit({ actorId: user.id, actorRole: user.role, action: 'auth.oauth_login', targetType: 'user', targetId: user.id, after: { provider, merged: true }, ip: clientIp(req) });
        } else {
          const role: Role = 'SUBSCRIBER';
          user = {
            id: randomId('u'),
            email: identity.email,
            passwordHash: `oauth$${randomId('np')}`,
            hasPassword: false,
            emailVerified: identity.emailVerified,
            counters: { profileViews: 0, loginStreak: 0, unreadBadges: 0, onboardingStep: 0, testMetric: 0 },
            name: identity.name.slice(0, 80) || 'Shohra user',
            handle: uniqueHandle(store, identity.name || identity.email.split('@')[0]),
            role,
            status: 'active',
            kycStatus: 'none',
            riskFlags: [],
            walletCents: 0,
            hue: Math.floor(Math.random() * 360),
            createdAt: new Date().toISOString(),
          };
          store.users.push(user);
          account = { id: randomId('oa'), userId: user.id, provider, providerAccountId: identity.providerAccountId, email: identity.email, linkedAt: new Date().toISOString() };
          store.oauthAccounts.push(account);
          created = true;
          store.audit({ actorId: user.id, actorRole: user.role, action: 'auth.oauth_signup', targetType: 'user', targetId: user.id, after: { provider, email: identity.email }, ip: clientIp(req) });
        }
      } else {
        if (user.status === 'banned' || user.status === 'suspended') throw new HttpError(403, user.status === 'banned' ? 'ACCOUNT_BANNED' : 'ACCOUNT_SUSPENDED', 'This account is not active.');
        store.audit({ actorId: user.id, actorRole: user.role, action: 'auth.oauth_login', targetType: 'user', targetId: user.id, after: { provider }, ip: clientIp(req) });
      }
      const s = createSession(store, env, user, req as AuthedRequest);
      res.setHeader('Set-Cookie', `shohra_token=${encodeURIComponent(s.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${env.ACCESS_TOKEN_TTL_SEC}`);
      finish(user, s.sid, s.token, s.expiresAt, created, linked);
    }),
  );

  // Start linking a provider to the signed-in account (returns popup URL with link state).
  r.post(
    '/auth/oauth/:provider/link',
    requireAuth(ctx),
    rateLimit(ctx, 'oauth-link', 20, 60_000),
    ah((req, res) => {
      const provider = String(req.params.provider) as 'google' | 'x';
      if (!OAUTH_PROVIDERS.includes(provider)) throw new HttpError(400, 'INVALID_PROVIDER', 'Provider must be google or x.');
      if (store.oauthAccounts.some((o) => o.userId === req.authUser!.id && o.provider === provider)) {
        throw new HttpError(409, 'OAUTH_PROVIDER_ALREADY_LINKED', `Your account already has ${provider === 'google' ? 'Google' : 'X'} linked.`);
      }
      const state = signState(env, { provider, mode: 'link', linkUserId: req.authUser!.id, popup: true });
      if (providerConfigured(env, provider)) {
        const url =
          provider === 'google'
            ? `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: env.OAUTH_GOOGLE_CLIENT_ID, redirect_uri: redirectUri(env, provider), response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' })}`
            : `https://twitter.com/i/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: env.OAUTH_X_CLIENT_ID, redirect_uri: redirectUri(env, provider), scope: 'tweet.read users.read users.email', state })}`;
        return res.json({ provider, configured: true, url, state });
      }
      if (env.NODE_ENV === 'production') throw new HttpError(503, 'OAUTH_NOT_CONFIGURED', `${provider === 'google' ? 'Google' : 'X'} sign-in is not configured yet.`);
      const sandboxEmail = String(req.query.email ?? `linked.${provider}.${req.authUser!.id}@shohra.app`).toLowerCase();
      const now = Math.floor(Date.now() / 1000);
      const code = signToken(
        { typ: 'oauth_sandbox', provider, sub: `oauth:${provider}:sandbox_${sandboxEmail}`, role: 'OAUTH_SANDBOX', sid: sandboxEmail, jti: randomId('sb'), iat: now, exp: now + 300, email: sandboxEmail, emailVerified: true, name: req.authUser!.name } as unknown as TokenPayload,
        env.JWT_SECRET,
      );
      res.json({ provider, configured: false, sandbox: true, url: `/api/auth/oauth/${provider}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`, state });
    }),
  );

  r.get(
    '/auth/oauth/accounts',
    requireAuth(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      res.json({
        hasPassword: user.hasPassword,
        emailVerified: user.emailVerified,
        accounts: store.oauthAccounts
          .filter((o) => o.userId === user.id)
          .map((o) => ({ id: o.id, provider: o.provider, email: o.email ?? null, linkedAt: o.linkedAt })),
      });
    }),
  );

  r.delete(
    '/auth/oauth/:provider',
    requireAuth(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const provider = String(req.params.provider);
      const idx = store.oauthAccounts.findIndex((o) => o.userId === user.id && o.provider === provider);
      if (idx < 0) throw new HttpError(404, 'NOT_FOUND', 'This provider is not linked to your account.');
      const otherOauth = store.oauthAccounts.filter((o) => o.userId === user.id && o.provider !== provider).length;
      // Unlink guard: never leave the account without any way to sign in.
      if (!user.hasPassword && otherOauth === 0) {
        throw new HttpError(409, 'LAST_LOGIN_METHOD', 'Set a password before unlinking your only sign-in method.');
      }
      store.oauthAccounts.splice(idx, 1);
      auditFromReq(req, ctx, 'auth.oauth_unlink', 'user', user.id, { provider }, { unlinked: true });
      res.json({ ok: true, provider });
    }),
  );

  // Set a first password (for OAuth-only accounts, or to change it with the current one).
  r.post(
    '/auth/password/set',
    requireAuth(ctx),
    rateLimit(ctx, 'password-set', 10, 15 * 60_000),
    ah((req, res) => {
      const user = req.authUser!;
      const current = String(req.body?.currentPassword ?? '');
      const next = String(req.body?.newPassword ?? '');
      if (next.length < 8) throw new HttpError(400, 'WEAK_PASSWORD', 'Use at least 8 characters.');
      if (user.hasPassword && !verifyPassword(current, user.passwordHash)) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Current password is not correct.');
      }
      user.passwordHash = hashPassword(next);
      user.hasPassword = true;
      auditFromReq(req, ctx, 'auth.password_set', 'user', user.id);
      res.json({ ok: true, hasPassword: true });
    }),
  );

  void optionalAuth;
  return r;
}
