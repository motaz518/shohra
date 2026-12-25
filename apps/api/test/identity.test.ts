import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { bearer, expectStatus, login, loginAll, makeApp, signupVerified } from './helpers';
import type { AppBundle } from '../src/app';

let app: AppBundle;
let tokens: Awaited<ReturnType<typeof loginAll>>;

beforeEach(async () => {
  app = makeApp();
  tokens = await loginAll(app);
});
afterEach(() => app.close());

describe('Email verification and password reset', () => {
  it('requires email verification before paying and accepts the emailed code', async () => {
    const signup = await supertest(app.app).post('/api/auth/signup').send({ email: 'verify@example.com', name: 'Verify Me', password: 'password123' });
    expectStatus(signup, 201);
    expect(signup.body.user.emailVerified).toBe(false);
    expect(signup.body.verificationRequired).toBe(true);
    const dev = signup.body.devPreview as { token: string; code: string };
    expect(dev.code).toMatch(/^\d{6}$/);
    expect(app.store.mailOutbox.some((m) => m.to === 'verify@example.com' && m.kind === 'email_verify')).toBe(true);

    // Unverified account cannot start a payment.
    const blocked = await supertest(app.app).post('/api/checkout/wallet/topup').set(bearer(signup.body.token)).send({ amountCents: 1000 });
    expectStatus(blocked, 403);
    expect(blocked.body.error).toBe('EMAIL_NOT_VERIFIED');

    // Wrong code rejected.
    expectStatus(await supertest(app.app).post('/api/auth/verify/confirm').send({ email: 'verify@example.com', code: '000000' }), 400);

    // Correct code verifies.
    const ok = await supertest(app.app).post('/api/auth/verify/confirm').send({ email: 'verify@example.com', code: dev.code });
    expectStatus(ok, 200);
    expect(ok.body.user.emailVerified).toBe(true);

    // Code cannot be reused.
    expectStatus(await supertest(app.app).post('/api/auth/verify/confirm').send({ token: dev.token }), 400);

    // Payments now work.
    const topup = await supertest(app.app).post('/api/checkout/wallet/topup').set(bearer(signup.body.token)).send({ amountCents: 1000 });
    expectStatus(topup, 201);
    expect(topup.body.balanceCents).toBe(1000);

    // Resend reports already verified.
    const resend = await supertest(app.app).post('/api/auth/verify/send').set(bearer(signup.body.token)).send({});
    expectStatus(resend, 200);
    expect(resend.body.alreadyVerified).toBe(true);
  });

  it('does not send resets to unverified accounts and resets verified ones with session revocation', async () => {
    const fresh = await supertest(app.app).post('/api/auth/signup').send({ email: 'unverified@example.com', name: 'Unverified', password: 'password123' });
    expectStatus(fresh, 201);
    const before = app.store.mailOutbox.filter((m) => m.to === 'unverified@example.com').length;
    const f1 = await supertest(app.app).post('/api/auth/password/forgot').send({ email: 'unverified@example.com' });
    expectStatus(f1, 200);
    expect(f1.body.devPreview).toBeUndefined();
    expect(app.store.mailOutbox.filter((m) => m.to === 'unverified@example.com').length).toBe(before);

    // Verified seeded user gets a reset token.
    const f2 = await supertest(app.app).post('/api/auth/password/forgot').send({ email: 'sara@shohra.app' });
    expectStatus(f2, 200);
    const resetToken = f2.body.devPreview.token as string;

    const weak = await supertest(app.app).post('/api/auth/password/reset').send({ token: resetToken, password: 'short' });
    expectStatus(weak, 400);
    const reset = await supertest(app.app).post('/api/auth/password/reset').send({ token: resetToken, password: 'newpassword123' });
    expectStatus(reset, 200);

    // Token is one-time.
    expectStatus(await supertest(app.app).post('/api/auth/password/reset').send({ token: resetToken, password: 'anotherpass123' }), 400);
    // Old password no longer works, new one does.
    expectStatus(await supertest(app.app).post('/api/auth/login').send({ email: 'sara@shohra.app', password: 'demo1234' }), 401);
    const relog = await supertest(app.app).post('/api/auth/login').send({ email: 'sara@shohra.app', password: 'newpassword123' });
    expectStatus(relog, 200);
    // Old sessions were revoked by the reset.
    expectStatus(await supertest(app.app).get('/api/auth/me').set(bearer(tokens.sara)), 401);
  });
});

