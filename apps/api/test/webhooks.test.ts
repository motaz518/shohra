import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { bearer, expectStatus, loginAll, makeApp, signedWebhook, signupVerified, TEST_SECRETS, trialBalance } from './helpers';
import type { AppBundle } from '../src/app';

let app: AppBundle;
let tokens: Awaited<ReturnType<typeof loginAll>>;

beforeEach(async () => {
  app = makeApp();
  tokens = await loginAll(app);
});
afterEach(() => app.close());

describe('Card webhooks — signatures, replay and idempotency', () => {
  it('rejects missing, malformed and badly signed webhooks', async () => {
    const body = { id: 'evt_sig_1', type: 'charge.succeeded', data: { paymentId: 'pay_x' } };
    const missing = await signedWebhook(app, 'cards', body, TEST_SECRETS.CARD_WEBHOOK_SECRET, { omit: true });
    expectStatus(missing, 401);
    expect(missing.body.reason).toBe('missing');

    const bad = await signedWebhook(app, 'cards', body, 'whsec_wrong_secret');
    expectStatus(bad, 401);
    expect(bad.body.reason).toBe('bad_signature');

    const malformed = await supertest(app.app)
      .post('/api/webhooks/cards')
      .set('Content-Type', 'application/json')
      .set('x-showhra-signature', 'garbage')
      .send(JSON.stringify(body));
    expectStatus(malformed, 401);
    expect(malformed.body.reason).toBe('malformed');

    // A signature made with the crypto secret must not verify on the card endpoint.
    const crossSecret = await signedWebhook(app, 'cards', body, TEST_SECRETS.CRYPTO_WEBHOOK_SECRET);
    expectStatus(crossSecret, 401);

    // None of the rejected calls reached the inbox.
    expect(app.store.webhookEvents.size).toBe(4); // 4 seeded events only
  });

  it('rejects replayed (stale) timestamps even with a valid signature', async () => {
    const session = await supertest(app.app).post('/api/checkout/session').set(bearer(tokens.sara)).set('Idempotency-Key', 'idem-replay').send({ purpose: 'subscription', creatorId: 'u_omar' });
    expectStatus(session, 201);
    const paymentId = session.body.payment.id as string;

    const staleTs = Math.floor(Date.now() / 1000) - 900; // 15 minutes old, tolerance is 300s
    const body = { id: 'evt_replay_old', type: 'charge.succeeded', data: { paymentId } };
    const replay = await signedWebhook(app, 'cards', body, TEST_SECRETS.CARD_WEBHOOK_SECRET, { t: staleTs });
    expectStatus(replay, 401);
    expect(replay.body.reason).toBe('stale_timestamp');
    expect(app.store.payments.find((p) => p.id === paymentId)?.status).toBe('pending');

    // A fresh signature for the same event succeeds.
    const fresh = await signedWebhook(app, 'cards', body, TEST_SECRETS.CARD_WEBHOOK_SECRET);
    expectStatus(fresh, 200);
    expect(fresh.body.status).toBe('processed');
    expect(app.store.payments.find((p) => p.id === paymentId)?.status).toBe('succeeded');
  });

  it('settles a pending payment exactly once, even with duplicate deliveries', async () => {
    const before = await trialBalance(app, tokens.finance);
    const revenueBefore = before.rows.find((r) => r.account === '4000')!.balanceCents;
    const journalBefore = app.store.journalEntries.length;

    // Checkout session (pending) with idempotency key.
    const s1 = await supertest(app.app).post('/api/checkout/session').set(bearer(tokens.sara)).set('Idempotency-Key', 'idem-sub-omar').send({ purpose: 'subscription', creatorId: 'u_omar' });
    expectStatus(s1, 201);
    const payment = s1.body.payment;
    expect(payment.status).toBe('pending');
    expect(payment.amountCents).toBe(1499);

    // Same idempotency key returns the same payment (no second pending charge).
    const s2 = await supertest(app.app).post('/api/checkout/session').set(bearer(tokens.sara)).set('Idempotency-Key', 'idem-sub-omar').send({ purpose: 'subscription', creatorId: 'u_omar' });
    expectStatus(s2, 200);
    expect(s2.body.idempotent).toBe(true);
    expect(s2.body.payment.id).toBe(payment.id);
    expect(app.store.payments.filter((p) => p.idempotencyKey === 'idem-sub-omar').length).toBe(1);

    // Payment is not fulfilled before the webhook arrives.
    expect(app.store.activeSubscription('u_sara', 'u_omar')).toBeUndefined();
    expectStatus(await supertest(app.app).post('/api/media/m_omar_1/playback').set(bearer(tokens.sara)).send({}), 403);

    // Deliver charge.succeeded.
    const evt = { id: 'evt_sub_omar_1', type: 'charge.succeeded', data: { paymentId: payment.id, providerRef: payment.providerRef } };
    const first = await signedWebhook(app, 'cards', evt, TEST_SECRETS.CARD_WEBHOOK_SECRET);
    expectStatus(first, 200);
    expect(first.body.status).toBe('processed');

    expect(app.store.payments.find((p) => p.id === payment.id)?.status).toBe('succeeded');
    expect(app.store.activeSubscription('u_sara', 'u_omar')).toBeTruthy();
    expectStatus(await supertest(app.app).post('/api/media/m_omar_1/playback').set(bearer(tokens.sara)).send({}), 200);

    // Revenue: platform fee = 20% of 1499 = 300 cents.
    const mid = await trialBalance(app, tokens.finance);
    expect(mid.rows.find((r) => r.account === '4000')!.balanceCents - revenueBefore).toBe(300);
    expect(mid.balanced).toBe(true);
    const journalAfterFirst = app.store.journalEntries.length;
    expect(journalAfterFirst).toBe(journalBefore + 1);

    // Exact replay: acknowledged as duplicate, zero side effects.
    const dup = await signedWebhook(app, 'cards', evt, TEST_SECRETS.CARD_WEBHOOK_SECRET);
    expectStatus(dup, 200);
    expect(dup.body.duplicate).toBe(true);
    expect(app.store.journalEntries.length).toBe(journalAfterFirst);

    // Replay from a different event id: handler sees the payment is already settled -> ignored.
    const otherEvent = await signedWebhook(app, 'cards', { id: 'evt_sub_omar_2', type: 'charge.succeeded', data: { paymentId: payment.id } }, TEST_SECRETS.CARD_WEBHOOK_SECRET);
    expectStatus(otherEvent, 200);
    expect(otherEvent.body.status).toBe('ignored');
    expect(app.store.journalEntries.length).toBe(journalAfterFirst);
    expect(app.store.subscriptions.filter((s) => s.creatorId === 'u_omar' && s.subscriberId === 'u_sara').length).toBe(1);

    const final = await trialBalance(app, tokens.finance);
    expect(final.rows.find((r) => r.account === '4000')!.balanceCents - revenueBefore).toBe(300);
    expect(final.balanced).toBe(true);
    expect(final.totalDebitCents).toBe(final.totalCreditCents);
  });

  it('records handler failures, lets the provider retry the same event id, and supports manual retry', async () => {
    const body = { id: 'evt_missing_payment', type: 'charge.succeeded', data: { paymentId: 'pay_does_not_exist' } };
    const first = await signedWebhook(app, 'cards', body, TEST_SECRETS.CARD_WEBHOOK_SECRET);
    expectStatus(first, 500);
    expect(first.body.error).toBe('HANDLER_FAILED');
    const record = app.store.webhookEvents.get('cards:evt_missing_payment');
    expect(record?.status).toBe('failed');
    expect(record?.attempts).toBe(1);
    expect(app.store.webhookRetries.some((r) => r.eventId === 'evt_missing_payment' && r.status === 'failed')).toBe(true);
    expect((await supertest(app.app).get('/api/admin/system').set(bearer(tokens.admin))).body.webhooks.failed).toBe(3);

    // Same event id again is treated as a provider retry (not a duplicate ack).
    const second = await signedWebhook(app, 'cards', body, TEST_SECRETS.CARD_WEBHOOK_SECRET);
    expectStatus(second, 500);
    expect(app.store.webhookEvents.get('cards:evt_missing_payment')?.attempts).toBe(2);

    // Manual retry from the ops console marks it processed.
    const retry = await supertest(app.app).post('/api/admin/webhooks/cards/evt_missing_payment/retry').set(bearer(tokens.admin)).send({});
    expectStatus(retry, 200);
    expect(retry.body.event.status).toBe('processed');
    expectStatus(await supertest(app.app).post('/api/admin/webhooks/cards/evt_missing_payment/retry').set(bearer(tokens.admin)).send({}), 409);
    // Subscribers cannot trigger retries.
    expectStatus(await supertest(app.app).post('/api/admin/webhooks/cards/evt_missing_payment/retry').set(bearer(tokens.sara)).send({}), 403);
  });

  it('posts chargebacks to the ledger without double counting', async () => {
    const topup = await supertest(app.app).post('/api/checkout/session').set(bearer(tokens.sara)).send({ purpose: 'wallet_topup', amountCents: 2000 });
    expectStatus(topup, 201);
    const paymentId = topup.body.payment.id as string;
    expectStatus(await signedWebhook(app, 'cards', { id: 'evt_topup_ok', type: 'charge.succeeded', data: { paymentId } }, TEST_SECRETS.CARD_WEBHOOK_SECRET), 200);
    expect(app.store.userById('u_sara')!.walletCents).toBe(4500);

    const before = await trialBalance(app, tokens.finance);
    const chargebackBefore = before.rows.find((r) => r.account === '5010')!.balanceCents;

    const dispute = await signedWebhook(app, 'cards', { id: 'evt_dispute_1', type: 'charge.dispute.created', data: { paymentId } }, TEST_SECRETS.CARD_WEBHOOK_SECRET);
    expectStatus(dispute, 200);
    expect(dispute.body.status).toBe('processed');
    expect(app.store.payments.find((p) => p.id === paymentId)?.status).toBe('disputed');

    const mid = await trialBalance(app, tokens.finance);
    expect(mid.rows.find((r) => r.account === '5010')!.balanceCents - chargebackBefore).toBe(2000);
    expect(mid.balanced).toBe(true);

    // Different event id for the same dispute -> ignored, no second chargeback.
    const dup = await signedWebhook(app, 'cards', { id: 'evt_dispute_2', type: 'charge.dispute.created', data: { paymentId } }, TEST_SECRETS.CARD_WEBHOOK_SECRET);
    expectStatus(dup, 200);
    expect(dup.body.status).toBe('ignored');
    const after = await trialBalance(app, tokens.finance);
    expect(after.rows.find((r) => r.account === '5010')!.balanceCents - chargebackBefore).toBe(2000);
  });

  it('refunds through the ledger and reverses entitlements', async () => {
    const before = await trialBalance(app, tokens.finance);
    const payableBefore = before.rows.find((r) => r.account === '2000')!.balanceCents;
    const revenueBefore = before.rows.find((r) => r.account === '4000')!.balanceCents;

    // Refund Sara's seeded subscription payment (999 cents, card).
    const refund = await supertest(app.app).post('/api/admin/payments/pay_seed_sara/refund').set(bearer(tokens.finance)).send({});
    expectStatus(refund, 200);
    expect(refund.body.payment.status).toBe('refunded');
    expect(refund.body.payment.refundedCents).toBe(999);

    // Reversals: creator share 999 - 59 (processor) - 200 (platform) = 740; platform 200; fee loss 59.
    const after = await trialBalance(app, tokens.finance);
    expect(after.balanced).toBe(true);
    expect(payableBefore - after.rows.find((r) => r.account === '2000')!.balanceCents).toBe(740);
    expect(revenueBefore - after.rows.find((r) => r.account === '4000')!.balanceCents).toBe(200);

    // Subscription canceled and playback denied.
    expect(app.store.subscriptions.find((s) => s.id === 'sub_sara_lina')?.status).toBe('canceled');
    const denied = await supertest(app.app).post('/api/media/m_lina_1/playback').set(bearer(tokens.sara)).send({});
    expectStatus(denied, 403);

    // Refunding again is rejected.
    const again = await supertest(app.app).post('/api/admin/payments/pay_seed_sara/refund').set(bearer(tokens.finance)).send({});
    expectStatus(again, 409);
    // Invalid amount rejected.
    const other = await supertest(app.app).post('/api/admin/payments/pay_00003/refund').set(bearer(tokens.finance)).send({ amountCents: 999999 });
    expectStatus(other, 400);
  });
});

