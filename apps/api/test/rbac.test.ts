import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { bearer, expectStatus, login, loginAll, makeApp, TEST_SECRETS } from './helpers';
import type { AppBundle } from '../src/app';
import { signToken } from '../src/security';

let app: AppBundle;
let tokens: Awaited<ReturnType<typeof loginAll>>;

beforeEach(async () => {
  app = makeApp();
  tokens = await loginAll(app);
});
afterEach(() => app.close());

describe('RBAC bypass resistance', () => {
  it('blocks subscribers, creators and guests from every admin endpoint', async () => {
    const endpoints: Array<[string, string, Record<string, unknown>?]> = [
      ['get', '/api/admin/overview'],
      ['get', '/api/admin/users'],
      ['get', '/api/admin/ledger'],
      ['get', '/api/admin/finance/reconciliation'],
      ['get', '/api/admin/system'],
      ['get', '/api/admin/audit'],
      ['get', '/api/admin/payouts'],
      ['get', '/api/admin/review'],
      ['get', '/api/admin/live'],
      ['get', '/api/admin/tickets'],
      ['get', '/api/admin/flags'],
      ['get', '/api/admin/kyc'],
      ['get', '/api/admin/export?dataset=users&format=csv'],
      ['post', '/api/admin/simulator/fee-split', { amountCents: 1000 }],
      ['patch', '/api/admin/flags/dms', { enabled: false }],
      ['post', '/api/admin/live/room_lina_live/kill', { reason: 'test' }],
      ['post', '/api/admin/payouts/po_lina_1/release', {}],
      ['post', '/api/admin/payments/pay_seed_sara/refund', {}],
    ];
    for (const token of [tokens.sara, tokens.lina]) {
      for (const [method, url, body] of endpoints) {
        const req = (supertest(app.app) as unknown as Record<string, (u: string) => supertest.Test>)[method](url).set(bearer(token));
        if (body) req.send(body);
        const res = await req;
        expect(res.status, `${method.toUpperCase()} ${url}`).toBe(403);
      }
    }
    for (const [method, url] of endpoints.slice(0, 12)) {
      const res = await (supertest(app.app) as unknown as Record<string, (u: string) => supertest.Test>)[method](url);
      expect(res.status, `guest ${method.toUpperCase()} ${url}`).toBe(401);
    }
    // Dashboard remains available to moderators.
    const modRes = await supertest(app.app).get('/api/admin/overview').set(bearer(tokens.mod));
    expectStatus(modRes, 200);
  });

  it('separates moderator and finance_ops duties', async () => {
    // Moderator: review + live kill yes; flags/finance/audit no.
    expectStatus(await supertest(app.app).get('/api/admin/review').set(bearer(tokens.mod)), 200);
    expectStatus(await supertest(app.app).patch('/api/admin/flags/dms').set(bearer(tokens.mod)).send({ enabled: false }), 403);
    expectStatus(await supertest(app.app).get('/api/admin/ledger').set(bearer(tokens.mod)), 403);
    expectStatus(await supertest(app.app).get('/api/admin/payouts').set(bearer(tokens.mod)), 403);
    expectStatus(await supertest(app.app).get('/api/admin/audit').set(bearer(tokens.mod)), 403);
    expectStatus(await supertest(app.app).post('/api/admin/payments/pay_seed_sara/refund').set(bearer(tokens.mod)).send({}), 403);

    // Finance ops: ledger, refunds, exports, simulation yes; user bans / flags / review / live kill no.
    expectStatus(await supertest(app.app).get('/api/admin/ledger').set(bearer(tokens.finance)), 200);
    expectStatus(await supertest(app.app).get('/api/admin/payouts').set(bearer(tokens.finance)), 200);
    expectStatus(await supertest(app.app).post('/api/admin/simulator/fee-split').set(bearer(tokens.finance)).send({ amountCents: 2500 }), 200);
    expectStatus(await supertest(app.app).get('/api/admin/export?dataset=payments&format=json').set(bearer(tokens.finance)), 200);
    expectStatus(await supertest(app.app).patch('/api/admin/users/u_shadow').set(bearer(tokens.finance)).send({ action: 'suspend', reason: 'test' }), 403);
    expectStatus(await supertest(app.app).patch('/api/admin/flags/dms').set(bearer(tokens.finance)).send({ enabled: false }), 403);
    expectStatus(await supertest(app.app).post('/api/admin/review').set(bearer(tokens.finance)), 404);
    expectStatus(await supertest(app.app).post('/api/admin/media/m_lina_5/moderate').set(bearer(tokens.finance)).send({ action: 'approve' }), 403);
    expectStatus(await supertest(app.app).post('/api/admin/live/room_lina_live/kill').set(bearer(tokens.finance)).send({ reason: 'test' }), 403);

    // Admin can read finance but cannot move money (finance.refund is finance_ops / super only).
    expectStatus(await supertest(app.app).get('/api/admin/ledger').set(bearer(tokens.admin)), 200);
    expectStatus(await supertest(app.app).post('/api/admin/payments/pay_seed_sara/refund').set(bearer(tokens.admin)).send({}), 403);
    expectStatus(await supertest(app.app).post('/api/admin/payouts/po_lina_1/release').set(bearer(tokens.admin)).send({}), 403);

    // Finance ops refund works on a seeded succeeded payment.
    const refund = await supertest(app.app).post('/api/admin/payments/pay_00002/refund').set(bearer(tokens.finance)).send({});
    expectStatus(refund, 200);
    expect(refund.body.payment.status).toBe('refunded');
  });

  it('enforces role hierarchy and SUPER_ADMIN-only role changes', async () => {
    // Admin cannot act on SUPER_ADMIN or on another ADMIN.
    const r1 = await supertest(app.app).patch('/api/admin/users/u_super').set(bearer(tokens.admin)).send({ action: 'suspend', reason: 'coup' });
    expectStatus(r1, 403);
    expect(r1.body.error).toBe('ROLE_HIERARCHY');

    // Admin creates another admin via seeded? use u_admin on u_super for role change: missing users.role anyway.
    const r2 = await supertest(app.app).post('/api/admin/users/u_shadow/role').set(bearer(tokens.admin)).send({ role: 'ADMIN' });
    expectStatus(r2, 403);

    // Super admin can change roles; the target's sessions are revoked and the new role applies.
    const shadowToken = await login(app, 'shadow@shohra.app');
    expectStatus(await supertest(app.app).get('/api/auth/me').set(bearer(shadowToken)), 200);
    const r3 = await supertest(app.app).post('/api/admin/users/u_shadow/role').set(bearer(tokens.superAdmin)).send({ role: 'CREATOR' });
    expectStatus(r3, 200);
    expect(r3.body.user.role).toBe('CREATOR');
    expectStatus(await supertest(app.app).get('/api/auth/me').set(bearer(shadowToken)), 401);

    // Invalid role rejected.
    expectStatus(await supertest(app.app).post('/api/admin/users/u_shadow/role').set(bearer(tokens.superAdmin)).send({ role: 'GOD' }), 400);
    // Super admin cannot change their own role.
    expectStatus(await supertest(app.app).post('/api/admin/users/u_super/role').set(bearer(tokens.superAdmin)).send({ role: 'ADMIN' }), 400);
  });

  it('rejects forged, tampered and unsigned tokens', async () => {
    // 1. Token signed with the wrong secret.
    const now = Math.floor(Date.now() / 1000);
    const forged = signToken({ sub: 'u_sara', role: 'SUPER_ADMIN', jti: 'x', sid: 'y', iat: now, exp: now + 3600 }, 'wrong-secret-wrong-secret-wrong-secret');
    expectStatus(await supertest(app.app).get('/api/admin/overview').set(bearer(forged)), 401);

    // 2. Payload tampering: swap role in a real token without re-signing.
    const [h, p, s] = tokens.sara.split('.');
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    payload.role = 'SUPER_ADMIN';
    const tampered = `${h}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${s}`;
    const res = await supertest(app.app).get('/api/admin/overview').set(bearer(tampered));
    expectStatus(res, 401);
    expect(res.body.error).toBe('TOKEN_INVALID');

    // 3. Valid signature but role claim differs from the database record.
    const claims = JSON.parse(Buffer.from(tokens.sara.split('.')[1], 'base64url').toString('utf8'));
    const roleSpoof = signToken({ ...claims, role: 'SUPER_ADMIN' }, TEST_SECRETS.JWT_SECRET);
    const res2 = await supertest(app.app).get('/api/admin/overview').set(bearer(roleSpoof));
    expectStatus(res2, 401);
    expect(res2.body.error).toBe('TOKEN_STALE');

    // 4. No token at all.
    expectStatus(await supertest(app.app).get('/api/admin/overview'), 401);
  });

  it('enforces creator ownership on studio, media and live routes', async () => {
    // Lina only sees her own media, even when asking for Omar's.
    const media = await supertest(app.app).get('/api/creator/media?creatorId=u_omar').set(bearer(tokens.lina));
    expectStatus(media, 200);
    expect(media.body.media.length).toBeGreaterThan(0);
    expect(media.body.media.every((m: { creatorId: string }) => m.creatorId === 'u_lina')).toBe(true);

    // Overview is bound to the authenticated creator, ignoring query params.
    const overview = await supertest(app.app).get('/api/creator/overview?creatorId=u_omar').set(bearer(tokens.lina));
    expectStatus(overview, 200);
    expect(overview.body.overview.creatorId).toBe('u_lina');

    // Payouts only show own payouts.
    const payouts = await supertest(app.app).get('/api/creator/payouts').set(bearer(tokens.lina));
    expectStatus(payouts, 200);
    expect(payouts.body.payouts.every((p: { creatorId: string }) => p.creatorId === 'u_lina')).toBe(true);

    // Lina cannot end or modify Omar's live room (404, not 403 — no existence leak).
    expectStatus(await supertest(app.app).post('/api/creator/live/room_omar_live/end').set(bearer(tokens.lina)), 404);
    expectStatus(await supertest(app.app).patch('/api/creator/live/room_omar_live').set(bearer(tokens.lina)).send({ slowModeSec: 10 }), 404);
    expectStatus(await supertest(app.app).post('/api/creator/live/room_lina_live/ingest').set(bearer(tokens.omar)), 404);

    // Subscribers cannot use creator routes.
    expectStatus(await supertest(app.app).get('/api/creator/overview').set(bearer(tokens.sara)), 403);
    expectStatus(await supertest(app.app).post('/api/creator/media').set(bearer(tokens.sara)).send({ title: 'Hack', access: 'free' }), 403);

    // Media moderation requires media.review (owner cannot approve their own upload).
    expectStatus(await supertest(app.app).post('/api/admin/media/m_lina_5/moderate').set(bearer(tokens.lina)).send({ action: 'approve' }), 403);
  });

  it('enforces subscriber ownership on subscriptions and DMs', async () => {
    // Sara cannot cancel a subscription that belongs to a synthetic subscriber.
    const other = app.store.subscriptions.find((s) => s.subscriberId !== 'u_sara' && s.status === 'active')!;
    const res = await supertest(app.app).post(`/api/me/subscriptions/${other.id}/cancel`).set(bearer(tokens.sara));
    expectStatus(res, 403);
    expect(res.body.error).toBe('FORBIDDEN');

    // Sara cannot read another subscriber's DM thread.
    app.store.dmThreads.push({ id: 'dm_other', creatorId: 'u_lina', subscriberId: 'sub_synth_007', createdAt: new Date().toISOString() });
    expectStatus(await supertest(app.app).get('/api/me/dm/threads/dm_other/messages').set(bearer(tokens.sara)), 403);
    // Sara can read her own thread.
    expectStatus(await supertest(app.app).get('/api/me/dm/threads/dm_1/messages').set(bearer(tokens.sara)), 200);

    // Lina (creator) can read her own thread too.
    expectStatus(await supertest(app.app).get('/api/me/dm/threads/dm_1/messages').set(bearer(tokens.lina)), 200);

    // Cancel own subscription works.
    const own = await supertest(app.app).post('/api/me/subscriptions/sub_sara_lina/cancel').set(bearer(tokens.sara));
    expectStatus(own, 200);
    expect(own.body.subscription.status).toBe('canceled');
  });

  it('suspends/bans users and force-revokes every active session immediately', async () => {
    const saraA = await login(app, 'sara@shohra.app');
    const saraB = await login(app, 'sara@shohra.app');

    const suspend = await supertest(app.app).patch('/api/admin/users/u_sara').set(bearer(tokens.mod)).send({ action: 'suspend', reason: 'Chargeback abuse' });
    expectStatus(suspend, 200);
    expect(suspend.body.user.status).toBe('suspended');

    // Existing tokens die at once (session revocation list, not just DB flag).
    const meA = await supertest(app.app).get('/api/auth/me').set(bearer(saraA));
    expectStatus(meA, 401);
    expect(meA.body.error).toBe('SESSION_REVOKED');
    expectStatus(await supertest(app.app).get('/api/media/m_lina_1').set(bearer(saraB)), 200); // public read still allowed as guest-like? token invalid -> optionalAuth ignores
    expectStatus(await supertest(app.app).post('/api/media/m_lina_1/playback').set(bearer(saraB)), 401);

    // Login is refused while suspended.
    const denied = await supertest(app.app).post('/api/auth/login').send({ email: 'sara@shohra.app', password: 'demo1234' });
    expectStatus(denied, 403);
    expect(denied.body.error).toBe('ACCOUNT_SUSPENDED');

    // Moderator cannot ban (ban is admin+); admin can.
    expectStatus(await supertest(app.app).patch('/api/admin/users/u_shadow').set(bearer(tokens.mod)).send({ action: 'ban', reason: 'test' }), 403);
    expectStatus(await supertest(app.app).patch('/api/admin/users/u_sara').set(bearer(tokens.admin)).send({ action: 'ban', reason: 'Repeat abuse' }), 200);
    expectStatus(await supertest(app.app).post('/api/auth/login').send({ email: 'sara@shohra.app', password: 'demo1234' }), 403);

    // Reactivate, then explicit revoke-sessions kills all tokens.
    expectStatus(await supertest(app.app).patch('/api/admin/users/u_sara').set(bearer(tokens.admin)).send({ action: 'reactivate' }), 200);
    const t1 = await login(app, 'sara@shohra.app');
    const t2 = await login(app, 'sara@shohra.app');
    const revoke = await supertest(app.app).post('/api/admin/users/u_sara/revoke-sessions').set(bearer(tokens.admin)).send({});
    expectStatus(revoke, 200);
    expect(revoke.body.revokedSessions).toBeGreaterThanOrEqual(2);
    expectStatus(await supertest(app.app).get('/api/auth/me').set(bearer(t1)), 401);
    expectStatus(await supertest(app.app).get('/api/auth/me').set(bearer(t2)), 401);

    // Risk flags are admin-controlled.
    const flags = await supertest(app.app).patch('/api/admin/users/u_sara/risk-flags').set(bearer(tokens.mod)).send({ flags: ['Velocity', 'New device'] });
    expectStatus(flags, 200);
    expect(flags.body.user.riskFlags).toEqual(['velocity', 'new device']);
  });

  it('never lets self-service signup claim a staff role', async () => {
    const res = await supertest(app.app).post('/api/auth/signup').send({ email: 'new@example.com', name: 'New User', password: 'password123', role: 'SUPER_ADMIN' });
    expectStatus(res, 201);
    expect(res.body.user.role).toBe('SUBSCRIBER');
    expectStatus(await supertest(app.app).get('/api/admin/overview').set(bearer(res.body.token)), 403);

    const creator = await supertest(app.app).post('/api/auth/signup').send({ email: 'newcreator@example.com', name: 'New Creator', password: 'password123', role: 'CREATOR' });
    expectStatus(creator, 201);
    expect(creator.body.user.role).toBe('CREATOR');
    expect(creator.body.user.kycStatus).toBe('pending');

    // Kill switch on signups.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/signups').set(bearer(tokens.admin)).send({ enabled: false }), 200);
    const blocked = await supertest(app.app).post('/api/auth/signup').send({ email: 'late@example.com', name: 'Late', password: 'password123' });
    expectStatus(blocked, 423);
    expect(blocked.body.error).toBe('FEATURE_DISABLED');
  });
});