describe('OAuth linking (Google and X)', () => {
  const startAndCallback = async (provider: 'google' | 'x', query = '') => {
    const start = await supertest(app.app).get(`/api/auth/oauth/${provider}/start?${query}`);
    expectStatus(start, 200);
    expect(start.body.sandbox).toBe(true);
    const cb = await supertest(app.app).get(start.body.url);
    return cb;
  };

  it('creates an account on first OAuth login, reuses it on return, and merges verified emails safely', async () => {
    expectStatus(await supertest(app.app).get('/api/auth/oauth/github/start'), 400);
    // Bad state is rejected.
    expectStatus(await supertest(app.app).get('/api/auth/oauth/google/callback?code=x&state=y'), 400);

    const first = await startAndCallback('google', 'email=new.person@example.com&name=New%20Person');
    expectStatus(first, 200);
    expect(first.body.created).toBe(true);
    expect(first.body.user.emailVerified).toBe(true);
    expect(first.body.user.role).toBe('SUBSCRIBER');
    const id = first.body.user.id;

    const again = await startAndCallback('google', 'email=new.person@example.com&name=New%20Person');
    expectStatus(again, 200);
    expect(again.body.created).toBe(false);
    expect(again.body.user.id).toBe(id);

    // Existing verified account (Lina) is merged, not duplicated.
    const usersBefore = app.store.users.length;
    const merged = await startAndCallback('x', 'email=lina@shohra.app&name=Lina');
    expectStatus(merged, 200);
    expect(merged.body.user.id).toBe('u_lina');
    expect(merged.body.linked).toBe(true);
    expect(app.store.users.length).toBe(usersBefore);
    expect(app.store.oauthAccounts.filter((o) => o.userId === 'u_lina').length).toBe(1);

    // Account list for the OAuth-only user shows Google and no password.
    const accts = await supertest(app.app).get('/api/auth/oauth/accounts').set(bearer(first.body.token));
    expectStatus(accts, 200);
    expect(accts.body.hasPassword).toBe(false);
    expect(accts.body.accounts.map((a: { provider: string }) => a.provider)).toEqual(['google']);
  });

  it('guards unlinking the last login method and blocks linking a provider owned by another user', async () => {
    const oauthUser = await startAndCallback('google', 'email=only.oauth@example.com&name=Only%20OAuth');
    expectStatus(oauthUser, 200);
    const oauthToken = oauthUser.body.token as string;

    // Last login method cannot be unlinked.
    const blocked = await supertest(app.app).delete('/api/auth/oauth/google').set(bearer(oauthToken));
    expectStatus(blocked, 409);
    expect(blocked.body.error).toBe('LAST_LOGIN_METHOD');

    // Set a password, then unlink works.
    expectStatus(await supertest(app.app).post('/api/auth/password/set').set(bearer(oauthToken)).send({ newPassword: 'oauthpass123' }), 200);
    expectStatus(await supertest(app.app).delete('/api/auth/oauth/google').set(bearer(oauthToken)), 200);
    expectStatus(await supertest(app.app).delete('/api/auth/oauth/google').set(bearer(oauthToken)), 404);

    // Link a fresh Google identity to Lina first.
    const linaLink = await supertest(app.app).post('/api/auth/oauth/google/link?email=taken@example.com').set(bearer(tokens.lina)).send({});
    expectStatus(linaLink, 200);
    expectStatus(await supertest(app.app).get(linaLink.body.url), 200);

    // Linking the same Google identity to another user is refused.
    const linkStart = await supertest(app.app).post('/api/auth/oauth/google/link?email=taken@example.com').set(bearer(tokens.sara)).send({});
    expectStatus(linkStart, 200);
    const cb = await supertest(app.app).get(linkStart.body.url);
    expectStatus(cb, 409);
    expect(cb.body.error).toBe('OAUTH_ALREADY_LINKED');

    // Linking a fresh X identity to Sara works, and duplicates are blocked.
    const linkX = await supertest(app.app).post('/api/auth/oauth/x/link?email=sara.x@example.com').set(bearer(tokens.sara)).send({});
    expectStatus(linkX, 200);
    expectStatus(await supertest(app.app).get(linkX.body.url), 200);
    expectStatus(await supertest(app.app).post('/api/auth/oauth/x/link').set(bearer(tokens.sara)).send({}), 409);
    const accts = await supertest(app.app).get('/api/auth/oauth/accounts').set(bearer(tokens.sara));
    expect(accts.body.accounts.map((a: { provider: string }) => a.provider)).toContain('x');
  });
});

