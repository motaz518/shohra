import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';
import { bearer, expectStatus, login, loginAll, makeApp, signupVerified, trialBalance } from './helpers';
import type { AppBundle } from '../src/app';

let app: AppBundle;
let tokens: Awaited<ReturnType<typeof loginAll>>;

beforeEach(async () => {
  app = makeApp();
  tokens = await loginAll(app);
});
afterEach(() => app.close());

const play = (mediaId: string, token: string) =>
  supertest(app.app).post(`/api/media/${mediaId}/playback`).set(bearer(token)).send({});

describe('Encrypted media entitlements', () => {
  it('never exposes private storage keys or raw media URLs', async () => {
    const list = await supertest(app.app).get('/api/media').set(bearer(tokens.sara));
    expectStatus(list, 200);
    const raw = JSON.stringify(list.body);
    expect(raw).not.toContain('private/media');
    expect(raw).not.toContain('storageKey');
    expect(raw).not.toContain('cdn.shohra.example');

    const detail = await supertest(app.app).get('/api/media/m_lina_1').set(bearer(tokens.sara));
    expectStatus(detail, 200);
    expect(detail.body.storageKey).toBeUndefined();

    // Moderators may inspect the storage key for review.
    const modView = await supertest(app.app).get('/api/media/m_lina_1').set(bearer(tokens.mod));
    expectStatus(modView, 200);
    expect(modView.body.storageKey).toMatch(/^private\/media\//);

    // Removed and unreviewed media are hidden from the public catalogue.
    expectStatus(await supertest(app.app).get('/api/media/m_omar_4'), 404);
    expectStatus(await supertest(app.app).get('/api/media/m_lina_5').set(bearer(tokens.sara)), 404);
    expectStatus(await supertest(app.app).get('/api/media/m_lina_5').set(bearer(tokens.lina)), 200);
  });

  it('blocks unpaid subscribers and cross-creator playback', async () => {
    // Sara subscribes to Lina only.
    const ok = await play('m_lina_1', tokens.sara);
    expectStatus(ok, 200);
    expect(ok.body.watermark.viewerId).toBe('u_sara');
    expect(ok.body.watermark.traceCode).toMatch(/^WMT-[0-9A-F]{10}$/);
    expect(ok.body.manifestUrl).toContain('/api/playback/manifest/m_lina_1?token=');
    expect(ok.headers['cache-control']).toContain('no-store');

    // Not subscribed to Omar -> denied with actionable requirement.
    const denied = await play('m_omar_1', tokens.sara);
    expectStatus(denied, 403);
    expect(denied.body.error).toBe('ENTITLEMENT_REQUIRED');
    expect(denied.body.requires).toBe('subscription');
    // Denial must not issue any token or trace.
    expect(denied.body.manifestUrl).toBeUndefined();

    // A fresh signup with no subscriptions cannot play subscriber-only or PPV media.
    const fresh = await signupVerified(app, { email: 'fresh@example.com', name: 'Fresh User', password: 'password123' });
    expectStatus(fresh, 201);
    const freshToken = fresh.body.token as string;
    const freshDenied = await play('m_lina_1', freshToken);
    expectStatus(freshDenied, 403);
    expect(freshDenied.body.error).toBe('ENTITLEMENT_REQUIRED');

    // Free media plays for everyone signed in.
    expectStatus(await play('m_lina_4', freshToken), 200);

    // Guests cannot request playback at all.
    expectStatus(await supertest(app.app).post('/api/media/m_lina_4/playback').send({}), 401);
  });

  it('issues watermarked manifests and re-checks entitlement on every manifest/segment request', async () => {
    const issue = await play('m_lina_1', tokens.sara);
    expectStatus(issue, 200);
    const token = new URL(issue.body.manifestUrl, 'http://x').searchParams.get('token')!;
    const traceCode = issue.body.watermark.traceCode as string;

    const manifest = await supertest(app.app).get(`/api/playback/manifest/m_lina_1?token=${encodeURIComponent(token)}`);
    expectStatus(manifest, 200);
    expect(manifest.headers['content-type']).toContain('mpegurl');
    expect(manifest.text).toContain('#EXTM3U');
    expect(manifest.text).toContain(`VIEWER=u_sara`);
    expect(manifest.text).toContain(`TRACE=${traceCode}`);
    expect(manifest.text).toContain('/api/playback/segment/m_lina_1/0?token=');

    const segment = await supertest(app.app).get(`/api/playback/segment/m_lina_1/0?token=${encodeURIComponent(token)}`);
    expectStatus(segment, 200);
    expect(segment.text).toContain('viewer=u_sara');
    expect(segment.text).toContain(`trace=${traceCode}`);

    // Tampered token is rejected.
    const tampered = token.slice(0, -2) + (token.endsWith('aa') ? 'bb' : 'aa');
    expectStatus(await supertest(app.app).get(`/api/playback/manifest/m_lina_1?token=${encodeURIComponent(tampered)}`), 401);

    // A token for one media item cannot be replayed against another.
    const cross = await supertest(app.app).get(`/api/playback/manifest/m_lina_2?token=${encodeURIComponent(token)}`);
    expectStatus(cross, 403);
    expect(cross.body.error).toBe('TOKEN_MISMATCH');

    // Missing token.
    expectStatus(await supertest(app.app).get('/api/playback/manifest/m_lina_1'), 401);

    // The dynamic watermark trace is recorded for leak investigation.
    const traces = await supertest(app.app).get('/api/admin/watermark-traces?mediaId=m_lina_1').set(bearer(tokens.mod));
    expectStatus(traces, 200);
    const trace = traces.body.traces.find((t: { code: string }) => t.code === traceCode);
    expect(trace).toBeTruthy();
    expect(trace.viewerName).toBe('Sara Khalid');

    // Owner preview of unpublished media works and is watermarked too.
    const preview = await play('m_lina_5', tokens.lina);
    expectStatus(preview, 200);
    expect(preview.body.entitlement).toBe('owner');
  });

  it('requires PPV unlock and debits the wallet through the ledger', async () => {
    const before = await trialBalance(app, tokens.finance);
    const walletBefore = before.rows.find((r) => r.account === '2020')!.balanceCents;

    // PPV media is locked first.
    const locked = await play('m_lina_3', tokens.sara);
    expectStatus(locked, 403);
    expect(locked.body.requires).toBe('ppv');

    // Unlock with wallet balance ($25.00 -> $20.01 after $4.99).
    const unlock = await supertest(app.app).post('/api/checkout/ppv/m_lina_3').set(bearer(tokens.sara)).send({ rail: 'wallet' });
    expectStatus(unlock, 201);
    expect(unlock.body.payment.status).toBe('succeeded');
    expect(unlock.body.balanceCents).toBe(2500 - 499);

    // Second attempt is rejected (no double charge).
    const again = await supertest(app.app).post('/api/checkout/ppv/m_lina_3').set(bearer(tokens.sara)).send({ rail: 'wallet' });
    expectStatus(again, 409);
    expect(again.body.error).toBe('ALREADY_ENTITLED');

    // Playback now succeeds.
    const played = await play('m_lina_3', tokens.sara);
    expectStatus(played, 200);
    expect(played.body.entitlement).toBe('ppv');

    // Ledger stays balanced and wallet liability decreased by exactly 499.
    const after = await trialBalance(app, tokens.finance);
    expect(after.balanced).toBe(true);
    expect(after.totalDebitCents).toBe(after.totalCreditCents);
    const walletAfter = after.rows.find((r) => r.account === '2020')!.balanceCents;
    expect(walletBefore - walletAfter).toBe(499);

    // Insufficient wallet balance.
    const creator = await signupVerified(app, { email: 'broke@example.com', name: 'Broke User', password: 'password123' });
    const brokeToken = creator.body.token as string;
    const broke = await supertest(app.app).post('/api/checkout/ppv/m_omar_2').set(bearer(brokeToken)).send({ rail: 'wallet' });
    expectStatus(broke, 402);
    expect(broke.body.error).toBe('INSUFFICIENT_WALLET');
  });

  it('revokes playback when media is taken down after a token was issued', async () => {
    const issue = await play('m_lina_1', tokens.sara);
    expectStatus(issue, 200);
    const token = new URL(issue.body.manifestUrl, 'http://x').searchParams.get('token')!;
    expectStatus(await supertest(app.app).get(`/api/playback/manifest/m_lina_1?token=${encodeURIComponent(token)}`), 200);

    // Moderator takes the media down.
    const takedown = await supertest(app.app).post('/api/admin/media/m_lina_1/moderate').set(bearer(tokens.mod)).send({ action: 'takedown', note: 'DMCA-2044' });
    expectStatus(takedown, 200);
    expect(takedown.body.media.status).toBe('takedown');

    // Every outstanding token and trace is dead immediately.
    const manifest = await supertest(app.app).get(`/api/playback/manifest/m_lina_1?token=${encodeURIComponent(token)}`);
    expectStatus(manifest, 410);
    expect(manifest.body.error).toBe('MEDIA_REMOVED');
    const segment = await supertest(app.app).get(`/api/playback/segment/m_lina_1/0?token=${encodeURIComponent(token)}`);
    expectStatus(segment, 410);
    expect(app.store.watermarkTraces.filter((t) => t.mediaId === 'm_lina_1' && !t.revokedAt).length).toBe(0);

    // New playback requests are refused too.
    expectStatus(await play('m_lina_1', tokens.sara), 410);
    // Even the owner cannot play removed content.
    expectStatus(await play('m_lina_1', tokens.lina), 410);
    // And the catalogue no longer lists it.
    const list = await supertest(app.app).get('/api/media').set(bearer(tokens.sara));
    expect(list.body.media.some((m: { id: string }) => m.id === 'm_lina_1')).toBe(false);
  });

  it('honours kill switches for PPV unlocks and card checkout in real time', async () => {
    const fresh = await signupVerified(app, { email: 'sw@example.com', name: 'Switch User', password: 'password123' });
    const token = fresh.body.token as string;

    // Disable PPV unlocks.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/ppv_unlocks').set(bearer(tokens.admin)).send({ enabled: false }), 200);
    const ppv = await supertest(app.app).post('/api/checkout/ppv/m_omar_2').set(bearer(token)).send({ rail: 'card' });
    expectStatus(ppv, 423);
    expect(ppv.body.flag).toBe('ppv_unlocks');
    const ppvSession = await supertest(app.app).post('/api/checkout/session').set(bearer(token)).send({ purpose: 'ppv', mediaId: 'm_omar_2' });
    expectStatus(ppvSession, 423);

    // Existing entitlements keep working (Sara already unlocked m_lina_3 earlier in another flow is not guaranteed here, so use seeded PPV buyer).
    const seededBuyer = app.store.entitlements.find((e) => e.kind === 'ppv' && e.mediaId === 'm_omar_2')!;
    expect(seededBuyer).toBeTruthy();

    // Disable card checkout: instant subscription and top-ups are blocked, wallet rail still works for a subscriber who has balance.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/ppv_unlocks').set(bearer(tokens.admin)).send({ enabled: true }), 200);
    expectStatus(await supertest(app.app).patch('/api/admin/flags/card_checkout').set(bearer(tokens.admin)).send({ enabled: false }), 200);
    const sub = await supertest(app.app).post('/api/checkout/subscription').set(bearer(token)).send({ creatorId: 'u_lina' });
    expectStatus(sub, 423);
    expect(sub.body.flag).toBe('card_checkout');
    const topup = await supertest(app.app).post('/api/checkout/wallet/topup').set(bearer(token)).send({ amountCents: 1000 });
    expectStatus(topup, 423);
    // PPV still works via wallet for Sara (not card gated).
    expectStatus(await supertest(app.app).post('/api/checkout/ppv/m_omar_2').set(bearer(tokens.sara)).send({ rail: 'wallet' }), 201);

    // Disable DMs.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/dms').set(bearer(tokens.admin)).send({ enabled: false }), 200);
    const dm = await supertest(app.app).get('/api/me/dm/threads').set(bearer(tokens.sara));
    expectStatus(dm, 423);
    expect(dm.body.flag).toBe('dms');
  });
});

describe('Live stream gating, chat and auto-cut', () => {
  it('gates live manifests by subscription and kills playback instantly when a stream is cut', async () => {
    // Sara is subscribed to Lina -> heartbeat succeeds.
    const hb = await supertest(app.app).post('/api/live/room_lina_live/heartbeat').set(bearer(tokens.sara)).send({});
    expectStatus(hb, 200);
    expect(hb.body.viewers).toBeGreaterThanOrEqual(319);
    const token = new URL(hb.body.manifestUrl, 'http://x').searchParams.get('token')!;

    const manifest = await supertest(app.app).get(`/api/playback/live/room_lina_live?token=${encodeURIComponent(token)}`);
    expectStatus(manifest, 200);
    expect(manifest.text).toContain('#EXTM3U');
    expect(manifest.text).toContain('VIEWER=u_sara');

    // Non-subscriber is refused at heartbeat and cannot forge a token.
    const fresh = await signupVerified(app, { email: 'live@example.com', name: 'Live User', password: 'password123' });
    const freshToken = fresh.body.token as string;
    const denied = await supertest(app.app).post('/api/live/room_lina_live/heartbeat').set(bearer(freshToken)).send({});
    expectStatus(denied, 403);
    expect(denied.body.error).toBe('ENTITLEMENT_REQUIRED');
    expectStatus(await supertest(app.app).get(`/api/playback/live/room_lina_live?token=${encodeURIComponent(freshToken)}`), 401);

    // Moderator kills the stream: existing token + heartbeat fail immediately.
    const kill = await supertest(app.app).post('/api/admin/live/room_lina_live/kill').set(bearer(tokens.mod)).send({ reason: 'Policy violation on stream' });
    expectStatus(kill, 200);
    expect(kill.body.room.status).toBe('killed');
    const afterManifest = await supertest(app.app).get(`/api/playback/live/room_lina_live?token=${encodeURIComponent(token)}`);
    expectStatus(afterManifest, 410);
    expect(afterManifest.body.error).toBe('LIVE_KILLED');
    const afterHb = await supertest(app.app).post('/api/live/room_lina_live/heartbeat').set(bearer(tokens.sara)).send({});
    expectStatus(afterHb, 410);
    // Audit recorded with actor + reason.
    const audit = app.store.auditLogs.find((a) => a.action === 'live.kill' && a.targetId === 'room_lina_live');
    expect(audit?.actorId).toBe('u_mod');
    expect((audit?.after as { reason: string }).reason).toBe('Policy violation on stream');
  });

  it('moderates chat with slow mode, shadow bans and instant auto-cut on policy triggers', async () => {
    // Close the seeded room so Lina can start a fresh one.
    expectStatus(await supertest(app.app).post('/api/creator/live/room_lina_live/end').set(bearer(tokens.lina)).send({}), 200);
    // Start a new live room as Lina (KYC approved).
    const start = await supertest(app.app).post('/api/creator/live').set(bearer(tokens.lina)).send({ title: 'Late night studio', access: 'subscribers', slowModeSec: 20 });
    expectStatus(start, 201);
    const roomId = start.body.room.id as string;
    expect(start.body.ingest.whipUrl).toContain(roomId);
    expect(start.body.ingest.streamKey).toMatch(/^sk_live_/);

    // One creator live room at a time.
    expectStatus(await supertest(app.app).post('/api/creator/live').set(bearer(tokens.lina)).send({ title: 'Second room' }), 409);

    // Subscriber can chat once; slow mode blocks the second message.
    expectStatus(await supertest(app.app).post(`/api/live/${roomId}/chat`).set(bearer(tokens.sara)).send({ body: 'Hello from Riyadh!' }), 201);
    const slow = await supertest(app.app).post(`/api/live/${roomId}/chat`).set(bearer(tokens.sara)).send({ body: 'Second message' });
    expectStatus(slow, 429);
    expect(slow.body.error).toBe('SLOW_MODE');

    // Non-subscriber cannot chat.
    const fresh = await signupVerified(app, { email: 'chat@example.com', name: 'Chat User', password: 'password123' });
    expectStatus(await supertest(app.app).post(`/api/live/${roomId}/chat`).set(bearer(fresh.body.token)).send({ body: 'Let me in' }), 403);

    // Shadow-restricted user's message is stored but hidden from everyone else.
    app.store.subscriptions.push({ id: 'sub_shadow_lina', creatorId: 'u_lina', subscriberId: 'u_shadow', priceCents: 999, rail: 'card', status: 'active', startedAt: new Date().toISOString(), currentPeriodEnd: new Date(Date.now() + 86400000).toISOString() });
    const shadowMsg = await supertest(app.app).post(`/api/live/${roomId}/chat`).set(bearer(tokens.shadow)).send({ body: 'Buy followers cheap' });
    expectStatus(shadowMsg, 201);
    expect(shadowMsg.body.message.shadowed).toBe(true);
    const asSara = await supertest(app.app).get(`/api/live/${roomId}/chat`).set(bearer(tokens.sara));
    expect(asSara.body.messages.some((m: { body: string }) => m.body === 'Buy followers cheap')).toBe(false);
    const asHost = await supertest(app.app).get(`/api/live/${roomId}/chat`).set(bearer(tokens.lina));
    expect(asHost.body.messages.some((m: { body: string }) => m.body === 'Buy followers cheap')).toBe(true);

    // Host removes an abusive message.
    const hostMsg = await supertest(app.app).post(`/api/live/${roomId}/chat`).set(bearer(tokens.lina)).send({ body: 'Welcome everyone' });
    expect(hostMsg.status).toBe(201);
    expectStatus(await supertest(app.app).delete(`/api/live/${roomId}/chat/${hostMsg.body.message.id}`).set(bearer(tokens.sara)), 403);
    expectStatus(await supertest(app.app).delete(`/api/live/${roomId}/chat/${hostMsg.body.message.id}`).set(bearer(tokens.lina)), 200);

    // Policy trigger auto-cuts the stream instantly and opens a ticket.
    app.store.liveRooms.find((r) => r.id === roomId)!.slowModeSec = 0;
    const bad = await supertest(app.app).post(`/api/live/${roomId}/chat`).set(bearer(tokens.sara)).send({ body: 'I will doxx the host right now' });
    expectStatus(bad, 201);
    expect(bad.body.autoCut).toBe(true);
    const room = app.store.liveRooms.find((r) => r.id === roomId)!;
    expect(room.status).toBe('killed');
    expect(room.killReason).toContain('policy:auto_cut');
    expect(app.store.tickets.some((t) => t.type === 'policy' && t.targetId === roomId && t.status === 'open')).toBe(true);
    expectStatus(await supertest(app.app).post(`/api/live/${roomId}/heartbeat`).set(bearer(tokens.sara)).send({}), 410);
  });

  it('requires approved KYC to start live and obeys the live streaming kill switch', async () => {
    // Maya has pending KYC.
    const denied = await supertest(app.app).post('/api/creator/live').set(bearer(tokens.maya)).send({ title: 'Cooking live' });
    expectStatus(denied, 403);
    expect(denied.body.error).toBe('KYC_REQUIRED');

    // Admin approves KYC -> Maya can go live.
    const kyc = await supertest(app.app).post('/api/admin/kyc/kyc_maya/decision').set(bearer(tokens.admin)).send({ decision: 'approve', note: 'Documents verified' });
    expectStatus(kyc, 200);
    expect(kyc.body.user.kycStatus).toBe('approved');
    // Second decision is rejected.
    expectStatus(await supertest(app.app).post('/api/admin/kyc/kyc_maya/decision').set(bearer(tokens.admin)).send({ decision: 'reject' }), 409);

    const live = await supertest(app.app).post('/api/creator/live').set(bearer(tokens.maya)).send({ title: 'Cooking live', access: 'free' });
    expectStatus(live, 201);

    // End the room -> recording lands in the creator vault automatically.
    const end = await supertest(app.app).post(`/api/creator/live/${live.body.room.id}/end`).set(bearer(tokens.maya)).send({});
    expectStatus(end, 200);
    expect(end.body.room.status).toBe('ended');
    const recording = app.store.media.find((m) => m.id === end.body.recordingMediaId);
    expect(recording?.inVault).toBe(true);
    expect(recording?.kind).toBe('live_recording');
    expect(recording?.access).toBe('free');

    // Live kill switch blocks new rooms and ingest.
    expectStatus(await supertest(app.app).patch('/api/admin/flags/live_streaming').set(bearer(tokens.admin)).send({ enabled: false }), 200);
    const blocked = await supertest(app.app).post('/api/creator/live').set(bearer(tokens.omar)).send({ title: 'Track day live' });
    expectStatus(blocked, 423);
    expect(blocked.body.flag).toBe('live_streaming');
  });
});