describe('Crypto invoice state machine', () => {
  const invoiceFor = async (token: string, body: Record<string, unknown>) => {
    const res = await supertest(app.app).post('/api/crypto/invoices').set(bearer(token)).send(body);
    expectStatus(res, 201);
    return res.body.invoice as { id: string; paymentId: string; amountCents: number; status: string; amountCrypto: number; network: string; address: string };
  };
  const cryptoEvent = (id: string, type: string, data: Record<string, unknown>) =>
    signedWebhook(app, 'crypto', { id, type, data }, TEST_SECRETS.CRYPTO_WEBHOOK_SECRET);

  it('moves pending -> confirming -> settled exactly once and fulfils the purchase', async () => {
    const sara = tokens.sara;
    const saraPayoutBefore = app.store.userById('u_sara')!.walletCents;
    const invoice = await invoiceFor(sara, { purpose: 'wallet_topup', amountCents: 2000, network: 'USDT_TRC20' });
    expect(invoice.status).toBe('pending');
    expect(invoice.network).toBe('USDT_TRC20');
    expect(invoice.address).toMatch(/^T/);
    expect(invoice.amountCrypto).toBe(20);
    expect(app.store.payments.find((p) => p.id === invoice.paymentId)?.status).toBe('pending');

    const before = await trialBalance(app, tokens.finance);
    const cryptoCashBefore = before.rows.find((r) => r.account === '1010')!.balanceCents;

    // 1 confirmation, full amount -> confirming, not yet credited.
    const c1 = await cryptoEvent('evt_inv_1', 'invoice.confirming', { invoiceId: invoice.id, txHash: '0xabc123', confirmations: 1, receivedCents: 2000 });
    expectStatus(c1, 200);
    expect(c1.body.status).toBe('processed');
    let inv = app.store.cryptoInvoices.find((i) => i.id === invoice.id)!;
    expect(inv.status).toBe('confirming');
    expect(inv.confirmations).toBe(1);
    expect(app.store.userById('u_sara')!.walletCents).toBe(saraPayoutBefore);

    // 2 confirmations -> still confirming.
    expectStatus(await cryptoEvent('evt_inv_2', 'invoice.confirming', { invoiceId: invoice.id, confirmations: 2 }), 200);
    inv = app.store.cryptoInvoices.find((i) => i.id === invoice.id)!;
    expect(inv.status).toBe('confirming');

    // 3 confirmations (required) -> settled, wallet credited once.
    const c3 = await cryptoEvent('evt_inv_3', 'invoice.confirming', { invoiceId: invoice.id, confirmations: 3 });
    expectStatus(c3, 200);
    inv = app.store.cryptoInvoices.find((i) => i.id === invoice.id)!;
    expect(inv.status).toBe('settled');
    expect(inv.settledAt).toBeTruthy();
    expect(app.store.payments.find((p) => p.id === invoice.paymentId)?.status).toBe('succeeded');
    expect(app.store.userById('u_sara')!.walletCents).toBe(saraPayoutBefore + 2000);

    const after = await trialBalance(app, tokens.finance);
    expect(after.rows.find((r) => r.account === '1010')!.balanceCents - cryptoCashBefore).toBe(2000);
    expect(after.balanced).toBe(true);
    const journalCount = app.store.journalEntries.length;

    // Duplicate settlement events never double credit.
    for (const [id, type] of [['evt_inv_3', 'invoice.confirming'], ['evt_inv_4', 'invoice.settled'], ['evt_inv_5', 'invoice.settled']] as const) {
      const res = await cryptoEvent(id, type, { invoiceId: invoice.id, confirmations: 5, receivedCents: 2000 });
      expect(res.status).toBe(200);
      expect(res.body.duplicate === true || res.body.status === 'ignored').toBe(true);
    }
    expect(app.store.userById('u_sara')!.walletCents).toBe(saraPayoutBefore + 2000);
    expect(app.store.journalEntries.length).toBe(journalCount);
    const end = await trialBalance(app, tokens.finance);
    expect(end.rows.find((r) => r.account === '1010')!.balanceCents - cryptoCashBefore).toBe(2000);
  });

  it('settles a crypto subscription and grants access only after finality', async () => {
    // Use a fresh user so no existing subscription interferes.
    const fresh = await signupVerified(app, { email: 'crypto@example.com', name: 'Crypto Buyer', password: 'password123' });
    const token = fresh.body.token as string;
    const invoice = await invoiceFor(token, { purpose: 'subscription', creatorId: 'u_omar', network: 'ETH' });
    expect(invoice.amountCents).toBe(1499);
    expect(invoice.amountCrypto).toBeGreaterThan(0);

    // Not entitled before settlement.
    expectStatus(await supertest(app.app).post('/api/media/m_omar_1/playback').set(bearer(token)).send({}), 403);

    const settled = await cryptoEvent('evt_sub_inv_1', 'invoice.settled', { invoiceId: invoice.id, txHash: '0xdeadbeef', confirmations: 12, receivedCents: 1499 });
    expectStatus(settled, 200);
    expect(app.store.cryptoInvoices.find((i) => i.id === invoice.id)?.status).toBe('settled');
    expect(app.store.payments.find((p) => p.id === invoice.paymentId)?.status).toBe('succeeded');
    expectStatus(await supertest(app.app).post('/api/media/m_omar_1/playback').set(bearer(token)).send({}), 200);

    // Invoice polling endpoint is owner-only and hides other users' invoices.
    expectStatus(await supertest(app.app).get(`/api/crypto/invoices/${invoice.id}`).set(bearer(token)), 200);
    expectStatus(await supertest(app.app).get(`/api/crypto/invoices/${invoice.id}`).set(bearer(tokens.sara)), 403);
    expectStatus(await supertest(app.app).get(`/api/crypto/invoices/${invoice.id}`).set(bearer(tokens.finance)), 200);
  });

  it('handles underpayment, expiry and late settlement without crediting', async () => {
    const fresh = await signupVerified(app, { email: 'crypto2@example.com', name: 'Second Buyer', password: 'password123' });
    const token = fresh.body.token as string;

    // Underpaid after required confirmations.
    const under = await invoiceFor(token, { purpose: 'wallet_topup', amountCents: 5000, network: 'BTC' });
    const u1 = await cryptoEvent('evt_under_1', 'invoice.confirming', { invoiceId: under.id, txHash: 'btc_tx_1', confirmations: 1, receivedCents: 2500 });
    expectStatus(u1, 200);
    expect(app.store.cryptoInvoices.find((i) => i.id === under.id)?.status).toBe('confirming');
    const u2 = await cryptoEvent('evt_under_2', 'invoice.confirming', { invoiceId: under.id, confirmations: 3 });
    expectStatus(u2, 200);
    expect(app.store.cryptoInvoices.find((i) => i.id === under.id)?.status).toBe('underpaid');
    expect(app.store.payments.find((p) => p.id === under.paymentId)?.status).toBe('pending');
    // Late full payment cannot resurrect an underpaid invoice.
    const late = await cryptoEvent('evt_under_3', 'invoice.settled', { invoiceId: under.id, confirmations: 6, receivedCents: 5000 });
    expectStatus(late, 200);
    expect(late.body.status).toBe('ignored');
    expect(app.store.cryptoInvoices.find((i) => i.id === under.id)?.status).toBe('underpaid');
    expect(app.store.payments.find((p) => p.id === under.paymentId)?.status).toBe('pending');

    // Expired invoice: explicit expiry event, then settlement event ignored.
    const exp = await invoiceFor(token, { purpose: 'wallet_topup', amountCents: 1000, network: 'USDT_POLYGON' });
    const expired = await cryptoEvent('evt_exp_1', 'invoice.expired', { invoiceId: exp.id });
    expectStatus(expired, 200);
    expect(expired.body.status).toBe('processed');
    expect(app.store.cryptoInvoices.find((i) => i.id === exp.id)?.status).toBe('expired');
    const lateSettle = await cryptoEvent('evt_exp_2', 'invoice.settled', { invoiceId: exp.id, confirmations: 9, receivedCents: 1000 });
    expectStatus(lateSettle, 200);
    expect(lateSettle.body.status).toBe('ignored');
    expect(app.store.payments.find((p) => p.id === exp.paymentId)?.status).toBe('pending');

    // Unknown invoice -> handler failure (visible in ops, retryable).
    const unknown = await cryptoEvent('evt_unknown_1', 'invoice.settled', { invoiceId: 'inv_nope' });
    expectStatus(unknown, 500);
    expect(app.store.webhookEvents.get('crypto:evt_unknown_1')?.status).toBe('failed');

    // Kill switch on crypto payments blocks new invoices.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/crypto_payments').set(bearer(tokens.admin)).send({ enabled: false }), 200);
    const blocked = await supertest(app.app).post('/api/crypto/invoices').set(bearer(token)).send({ purpose: 'wallet_topup', amountCents: 1000, network: 'BTC' });
    expectStatus(blocked, 423);
    expect(blocked.body.flag).toBe('crypto_payments');
  });
});