describe('Owner mail routing and clean-slate counter reset', () => {
  it('keeps mail routes owner-only and updates them with an audit trail', async () => {
    expectStatus(await supertest(app.app).get('/api/admin/mail-routes').set(bearer(tokens.admin)), 403);
    expectStatus(await supertest(app.app).get('/api/admin/mail-routes').set(bearer(tokens.finance)), 403);
    expectStatus(await supertest(app.app).get('/api/admin/mail-routes').set(bearer(tokens.superAdmin)), 200);

    const patch = await supertest(app.app).patch('/api/admin/mail-routes/mail_support').set(bearer(tokens.superAdmin)).send({ forwardTo: 'owner@shohra.app' });
    expectStatus(patch, 200);
    expect(patch.body.route.forwardTo).toBe('owner@shohra.app');
    expectStatus(await supertest(app.app).patch('/api/admin/mail-routes/mail_support').set(bearer(tokens.superAdmin)).send({ forwardTo: 'not-an-email' }), 400);
    expect(app.store.auditLogs.some((l) => l.action === 'mail_routes.update' && l.targetId === 'mail_support')).toBe(true);

    const dns = await supertest(app.app).get('/api/admin/mail-routes').set(bearer(tokens.superAdmin));
    const names = dns.body.dns.records.map((r: { name: string }) => r.name);
    expect(names).toEqual(['SPF', 'DKIM', 'DMARC']);
    const addresses = dns.body.routes.map((r: { address: string }) => r.address);
    expect(addresses).toEqual(expect.arrayContaining(['owner@shohra.app', 'billing@shohra.app', 'support@shohra.app', 'security@shohra.app']));
  });

  it('resets non-financial counters only after double confirmation and keeps money immutable', async () => {
    const walletsBefore = app.store.users.reduce((a, u) => a + u.walletCents, 0);
    const paymentsBefore = app.store.payments.length;
    const ledgerBefore = app.store.journalEntries.length;
    const viewsBefore = app.store.media.reduce((a, m) => a + m.views, 0);

    // Only the owner can run it.
    expectStatus(await supertest(app.app).post('/api/admin/counters/reset').set(bearer(tokens.admin)).send({ confirm: 'RESET-COUNTERS', password: 'demo1234' }), 403);
    expectStatus(await supertest(app.app).post('/api/admin/counters/reset').set(bearer(tokens.lina)).send({ confirm: 'RESET-COUNTERS', password: 'demo1234' }), 403);
    // Double confirmation: phrase and owner password.
    const noPhrase = await supertest(app.app).post('/api/admin/counters/reset').set(bearer(tokens.superAdmin)).send({ confirm: 'yes', password: 'demo1234' });
    expectStatus(noPhrase, 400);
    const wrongPassword = await supertest(app.app).post('/api/admin/counters/reset').set(bearer(tokens.superAdmin)).send({ confirm: 'RESET-COUNTERS', password: 'wrong-password' });
    expectStatus(wrongPassword, 401);

    expect(app.store.userById('u_sara')!.counters.profileViews).toBeGreaterThan(0);
    expect(viewsBefore).toBeGreaterThan(0);

    const ok = await supertest(app.app).post('/api/admin/counters/reset').set(bearer(tokens.superAdmin)).send({ confirm: 'RESET-COUNTERS', password: 'demo1234' });
    expectStatus(ok, 200);
    expect(ok.body.log.usersAffected).toBe(app.store.users.length);
    expect(ok.body.log.before.profileViews).toBeGreaterThan(0);

    for (const u of app.store.users) {
      expect(u.counters).toEqual({ profileViews: 0, loginStreak: 0, unreadBadges: 0, onboardingStep: 0, testMetric: 0 });
    }
    expect(app.store.media.every((m) => m.views === 0)).toBe(true);
    // Financial records unchanged.
    expect(app.store.users.reduce((a, u) => a + u.walletCents, 0)).toBe(walletsBefore);
    expect(app.store.payments.length).toBe(paymentsBefore);
    expect(app.store.journalEntries.length).toBe(ledgerBefore);
    expect(app.store.userById('u_sara')!.walletCents).toBe(2500);

    // Audit trail + reset log are recorded.
    expect(app.store.auditLogs.some((l) => l.action === 'counters.reset')).toBe(true);
    const logs = await supertest(app.app).get('/api/admin/counters/reset-logs').set(bearer(tokens.superAdmin));
    expectStatus(logs, 200);
    expect(logs.body.logs.length).toBe(1);
    expectStatus(await supertest(app.app).get('/api/admin/counters/reset-logs').set(bearer(tokens.admin)), 403);

    // A user-scoped reset leaves other users alone.
    app.store.userById('u_omar')!.counters.loginStreak = 5;
    app.store.userById('u_lina')!.counters.loginStreak = 4;
    const one = await supertest(app.app).post('/api/admin/counters/reset').set(bearer(tokens.superAdmin)).send({ confirm: 'RESET-COUNTERS', password: 'demo1234', targetUserId: 'u_omar' });
    expectStatus(one, 200);
    expect(one.body.log.usersAffected).toBe(1);
    expect(app.store.userById('u_omar')!.counters.loginStreak).toBe(0);
    expect(app.store.userById('u_lina')!.counters.loginStreak).toBe(4);
  });
});

