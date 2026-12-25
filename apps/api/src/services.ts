import {
  AUDIT_ACTIONS,
  CRYPTO_RATES,
  type CryptoNetwork,
  type CryptoStatus,
  type FeeSplitResult,
  type MediaAccess,
  type Rail,
} from '@shohra/shared';
import { can, computeFeeSplit } from '@shohra/shared';
import type { ApiEnv } from './env';
import type { EventBus } from './realtime';
import { uuid } from './security';
import type {
  CryptoInvoiceRecord,
  EntitlementRecord,
  LiveRoomRecord,
  MediaRecord,
  PaymentRecord,
  Store,
  SubscriptionRecord,
  UserRecord,
} from './store';
import { postChargebackLedger, postPaymentLedger } from './money';

// ---------------------------------------------------------------------------
// Entitlements
// ---------------------------------------------------------------------------
export interface EntitlementDecision {
  allowed: boolean;
  reason: 'owner' | 'moderator' | 'free' | 'subscription' | 'ppv' | 'ppv_unlock_available' | 'subscription_required' | 'blocked';
  requires?: 'subscription' | 'ppv';
}

/** Single source of truth for "may this user watch this media". */
export function checkEntitlement(
  store: Store,
  user: UserRecord | undefined,
  media: MediaRecord,
): EntitlementDecision {
  if (media.status === 'takedown') {
    // Only moderators/admins can inspect removed content, and never through playback.
    return { allowed: false, reason: 'blocked' };
  }
  const isOwner = !!user && user.id === media.creatorId;
  if (isOwner) return { allowed: true, reason: 'owner' };
  const isReviewer = !!user && can(user.role, 'media.review');
  if (isReviewer) return { allowed: true, reason: 'moderator' };

  if (media.status !== 'approved') {
    return { allowed: false, reason: media.access === 'ppv' ? 'ppv_unlock_available' : 'subscription_required', requires: media.access === 'ppv' ? 'ppv' : 'subscription' };
  }
  if (media.access === 'free') return { allowed: true, reason: 'free' };
  if (!user) {
    return { allowed: false, reason: media.access === 'ppv' ? 'ppv_unlock_available' : 'subscription_required', requires: media.access === 'ppv' ? 'ppv' : 'subscription' };
  }
  if (media.access === 'subscribers') {
    if (store.activeSubscription(user.id, media.creatorId)) return { allowed: true, reason: 'subscription' };
    if (store.entitlements.some((e) => e.userId === user.id && e.creatorId === media.creatorId && e.kind === 'subscription')) {
      return { allowed: true, reason: 'subscription' };
    }
    return { allowed: false, reason: 'subscription_required', requires: 'subscription' };
  }
  // ppv
  const ppv = store.entitlements.find(
    (e) => e.userId === user.id && e.mediaId === media.id && e.kind === 'ppv' && (!e.expiresAt || new Date(e.expiresAt).getTime() > Date.now()),
  );
  if (ppv) return { allowed: true, reason: 'ppv' };
  return { allowed: false, reason: 'ppv_unlock_available', requires: 'ppv' };
}

