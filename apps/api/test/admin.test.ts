import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { bearer, expectStatus, loginAll, makeApp, trialBalance } from './helpers';
import type { AppBundle } from '../src/app';

let app: AppBundle;
let tokens: Awaited<ReturnType<typeof loginAll>>;

beforeEach(async () => {
  app = makeApp();
  tokens = await loginAll(app);
});
afterEach(() => app.close());

describe('Seed integrity and executive KPIs', () => {
  it('keeps the double-entry ledger balanced and exposes KPIs to staff', async () => {
    const tb = await trialBalance(app, tokens.finance);
    expect(tb.balanced).toBe(true);
    expect(tb.totalDebitCents).toBe(tb.totalCreditCents);
    expect(tb.totalDebitCents).toBeGreaterThan(0);

    const overview = await supertest(app.app).get('/api/admin/overview').set(bearer(tokens.finance));
    expectStatus(overview, 200);
    const k = overview.body.kpis;
    expect(k.mrrCents).toBeGreaterThan(0);
    expect(k.arrCents).toBe(k.mrrCents * 12);
    expect(k.activeSubscribers).toBeGreaterThan(300);
    expect(k.netTake30dCents).toBeGreaterThan(0);
    expect(k.liveViewers).toBeGreaterThan(0);
    expect(k.failedWebhooks).toBe(2);
    expect(k.churnRate).toBeGreaterThan(0);
    expect(k.chargebackRatio).toBeGreaterThan(0);
    expect(overview.body.timeseries.length).toBe(14);
    expect(overview.body.liveRooms[0].ingestKey).toBeUndefined();

    // Real-time stream refuses unauthenticated / subscriber tokens.
    expectStatus(await supertest(app.app).get('/api/events'), 401);
    expectStatus(await supertest(app.app).get(`/api/events?token=${tokens.sara}`), 403);
  });

  it('computes the fee-split simulator for each rail', async () => {
    const card = await supertest(app.app).post('/api/admin/simulator/fee-split').set(bearer(tokens.finance)).send({ amountCents: 1000, platformFeeBps: 2000, rail: 'card' });
    expectStatus(card, 200);
    expect(card.body.result.platformFeeCents).toBe(200);
    expect(card.body.result.processorFeeCents).toBe(59); // 2.9% of 1000 + 30
    expect(card.body.result.creatorNetCents).toBe(741);
    expect(card.body.result.grossCents).toBe(card.body.result.creatorNetCents + card.body.result.platformFeeCents + card.body.result.processorFeeCents);

    const crypto = await supertest(app.app).post('/api/admin/simulator/fee-split').set(bearer(tokens.finance)).send({ amountCents: 1000, rail: 'crypto' });
    expectStatus(crypto, 200);
    expect(crypto.body.result.processorFeeCents).toBe(0);
    expect(crypto.body.result.creatorNetCents).toBe(800);

    expectStatus(await supertest(app.app).post('/api/admin/simulator/fee-split').set(bearer(tokens.finance)).send({ amountCents: 0 }), 400);
  });
});