describe('Creator tiers', () => {
  it('lets a creator set tier prices and coin unlock costs', async () => {
    const before = await supertest(app.app).get('/api/creator/tiers').set(bearer(tokens.lina));
    expectStatus(before, 200);
    expect(before.body.tiers.length).toBeGreaterThan(0);

    const put = await supertest(app.app).put('/api/creator/tiers').set(bearer(tokens.lina)).send({
      tiers: [
        { name: 'Fan', priceCents: 599, coinUnlockCost: 500 },
        { name: 'VIP', priceCents: 1999, coinUnlockCost: 1800 },
      ],
    });
    expectStatus(put, 200);
    expect(put.body.tiers.length).toBe(2);
    expect(app.store.userById('u_lina')!.subPriceCents).toBe(599);
    // Other creators' tiers are untouched.
    expect(app.store.creatorTiers.some((t) => t.creatorId === 'u_omar')).toBe(true);

    expectStatus(await supertest(app.app).put('/api/creator/tiers').set(bearer(tokens.lina)).send({ tiers: [{ name: 'X', priceCents: 1, coinUnlockCost: 0 }] }), 400);
    expectStatus(await supertest(app.app).put('/api/creator/tiers').set(bearer(tokens.sara)).send({ tiers: [{ name: 'Fan', priceCents: 599, coinUnlockCost: 500 }] }), 403);

    // An unverified creator cannot change tiers.
    const fresh = await supertest(app.app).post('/api/auth/signup').send({ email: 'tiers@example.com', name: 'Tier Creator', password: 'password123', role: 'CREATOR' });
    expectStatus(fresh, 201);
    expectStatus(await supertest(app.app).put('/api/creator/tiers').set(bearer(fresh.body.token)).send({ tiers: [{ name: 'Fan', priceCents: 599, coinUnlockCost: 500 }] }), 403);
  });
});

void signupVerified;
void login;