describe('Live media-server webhooks', () => {
  it('verifies signatures and turns stream end into an automatic vault recording', async () => {
    // Start a room as Lina (existing seeded live room would conflict, so end it first via creator route).
    expectStatus(await supertest(app.app).post('/api/creator/live/room_lina_live/end').set(bearer(tokens.lina)).send({}), 200);
    const start = await supertest(app.app).post('/api/creator/live').set(bearer(tokens.lina)).send({ title: 'Media server test', access: 'subscribers' });
    expectStatus(start, 201);
    const roomId = start.body.room.id as string;

    // Bad signature rejected.
    const bad = await signedWebhook(app, 'live', { id: 'evt_live_bad', type: 'stream.end', data: { roomId } }, 'whsec_wrong');
    expectStatus(bad, 401);
    expect(app.store.liveRooms.find((r) => r.id === roomId)?.status).toBe('live');

    // stream.end -> ended + recording to vault.
    const end = await signedWebhook(app, 'live', { id: 'evt_live_end_1', type: 'stream.end', data: { roomId } }, TEST_SECRETS.LIVE_WEBHOOK_SECRET);
    expectStatus(end, 200);
    expect(end.body.status).toBe('processed');
    const room = app.store.liveRooms.find((r) => r.id === roomId)!;
    expect(room.status).toBe('ended');
    expect(room.recordingMediaId).toBeTruthy();
    const rec = app.store.media.find((m) => m.id === room.recordingMediaId)!;
    expect(rec.kind).toBe('live_recording');
    expect(rec.inVault).toBe(true);
    expect(rec.status).toBe('approved');
    expect(rec.storageKey).toContain('private/live-vault');

    // Subscriber of Lina can play the replay; outsider cannot.
    expectStatus(await supertest(app.app).post(`/api/media/${rec.id}/playback`).set(bearer(tokens.sara)).send({}), 200);
    expectStatus(await supertest(app.app).post(`/api/media/${rec.id}/playback`).set(bearer(tokens.omar)).send({}), 403);

    // Duplicate end event is acknowledged as duplicate.
    const dup = await signedWebhook(app, 'live', { id: 'evt_live_end_1', type: 'stream.end', data: { roomId } }, TEST_SECRETS.LIVE_WEBHOOK_SECRET);
    expectStatus(dup, 200);
    expect(dup.body.duplicate).toBe(true);
  });
});