describe('Payout holds, releases, batches and per-creator blocks', () => {
  it('gates payouts on flag, KYC, creator status and targeted overrides', async () => {
    // Release a normal pending payout.
    const rel = await supertest(app.app).post('/api/admin/payouts/po_lina_1/release').set(bearer(tokens.finance)).send({});
    expectStatus(rel, 200);
    expect(rel.body.payout.status).toBe('released');

    // Block Lina's payouts with a targeted override (SUPER_ADMIN / ADMIN only).
    expectStatus(await supertest(app.app).post('/api/admin/overrides').set(bearer(tokens.finance)).send({ scope: 'creator_payout', targetId: 'u_lina', reason: 'x' }), 403);
    const ovr = await supertest(app.app).post('/api/admin/overrides').set(bearer(tokens.admin)).send({ scope: 'creator_payout', targetId: 'u_lina', reason: 'Open fraud investigation' });
    expectStatus(ovr, 201);
    const overrideId = ovr.body.override.id as string;
    // Duplicate active block rejected.
    expectStatus(await supertest(app.app).post('/api/admin/overrides').set(bearer(tokens.admin)).send({ scope: 'creator_payout', targetId: 'u_lina', reason: 'Again' }), 409);

    // Releasing Lina's held payout is blocked by the override.
    const blocked = await supertest(app.app).post('/api/admin/payouts/po_lina_2/release').set(bearer(tokens.finance)).send({});
    expectStatus(blocked, 423);
    expect(blocked.body.code ?? blocked.body.error).toBe('PAYOUT_BLOCKED');
    expect(blocked.body.overrideId).toBe(overrideId);

    // Batch creation refuses the blocked creator's payout.
    const batchBlocked = await supertest(app.app).post('/api/admin/payouts/batch').set(bearer(tokens.finance)).send({ payoutIds: ['po_lina_1'] });
    expectStatus(batchBlocked, 409);
    expect(batchBlocked.body.invalid[0].code).toBe('PAYOUT_BLOCKED');

    // Revoke override -> hold -> release works.
    expectStatus(await supertest(app.app).delete(`/api/admin/overrides/${overrideId}`).set(bearer(tokens.superAdmin)), 200);
    const released = await supertest(app.app).post('/api/admin/payouts/po_lina_2/release').set(bearer(tokens.finance)).send({});
    expectStatus(released, 200);
    expect(released.body.payout.status).toBe('released');

    // Hold a payout and verify state transitions.
    const hold = await supertest(app.app).post('/api/admin/payouts/po_omar_1/hold').set(bearer(tokens.finance)).send({ reason: 'Sanctions screening' });
    expectStatus(hold, 200);
    expect(hold.body.payout.status).toBe('held');
    expectStatus(await supertest(app.app).post('/api/admin/payouts/po_omar_1/release').set(bearer(tokens.finance)).send({}), 200);

    // Build a batch from released payouts and pay it.
    const before = await trialBalance(app, tokens.finance);
    const payableBefore = before.rows.find((r) => r.account === '2000')!.balanceCents;
    const cashBefore = before.rows.find((r) => r.account === '1020')!.balanceCents;

    const batch = await supertest(app.app).post('/api/admin/payouts/batch').set(bearer(tokens.finance)).send({});
    expectStatus(batch, 201);
    expect(batch.body.batch.payoutCount).toBe(3);
    expect(batch.body.batch.totalCents).toBe(82000 + 54000 + 61000);

    const paid = await supertest(app.app).post(`/api/admin/payouts/batches/${batch.body.batch.id}/pay`).set(bearer(tokens.finance)).send({});
    expectStatus(paid, 200);
    expect(paid.body.batch.status).toBe('paid');
    expect(paid.body.payouts.every((p: { status: string }) => p.status === 'paid')).toBe(true);

    const after = await trialBalance(app, tokens.finance);
    expect(after.balanced).toBe(true);
    expect(payableBefore - after.rows.find((r) => r.account === '2000')!.balanceCents).toBe(197000);
    // 1020 is an asset account: crediting it on payout decreases its balance by 197000.
    expect(cashBefore - after.rows.find((r) => r.account === '1020')!.balanceCents).toBe(197000);
    // Paying twice is rejected.
    expectStatus(await supertest(app.app).post(`/api/admin/payouts/batches/${batch.body.batch.id}/pay`).set(bearer(tokens.finance)).send({}), 409);

    // Global payouts kill switch blocks new releases.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/creator_payouts').set(bearer(tokens.admin)).send({ enabled: false }), 200);
    // The kill-switch middleware fires before any payout state is touched.
    const flagBlocked = await supertest(app.app).post('/api/admin/payouts/po_omar_1/release').set(bearer(tokens.finance)).send({});
    expectStatus(flagBlocked, 423);
    app.store.payouts.push({ id: 'po_test_1', creatorId: 'u_lina', amountCents: 1000, status: 'pending', rail: 'bank', createdAt: new Date().toISOString() });
    const flagBlock = await supertest(app.app).post('/api/admin/payouts/po_test_1/release').set(bearer(tokens.finance)).send({});
    expectStatus(flagBlock, 423);
    expect(flagBlock.body.flag).toBe('creator_payouts');

    // Payouts for a creator with unapproved KYC are refused.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/creator_payouts').set(bearer(tokens.admin)).send({ enabled: true }), 200);
    app.store.payouts.push({ id: 'po_maya_1', creatorId: 'u_maya', amountCents: 5000, status: 'pending', rail: 'bank', createdAt: new Date().toISOString() });
    const kycBlocked = await supertest(app.app).post('/api/admin/payouts/po_maya_1/release').set(bearer(tokens.finance)).send({});
    expectStatus(kycBlocked, 409);
    expect(kycBlocked.body.error).toBe('KYC_NOT_APPROVED');
  });
});