export function createEntitlement(
  store: Store,
  userId: string,
  kind: EntitlementRecord['kind'],
  opts: { mediaId?: string; creatorId?: string } = {},
): EntitlementRecord {
  const existing = store.entitlements.find(
    (e) => e.userId === userId && e.kind === kind && (e.mediaId ?? undefined) === (opts.mediaId ?? undefined) && (!opts.creatorId || e.creatorId === opts.creatorId),
  );
  if (existing) return existing;
  const rec: EntitlementRecord = {
    id: uuid(),
    userId,
    kind,
    mediaId: opts.mediaId,
    creatorId: opts.creatorId,
    grantedAt: new Date().toISOString(),
  };
  store.entitlements.push(rec);
  return rec;
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------
export function roundCryptoAmount(network: CryptoNetwork, amountCents: number): number {
  const rate = CRYPTO_RATES[network];
  const raw = amountCents / rate;
  const decimals = network === 'BTC' ? 8 : network === 'ETH' ? 6 : 2;
  const f = 10 ** decimals;
  return Math.ceil(raw * f) / f;
}

/**
 * Side effects of a succeeded payment. Must be called at most once per payment
 * (caller transitions status pending -> succeeded inside the same flow).
 */
export function fulfillPayment(store: Store, payment: PaymentRecord): void {
  const now = Date.now();
  if (payment.kind === 'wallet_topup') {
    const user = store.userById(payment.userId);
    if (user) user.walletCents += payment.amountCents;
    return;
  }
  if (!payment.creatorId) throw new Error('Sale payment without creator');
  if (payment.kind === 'subscription') {
    const existing = store.subscriptions.find((s) => s.creatorId === payment.creatorId && s.subscriberId === payment.userId);
    const periodEnd = new Date(now + 30 * 86400_000).toISOString();
    if (existing) {
      existing.status = 'active';
      existing.priceCents = payment.amountCents;
      existing.rail = payment.rail;
      existing.canceledAt = undefined;
      existing.currentPeriodEnd = periodEnd;
    } else {
      const sub: SubscriptionRecord = {
        id: `sub_${uuid().slice(0, 8)}`,
        creatorId: payment.creatorId,
        subscriberId: payment.userId,
        priceCents: payment.amountCents,
        rail: payment.rail,
        status: 'active',
        startedAt: new Date(now).toISOString(),
        currentPeriodEnd: periodEnd,
      };
      store.subscriptions.push(sub);
    }
    return;
  }
  if (payment.kind === 'ppv') {
    const mediaId = String(payment.metadata.mediaId ?? '');
    if (mediaId) createEntitlement(store, payment.userId, 'ppv', { mediaId, creatorId: payment.creatorId });
  }
}

/** Mark a pending payment as succeeded exactly once (idempotent). */
export function settlePayment(store: Store, env: ApiEnv, payment: PaymentRecord): boolean {
  if (payment.status !== 'pending') return false;
  payment.status = 'succeeded';
  payment.updatedAt = new Date().toISOString();
  fulfillPayment(store, payment);
  postPaymentLedger(store, env, payment);
  return true;
}

export interface CheckoutIntent {
  kind: PaymentRecord['kind'];
  creatorId?: string;
  mediaId?: string;
}

/** Instant, synchronous card/wallet charge used by the demo checkout. */
export function chargePayment(
  store: Store,
  env: ApiEnv,
  user: UserRecord,
  amountCents: number,
  rail: Rail,
  intent: CheckoutIntent,
): PaymentRecord {
  if (rail === 'crypto') throw new Error('Crypto payments settle through invoices');
  if (rail === 'wallet' && user.walletCents < amountCents) {
    throw new Error('INSUFFICIENT_WALLET');
  }
  const now = new Date().toISOString();
  const payment: PaymentRecord = {
    id: `pay_${uuid().slice(0, 10)}`,
    userId: user.id,
    creatorId: intent.creatorId,
    kind: intent.kind,
    rail,
    amountCents,
    status: 'pending',
    providerRef: rail === 'card' ? `ch_demo_${uuid().slice(0, 8)}` : undefined,
    metadata: intent.mediaId ? { mediaId: intent.mediaId } : {},
    createdAt: now,
    updatedAt: now,
  };
  if (rail === 'wallet') user.walletCents -= amountCents;
  store.payments.push(payment);
  settlePayment(store, env, payment);
  return payment;
}

export function refundPayment(store: Store, env: ApiEnv, payment: PaymentRecord, by: string): void {
  // Ledger reversal is handled by the caller via postRefundLedger.
  if (payment.kind === 'subscription' && payment.creatorId) {
    const sub = store.subscriptions.find((s) => s.creatorId === payment.creatorId && s.subscriberId === payment.userId && s.status === 'active');
    if (sub) {
      sub.status = 'canceled';
      sub.canceledAt = new Date().toISOString();
    }
  }
  if (payment.kind === 'ppv' && payment.metadata.mediaId) {
    store.entitlements = store.entitlements.filter(
      (e) => !(e.userId === payment.userId && e.kind === 'ppv' && e.mediaId === payment.metadata.mediaId),
    );
  }
  if (payment.kind === 'wallet_topup') {
    const user = store.userById(payment.userId);
    if (user) user.walletCents = Math.max(0, user.walletCents - payment.amountCents);
  }
  void env;
  void by;
}

// ---------------------------------------------------------------------------
// Crypto invoice state machine
// ---------------------------------------------------------------------------
export interface CryptoEvent {
  txHash?: string;
  confirmations?: number;
  receivedCents?: number;
}

/**
 * pending -> confirming -> settled | underpaid | expired
 * Terminal states (settled, expired, underpaid) never re-credit.
 */
export function applyCryptoEvent(
  store: Store,
  env: ApiEnv,
  invoice: CryptoInvoiceRecord,
  event: CryptoEvent,
  now: number = Date.now(),
): CryptoStatus {
  if (invoice.status === 'settled' || invoice.status === 'expired' || invoice.status === 'underpaid') {
    return invoice.status;
  }
  if (invoice.status === 'pending' && new Date(invoice.expiresAt).getTime() <= now) {
    invoice.status = 'expired';
    return invoice.status;
  }
  if (event.txHash) invoice.txHash = event.txHash;
  if (typeof event.confirmations === 'number') {
    invoice.confirmations = Math.max(invoice.confirmations, Math.max(0, Math.floor(event.confirmations)));
  }
  if (typeof event.receivedCents === 'number') {
    invoice.receivedCents = Math.max(invoice.receivedCents, Math.max(0, Math.round(event.receivedCents)));
  }
  invoice.status = invoice.confirmations > 0 ? 'confirming' : 'pending';

  const payment = store.payments.find((p) => p.id === invoice.paymentId);
  const fullyFunded = invoice.receivedCents >= invoice.amountCents;

  if (invoice.confirmations >= invoice.requiredConfirmations) {
    if (fullyFunded) {
      invoice.status = 'settled';
      invoice.settledAt = new Date(now).toISOString();
      if (payment) settlePayment(store, env, payment);
    } else {
      invoice.status = 'underpaid';
    }
  }
  // Underpaid can also be declared by the processor before finality.
  if (invoice.status !== 'settled' && invoice.status !== 'underpaid' && !fullyFunded && event.receivedCents !== undefined) {
    // keep confirming; processor may send invoice.underpaid via explicit flag
  }
  return invoice.status;
}

export function expireInvoiceIfDue(invoice: CryptoInvoiceRecord, now: number = Date.now()): boolean {
  if (invoice.status === 'pending' && new Date(invoice.expiresAt).getTime() <= now) {
    invoice.status = 'expired';
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Live rooms
// ---------------------------------------------------------------------------
export function liveViewerCount(store: Store, room: LiveRoomRecord, now: number = Date.now()): number {
  if (room.status !== 'live') return 0;
  let recent = 0;
  for (const hb of store.liveViewerHeartbeats.values()) {
    if (hb.roomId === room.id && now - hb.lastSeenAt <= 25_000) recent += 1;
  }
  return room.baseViewers + recent;
}

export function endLiveRoom(
  store: Store,
  env: ApiEnv,
  room: LiveRoomRecord,
  opts: { status: 'ended' | 'killed'; by?: string; reason?: string },
  bus?: EventBus,
): void {
  if (room.status !== 'live') return;
  const now = Date.now();
  room.status = opts.status;
  room.endedAt = new Date(now).toISOString();
  room.baseViewers = 0;
  if (opts.status === 'killed') {
    room.killedBy = opts.by;
    room.killReason = opts.reason;
  } else if (!room.recordingMediaId && room.startedAt) {
    // Automatic recording-to-vault
    const durationSec = Math.max(1, Math.round((now - new Date(room.startedAt).getTime()) / 1000));
    const rec: MediaRecord = {
      id: `m_rec_${uuid().slice(0, 8)}`,
      creatorId: room.creatorId,
      title: `${room.title} — live replay`,
      description: 'Automatic recording saved to the creator vault.',
      kind: 'live_recording',
      access: room.access,
      priceCents: null,
      status: 'approved',
      storageKey: `private/live-vault/${room.id}/recording.mp4`,
      durationSec,
      hue: 280,
      views: 0,
      inVault: true,
      liveRoomId: room.id,
      createdAt: new Date(now).toISOString(),
    };
    store.media.push(rec);
    room.recordingMediaId = rec.id;
  }
  // Live playback tokens must stop working the moment a stream ends or is cut.
  bus?.publish('live.status', { roomId: room.id, status: room.status, reason: room.killReason });
  void env;
  void AUDIT_ACTIONS;
}

// ---------------------------------------------------------------------------
// Fee simulator
// ---------------------------------------------------------------------------
export function simulateFeeSplit(
  env: ApiEnv,
  input: { amountCents: number; platformFeeBps?: number; rail?: Rail },
): FeeSplitResult {
  return computeFeeSplit({
    amountCents: input.amountCents,
    platformFeeBps: input.platformFeeBps ?? env.PLATFORM_FEE_BPS,
    processorFeeBps: env.CARD_PROCESSOR_FEE_BPS,
    processorFeeFixedCents: env.CARD_PROCESSOR_FEE_FIXED_CENTS,
    rail: input.rail ?? 'card',
  });
}
