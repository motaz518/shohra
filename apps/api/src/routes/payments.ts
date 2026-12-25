import { Router } from 'express';
import { CRYPTO_NETWORKS, type CryptoNetwork } from '@shohra/shared';
import {
  ah,
  guardFlag,
  HttpError,
  optionalAuth,
  rateLimit,
  requireAuth,
  requirePerm,
  requireVerified,
  type AppContext,
} from '../core';
import { randomId } from '../security';
import {
  chargePayment,
  checkEntitlement,
  createEntitlement,
  expireInvoiceIfDue,
  roundCryptoAmount,
} from '../services';
import type { CryptoInvoiceRecord, MediaRecord, PaymentRecord, SubscriptionRecord } from '../store';
import { mediaCard } from './public';

export function paymentsRouter(ctx: AppContext): Router {
  const { store, env } = ctx;
  const r = Router();

  const creatorForCheckout = (creatorId: string) => {
    const creator = store.userById(creatorId);
    if (!creator || creator.role !== 'CREATOR' || creator.status !== 'active') {
      throw new HttpError(404, 'CREATOR_NOT_FOUND', 'Creator is not available.');
    }
    return creator;
  };

  // ---------------- Card / wallet instant checkout ----------------
  // Every money route requires a verified email address.
  const verified = [requireAuth(ctx), requireVerified(ctx), requirePerm('payments.create')];
  r.post(
    '/checkout/subscription',
    ...verified,
    rateLimit(ctx, 'checkout', 60, 60_000),
    ah((req, res) => {
      const user = req.authUser!;
      const rail = String(req.body?.rail ?? 'card');
      if (rail !== 'card' && rail !== 'wallet') throw new HttpError(400, 'INVALID_RAIL', 'Use card or wallet for instant checkout.');
      if (rail === 'card' && !store.isFlagEnabled('card_checkout')) {
        throw new HttpError(423, 'FEATURE_DISABLED', 'Card checkout is disabled by an administrator.', { flag: 'card_checkout' });
      }
      const creator = creatorForCheckout(String(req.body?.creatorId ?? ''));
      if (creator.id === user.id) throw new HttpError(400, 'SELF_SUBSCRIBE', 'You cannot subscribe to yourself.');
      const price = creator.subPriceCents ?? 999;
      let payment: PaymentRecord;
      try {
        payment = chargePayment(store, env, user, price, rail, { kind: 'subscription', creatorId: creator.id });
      } catch (e) {
        if (e instanceof Error && e.message === 'INSUFFICIENT_WALLET') throw new HttpError(402, 'INSUFFICIENT_WALLET', 'Wallet balance is too low.');
        throw e;
      }
      const sub = store.subscriptions.find((s) => s.creatorId === creator.id && s.subscriberId === user.id);
      ctx.bus.publish('payment.succeeded', { paymentId: payment.id, amountCents: payment.amountCents, kind: payment.kind });
      res.status(201).json({ payment, subscription: sub, balanceCents: user.walletCents });
    }),
  );

  /**
   * Pending card payment ("checkout session"). The processor webhook
   * (`charge.succeeded`) settles it. Supports the Idempotency-Key header.
   */
  r.post(
    '/checkout/session',
    ...verified,
    rateLimit(ctx, 'checkout', 60, 60_000),
    guardFlag(ctx, 'card_checkout'),
    ah((req, res) => {
      const user = req.authUser!;
      const purpose = String(req.body?.purpose ?? '');
      const idem = String(req.headers['idempotency-key'] ?? req.body?.idempotencyKey ?? '').trim();
      if (idem) {
        const existing = store.payments.find((p) => p.idempotencyKey === idem);
        if (existing) {
          if (existing.userId !== user.id) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key belongs to another user.');
          return res.status(200).json({ payment: existing, idempotent: true });
        }
      }
      let amountCents = 0;
      let creatorId: string | undefined;
      const metadata: Record<string, unknown> = {};
      if (purpose === 'subscription') {
        const creator = creatorForCheckout(String(req.body?.creatorId ?? ''));
        creatorId = creator.id;
        amountCents = creator.subPriceCents ?? 999;
        if (store.activeSubscription(user.id, creator.id)) throw new HttpError(409, 'ALREADY_SUBSCRIBED', 'You already have an active subscription.');
      } else if (purpose === 'ppv') {
        if (!store.isFlagEnabled('ppv_unlocks')) throw new HttpError(423, 'FEATURE_DISABLED', 'Pay-per-view is disabled by an administrator.', { flag: 'ppv_unlocks' });
        const media = store.media.find((m) => m.id === String(req.body?.mediaId ?? ''));
        if (!media || media.access !== 'ppv' || media.status !== 'approved' || !media.priceCents) {
          throw new HttpError(404, 'MEDIA_NOT_PURCHASABLE', 'This media is not available for purchase.');
        }
        if (checkEntitlement(store, user, media).allowed) throw new HttpError(409, 'ALREADY_ENTITLED', 'You already have access to this media.');
        creatorId = media.creatorId;
        amountCents = media.priceCents;
        metadata.mediaId = media.id;
      } else if (purpose === 'wallet_topup') {
        amountCents = Math.round(Number(req.body?.amountCents));
        if (!Number.isFinite(amountCents) || amountCents < 500 || amountCents > 1_000_000) {
          throw new HttpError(400, 'INVALID_AMOUNT', 'Top-up must be between $5 and $10,000.');
        }
      } else {
        throw new HttpError(400, 'INVALID_PURPOSE', 'Purpose must be subscription, ppv or wallet_topup.');
      }
      const now = new Date().toISOString();
      const payment: PaymentRecord = {
        id: `pay_${randomId('cs').slice(3)}`,
        userId: user.id,
        creatorId,
        kind: purpose as PaymentRecord['kind'],
        rail: 'card',
        amountCents,
        status: 'pending',
        providerRef: `pi_demo_${randomId('x').slice(2)}`,
        idempotencyKey: idem || undefined,
        metadata,
        createdAt: now,
        updatedAt: now,
      };
      store.payments.push(payment);
      res.status(201).json({ payment, clientSecret: `${payment.providerRef}_secret_demo` });
    }),
  );

  r.post(
    '/checkout/ppv/:mediaId',
    ...verified,
    rateLimit(ctx, 'checkout', 60, 60_000),
    guardFlag(ctx, 'ppv_unlocks'),
    ah((req, res) => {
      const user = req.authUser!;
      const rail = String(req.body?.rail ?? 'card');
      if (rail !== 'card' && rail !== 'wallet') throw new HttpError(400, 'INVALID_RAIL', 'Use card or wallet for instant unlock.');
      if (rail === 'card' && !store.isFlagEnabled('card_checkout')) {
        throw new HttpError(423, 'FEATURE_DISABLED', 'Card checkout is disabled by an administrator.', { flag: 'card_checkout' });
      }
      const media = store.media.find((m) => m.id === req.params.mediaId);
      if (!media || media.access !== 'ppv' || !media.priceCents) throw new HttpError(404, 'NOT_PPV', 'This media is not pay-per-view.');
      if (media.status !== 'approved') throw new HttpError(403, 'MEDIA_NOT_AVAILABLE', 'This media is not published.');
      if (checkEntitlement(store, user, media).allowed) throw new HttpError(409, 'ALREADY_ENTITLED', 'You already have access to this media.');
      let payment: PaymentRecord;
      try {
        payment = chargePayment(store, env, user, media.priceCents, rail, { kind: 'ppv', creatorId: media.creatorId, mediaId: media.id });
      } catch (e) {
        if (e instanceof Error && e.message === 'INSUFFICIENT_WALLET') throw new HttpError(402, 'INSUFFICIENT_WALLET', 'Wallet balance is too low.');
        throw e;
      }
      const entitlement = createEntitlement(store, user.id, 'ppv', { mediaId: media.id, creatorId: media.creatorId });
      ctx.bus.publish('payment.succeeded', { paymentId: payment.id, amountCents: payment.amountCents, kind: payment.kind });
      res.status(201).json({ payment, entitlement, balanceCents: user.walletCents });
    }),
  );

  r.post(
    '/checkout/wallet/topup',
    ...verified,
    rateLimit(ctx, 'checkout', 60, 60_000),
    guardFlag(ctx, 'card_checkout'),
    ah((req, res) => {
      const user = req.authUser!;
      const amountCents = Math.round(Number(req.body?.amountCents));
      if (!Number.isFinite(amountCents) || amountCents < 500 || amountCents > 1_000_000) {
        throw new HttpError(400, 'INVALID_AMOUNT', 'Top-up must be between $5 and $10,000.');
      }
      const payment = chargePayment(store, env, user, amountCents, 'card', { kind: 'wallet_topup' });
      ctx.bus.publish('payment.succeeded', { paymentId: payment.id, amountCents, kind: payment.kind });
      res.status(201).json({ payment, balanceCents: user.walletCents });
    }),
  );

  // ---------------- Crypto invoices ----------------
  r.post(
    '/crypto/invoices',
    ...verified,
    rateLimit(ctx, 'crypto', 30, 60_000),
    guardFlag(ctx, 'crypto_payments'),
    ah((req, res) => {
      const user = req.authUser!;
      const network = String(req.body?.network ?? '') as CryptoNetwork;
      if (!CRYPTO_NETWORKS.includes(network)) {
        throw new HttpError(400, 'INVALID_NETWORK', `Network must be one of ${CRYPTO_NETWORKS.join(', ')}.`);
      }
      const purpose = String(req.body?.purpose ?? '');
      let amountCents = 0;
      let creatorId: string | undefined;
      const metadata: Record<string, unknown> = {};
      if (purpose === 'subscription') {
        const creator = creatorForCheckout(String(req.body?.creatorId ?? ''));
        if (creator.id === user.id) throw new HttpError(400, 'SELF_SUBSCRIBE', 'You cannot subscribe to yourself.');
        if (store.activeSubscription(user.id, creator.id)) throw new HttpError(409, 'ALREADY_SUBSCRIBED', 'You already have an active subscription.');
        creatorId = creator.id;
        amountCents = creator.subPriceCents ?? 999;
      } else if (purpose === 'ppv') {
        if (!store.isFlagEnabled('ppv_unlocks')) throw new HttpError(423, 'FEATURE_DISABLED', 'Pay-per-view is disabled by an administrator.', { flag: 'ppv_unlocks' });
        const media = store.media.find((m) => m.id === String(req.body?.mediaId ?? ''));
        if (!media || media.access !== 'ppv' || media.status !== 'approved' || !media.priceCents) {
          throw new HttpError(404, 'MEDIA_NOT_PURCHASABLE', 'This media is not available for purchase.');
        }
        if (checkEntitlement(store, user, media).allowed) throw new HttpError(409, 'ALREADY_ENTITLED', 'You already have access to this media.');
        creatorId = media.creatorId;
        amountCents = media.priceCents;
        metadata.mediaId = media.id;
      } else if (purpose === 'wallet_topup') {
        amountCents = Math.round(Number(req.body?.amountCents));
        if (!Number.isFinite(amountCents) || amountCents < 500 || amountCents > 1_000_000) {
          throw new HttpError(400, 'INVALID_AMOUNT', 'Top-up must be between $5 and $10,000.');
        }
      } else {
        throw new HttpError(400, 'INVALID_PURPOSE', 'Purpose must be subscription, ppv or wallet_topup.');
      }
      const now = Date.now();
      const payment: PaymentRecord = {
        id: `pay_${randomId('cr').slice(3)}`,
        userId: user.id,
        creatorId,
        kind: purpose as PaymentRecord['kind'],
        rail: 'crypto',
        amountCents,
        status: 'pending',
        metadata: { ...metadata, network },
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
      };
      store.payments.push(payment);
      const invoice: CryptoInvoiceRecord = {
        id: `inv_${randomId('c').slice(2)}`,
        paymentId: payment.id,
        network,
        address: env.CRYPTO_ADDRESSES[network],
        amountCents,
        amountCrypto: roundCryptoAmount(network, amountCents),
        receivedCents: 0,
        confirmations: 0,
        requiredConfirmations: env.CRYPTO_REQUIRED_CONFIRMATIONS,
        status: 'pending',
        expiresAt: new Date(now + env.CRYPTO_INVOICE_TTL_SEC * 1000).toISOString(),
        createdAt: new Date(now).toISOString(),
      };
      store.cryptoInvoices.push(invoice);
      res.status(201).json({ invoice, payment });
    }),
  );

  r.get(
    '/crypto/invoices/:id',
    requireAuth(ctx),
    ah((req, res) => {
      const invoice = store.cryptoInvoices.find((i) => i.id === req.params.id);
      if (!invoice) throw new HttpError(404, 'NOT_FOUND', 'Invoice not found.');
      const payment = store.payments.find((p) => p.id === invoice.paymentId);
      const user = req.authUser!;
      const isStaff = ['SUPER_ADMIN', 'ADMIN', 'FINANCE_OPS'].includes(user.role);
      if (!isStaff && payment?.userId !== user.id) throw new HttpError(403, 'FORBIDDEN', 'This invoice belongs to another user.');
      expireInvoiceIfDue(invoice);
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({
        invoice,
        payment: payment ? { id: payment.id, status: payment.status, amountCents: payment.amountCents, kind: payment.kind } : null,
        expiresInSec: Math.max(0, Math.round((new Date(invoice.expiresAt).getTime() - Date.now()) / 1000)),
      });
    }),
  );

  // ---------------- Subscriber self-service ----------------
  r.get(
    '/me/subscriptions',
    requireAuth(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const subs = store.subscriptions
        .filter((s) => s.subscriberId === user.id)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .map((s) => ({ ...s, creator: { id: s.creatorId, name: store.userById(s.creatorId)?.name ?? '', handle: store.userById(s.creatorId)?.handle ?? '', hue: store.userById(s.creatorId)?.hue ?? 270 } }));
      res.json({ subscriptions: subs });
    }),
  );

  r.post(
    '/me/subscriptions/:id/cancel',
    requireAuth(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const sub = store.subscriptions.find((s) => s.id === req.params.id);
      if (!sub) throw new HttpError(404, 'NOT_FOUND', 'Subscription not found.');
      // Ownership: only the subscriber can cancel this subscription.
      if (sub.subscriberId !== user.id) throw new HttpError(403, 'FORBIDDEN', 'This subscription belongs to another user.');
      if (sub.status !== 'active') throw new HttpError(409, 'NOT_ACTIVE', 'Subscription is not active.');
      sub.status = 'canceled';
      sub.canceledAt = new Date().toISOString();
      res.json({ subscription: sub });
    }),
  );

  r.get(
    '/me/library',
    optionalAuth(ctx),
    requireAuth(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const items = store.media
        .filter((m) => m.status === 'approved' && m.access !== 'free' && checkEntitlement(store, user, m).allowed)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((m) => mediaCard(store, m, user));
      res.json({ media: items });
    }),
  );

  r.get(
    '/me/wallet',
    requireAuth(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const payments = store.payments.filter((p) => p.userId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);
      res.json({ balanceCents: user.walletCents, payments });
    }),
  );

  // ---------------- Direct messages ----------------
  r.get(
    '/me/dm/threads',
    requireAuth(ctx),
    requirePerm('dm.use'),
    guardFlag(ctx, 'dms'),
    ah((req, res) => {
      const user = req.authUser!;
      const threads = store.dmThreads
        .filter((t) => t.creatorId === user.id || t.subscriberId === user.id)
        .map((t) => {
          const otherId = t.creatorId === user.id ? t.subscriberId : t.creatorId;
          const other = store.userById(otherId);
          const msgs = store.dmMessages.filter((m) => m.threadId === t.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          return { id: t.id, creatorId: t.creatorId, subscriberId: t.subscriberId, other: { id: otherId, name: other?.name ?? otherId, hue: other?.hue ?? 270 }, lastMessage: msgs[msgs.length - 1] ?? null, createdAt: t.createdAt };
        });
      res.json({ threads });
    }),
  );

  r.post(
    '/me/dm/threads',
    requireAuth(ctx),
    requirePerm('dm.use'),
    guardFlag(ctx, 'dms'),
    ah((req, res) => {
      const user = req.authUser!;
      const creator = creatorForCheckout(String(req.body?.creatorId ?? ''));
      if (creator.id === user.id) throw new HttpError(400, 'INVALID_TARGET', 'You cannot message yourself.');
      if (!store.activeSubscription(user.id, creator.id)) throw new HttpError(403, 'ENTITLEMENT_REQUIRED', 'Only active subscribers can message this creator.');
      let thread = store.dmThreads.find((t) => t.creatorId === creator.id && t.subscriberId === user.id);
      if (!thread) {
        thread = { id: randomId('dm'), creatorId: creator.id, subscriberId: user.id, createdAt: new Date().toISOString() };
        store.dmThreads.push(thread);
      }
      res.status(201).json({ thread });
    }),
  );

  const threadForUser = (threadId: string, userId: string) => {
    const thread = store.dmThreads.find((t) => t.id === threadId);
    if (!thread) throw new HttpError(404, 'NOT_FOUND', 'Conversation not found.');
    if (thread.creatorId !== userId && thread.subscriberId !== userId) throw new HttpError(403, 'FORBIDDEN', 'This conversation belongs to another user.');
    return thread;
  };

  r.get(
    '/me/dm/threads/:id/messages',
    requireAuth(ctx),
    requirePerm('dm.use'),
    guardFlag(ctx, 'dms'),
    ah((req, res) => {
      const user = req.authUser!;
      const thread = threadForUser(String(req.params.id), user.id);
      // Subscribers lose DM access when their subscription lapses.
      if (user.id === thread.subscriberId && !store.activeSubscription(user.id, thread.creatorId)) {
        throw new HttpError(403, 'ENTITLEMENT_REQUIRED', 'An active subscription is required to read this conversation.');
      }
      const messages = store.dmMessages.filter((m) => m.threadId === thread.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      res.json({ messages, thread });
    }),
  );

  r.post(
    '/me/dm/threads/:id/messages',
    requireAuth(ctx),
    requirePerm('dm.use'),
    guardFlag(ctx, 'dms'),
    ah((req, res) => {
      const user = req.authUser!;
      const thread = threadForUser(String(req.params.id), user.id);
      if (user.id === thread.subscriberId && !store.activeSubscription(user.id, thread.creatorId)) {
        throw new HttpError(403, 'ENTITLEMENT_REQUIRED', 'An active subscription is required to send messages.');
      }
      const body = String(req.body?.body ?? '').trim();
      if (body.length < 1 || body.length > 2000) throw new HttpError(400, 'INVALID_MESSAGE', 'Message must be 1–2000 characters.');
      const msg = { id: randomId('dmm'), threadId: thread.id, senderId: user.id, body, createdAt: new Date().toISOString() };
      store.dmMessages.push(msg);
      res.status(201).json({ message: msg });
    }),
  );

  void optionalAuth;
  return r;
}

export type { MediaRecord, SubscriptionRecord };