describe('Review queue, tickets, exports, flags and audit trail', () => {
  it('moderates media through approve -> blur -> takedown with audit diffs', async () => {
    const review = await supertest(app.app).get('/api/admin/review').set(bearer(tokens.mod));
    expectStatus(review, 200);
    expect(review.body.media.some((m: { id: string }) => m.id === 'm_lina_5')).toBe(true);
    expect(review.body.counts.pending_review).toBe(2);

    const approve = await supertest(app.app).post('/api/admin/media/m_lina_5/moderate').set(bearer(tokens.mod)).send({ action: 'approve', note: 'Looks good' });
    expectStatus(approve, 200);
    expect(approve.body.media.status).toBe('approved');
    // Newly approved media becomes playable for Lina's subscribers.
    expectStatus(await supertest(app.app).post('/api/media/m_lina_5/playback').set(bearer(tokens.sara)).send({}), 200);

    const blur = await supertest(app.app).post('/api/admin/media/m_omar_3/moderate').set(bearer(tokens.mod)).send({ action: 'blur', note: 'Explicit thumbnail' });
    expectStatus(blur, 200);
    expect(blur.body.media.status).toBe('blurred');
    expect(app.store.media.find((m) => m.id === 'm_omar_3')?.moderatedBy).toBe('u_mod');

    const takedown = await supertest(app.app).post('/api/admin/media/m_omar_3/moderate').set(bearer(tokens.admin)).send({ action: 'takedown', note: 'Policy 4.2' });
    expectStatus(takedown, 200);

    const audit = await supertest(app.app).get('/api/admin/audit?action=media.moderate').set(bearer(tokens.admin));
    expectStatus(audit, 200);
    const entry = audit.body.entries.find((e: { targetId: string }) => e.targetId === 'm_omar_3');
    expect(entry).toBeTruthy();
    expect(entry.before.status).toBe('pending_review');
    expect(entry.after.status).toBe('blurred');
    expect(entry.actorRole).toBe('MODERATOR');

    const detail = await supertest(app.app).get(`/api/admin/audit/${entry.id}`).set(bearer(tokens.admin));
    expectStatus(detail, 200);
    expect(detail.body.entry.action).toBe('media.moderate');
  });

  it('resolves DMCA tickets and applies the linked takedown', async () => {
    // Re-approve m_lina_5 first, then resolve the DMCA ticket with takedown.
    expectStatus(await supertest(app.app).post('/api/admin/media/m_lina_5/moderate').set(bearer(tokens.mod)).send({ action: 'approve' }), 200);
    const resolved = await supertest(app.app).post('/api/admin/tickets/tkt_1/resolve').set(bearer(tokens.mod)).send({ resolution: 'Valid DMCA notice, content removed.', takedownTarget: true });
    expectStatus(resolved, 200);
    expect(resolved.body.ticket.status).toBe('resolved');
    expect(app.store.media.find((m) => m.id === 'm_lina_5')?.status).toBe('takedown');
    // Ticket already closed.
    expectStatus(await supertest(app.app).post('/api/admin/tickets/tkt_1/resolve').set(bearer(tokens.mod)).send({ resolution: 'Again' }), 409);
    // Finance cannot resolve tickets.
    expectStatus(await supertest(app.app).post('/api/admin/tickets/tkt_2/resolve').set(bearer(tokens.finance)).send({ resolution: 'Nope' }), 403);
  });

  it('toggles feature flags in real time and records before/after in the audit log', async () => {
    const toggle = await supertest(app.app).patch('/api/admin/flags/live_streaming').set(bearer(tokens.admin)).send({ enabled: false });
    expectStatus(toggle, 200);
    expect(toggle.body.flag.enabled).toBe(false);
    expect(toggle.body.flag.updatedBy).toBe('u_admin');

    const flags = await supertest(app.app).get('/api/flags');
    expect(flags.body.flags.find((f: { key: string }) => f.key === 'live_streaming').enabled).toBe(false);

    const audit = await supertest(app.app).get('/api/admin/audit?action=flag.toggle').set(bearer(tokens.admin));
    const entry = audit.body.entries.find((e: { targetId: string; actorId: string }) => e.targetId === 'live_streaming' && e.actorId === 'u_admin');
    expect(entry).toBeTruthy();
    expect(entry.before).toEqual({ enabled: true });
    expect(entry.after).toEqual({ enabled: false });

    // Unknown flag / invalid payload.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/nope').set(bearer(tokens.admin)).send({ enabled: false }), 404);
    expectStatus(await supertest(app.app).patch('/api/admin/flags/dms').set(bearer(tokens.admin)).send({ enabled: 'yes' }), 400);
    // Invalid flag key from the client cannot be used for prototype pollution.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/__proto__').set(bearer(tokens.admin)).send({ enabled: false }), 404);
  });

  it('exports ledger/payments as CSV or JSON and audits the export', async () => {
    const csv = await supertest(app.app).get('/api/admin/export?dataset=payments&format=csv').set(bearer(tokens.finance));
    expectStatus(csv, 200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('attachment; filename="shohra-payments-');
    expect(csv.text.split('\n')[0]).toBe('id,createdAt,userId,creatorId,kind,rail,amountCents,status,refundedCents,providerRef');
    expect(csv.text.split('\n').length).toBeGreaterThan(300);
    // No secrets leaked in exports.
    expect(csv.text).not.toContain('passwordHash');
    expect(csv.text).not.toContain('scrypt$');

    const json = await supertest(app.app).get('/api/admin/export?dataset=ledger&format=json').set(bearer(tokens.finance));
    expectStatus(json, 200);
    const rows = JSON.parse(json.text) as Array<{ entryId: string; debitCents: number; creditCents: number }>;
    expect(rows.length).toBeGreaterThan(100);
    const debit = rows.reduce((a, r) => a + Number(r.debitCents), 0);
    const credit = rows.reduce((a, r) => a + Number(r.creditCents), 0);
    expect(debit).toBe(credit);

    expectStatus(await supertest(app.app).get('/api/admin/export?dataset=nope').set(bearer(tokens.finance)), 400);
    expectStatus(await supertest(app.app).get('/api/admin/export?dataset=users').set(bearer(tokens.mod)), 403);
    // Export is audited.
    expect(app.store.auditLogs.some((a) => a.action === 'export.data' && (a.after as { format: string }).format === 'csv')).toBe(true);
  });

  it('reports system health, webhook logs and rate-limit hits', async () => {
    const sys = await supertest(app.app).get('/api/admin/system').set(bearer(tokens.admin));
    expectStatus(sys, 200);
    expect(sys.body.api.p95Ms).toBeGreaterThan(0);
    expect(sys.body.queue.status).toBe('connected');
    expect(sys.body.queue.depth).toBeGreaterThan(0);
    expect(sys.body.storage.usedBytes).toBeGreaterThan(0);
    expect(sys.body.webhooks.failed).toBe(2);
    expect(sys.body.webhooks.retries.length).toBeGreaterThan(0);
    expect(sys.body.api.rateLimitHits).toBe(37);
    expect(sys.body.ledger.balanced).toBe(true);
    expect(sys.body.process.node).toContain('v');

    // Trigger a 429 on login and confirm the counter climbs.
    for (let i = 0; i < 31; i++) {
      await supertest(app.app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password' });
    }
    const sys2 = await supertest(app.app).get('/api/admin/system').set(bearer(tokens.superAdmin));
    expect(sys2.body.api.rateLimitHits).toBeGreaterThan(37);
    expectStatus(await supertest(app.app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password' }), 429);
  });

  it('bans illegal state in the public auth-free admin surface', async () => {
    // Admin routes reject unknown methods and unknown ids cleanly.
    expectStatus(await supertest(app.app).get('/api/admin/users/does-not-exist').set(bearer(tokens.admin)), 404);
    expectStatus(await supertest(app.app).delete('/api/admin/users/u_sara').set(bearer(tokens.admin)), 404);
    expectStatus(await supertest(app.app).get('/api/nope'), 404);
    // Session listing hides nothing sensitive (no password hashes).
    const sessions = await supertest(app.app).get('/api/admin/sessions').set(bearer(tokens.admin));
    expectStatus(sessions, 200);
    expect(JSON.stringify(sessions.body)).not.toContain('passwordHash');
  });
});
