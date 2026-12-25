import { Router, type Request, type Response } from 'express';
import type { AppContext, AuthedRequest } from '../core';
import { applyCryptoEvent, endLiveRoom, expireInvoiceIfDue, refundPayment, settlePayment } from '../services';
import { postChargebackLedger, postRefundLedger } from '../money';
import { sha256Hex, verifyWebhookSignature } from '../security';
import type { ApiEnv } from '../env';
import type { WebhookEventRecord } from '../store';

type WebhookProvider = 'cards' | 'crypto' | 'live';

function secretFor(env: ApiEnv, provider: WebhookProvider): string {
  if (provider === 'cards') return env.CARD_WEBHOOK_SECRET;
  if (provider === 'crypto') return env.CRYPTO_WEBHOOK_SECRET;
  return env.LIVE_WEBHOOK_SECRET;
}

export interface WebhookOutcome {
  status: 'processed' | 'ignored';
  detail?: string;
}

export function webhookRouter(ctx: AppContext): Router {
  const { store, env } = ctx;
  const r = Router();

  const handle = (provider: WebhookProvider, fn: (type: string, data: Record<string, unknown>, eventId: string) => WebhookOutcome) => {
    return (req: Request, res: Response) => {
      const raw = (req as unknown as AuthedRequest).rawBody ?? JSON.stringify(req.body ?? {});
      const sigHeader = req.headers['x-showhra-signature'];
      const verdict = verifyWebhookSignature(secretFor(env, provider), raw, Array.isArray(sigHeader) ? sigHeader[0] : sigHeader, env.WEBHOOK_TOLERANCE_SEC);
      if (!verdict.ok) {
        return res.status(401).json({ error: 'INVALID_SIGNATURE', reason: verdict.reason });
      }
      const body = (req.body ?? {}) as { id?: string; type?: string; data?: Record<string, unknown> };
      const eventId = String(body.id ?? req.headers['x-event-id'] ?? '').trim();
      const type = String(body.type ?? '').trim();
      const data = body.data ?? {};
      if (!eventId || !type) return res.status(400).json({ error: 'MALFORMED_EVENT', message: 'Event id and type are required.' });

      const key = `${provider}:${eventId}`;
      const existing = store.webhookEvents.get(key);
      if (existing && existing.status !== 'failed') {
        // Idempotent replay: already handled, acknowledge without side effects.
        return res.json({ received: true, duplicate: true, status: existing.status });
      }
      const record: WebhookEventRecord = existing ?? {
        provider,
        eventId,
        eventType: type,
        payloadHash: sha256Hex(raw),
        receivedAt: new Date().toISOString(),
        status: 'received',
        attempts: 0,
        payload: body,
      };
      record.attempts += 1;
      record.status = 'received';
      record.eventType = type;
      record.lastError = undefined;
      store.webhookEvents.set(key, record);

      try {
        const outcome = fn(type, data, eventId);
        record.status = outcome.status;
        record.processedAt = new Date().toISOString();
        if (existing) {
          store.webhookRetries.push({ id: `whr_${store.nextSeq()}`, provider, eventId, attempt: record.attempts, status: 'succeeded', at: new Date().toISOString() });
        }
        return res.json({ received: true, status: outcome.status, detail: outcome.detail });
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Unknown handler error';
        record.status = 'failed';
        record.lastError = message;
        store.webhookRetries.push({ id: `whr_${store.nextSeq()}`, provider, eventId, attempt: record.attempts, status: 'failed', error: message, at: new Date().toISOString() });
        // Keep failures visible on the ops dashboard and let the provider retry.
        return res.status(500).json({ error: 'HANDLER_FAILED', message });
      }
    };
  };

  // ---------------- Cards ----------------
  r.post(
    '/webhooks/cards',
    handle('cards', (type, data) => {
      const payment = store.payments.find((p) => p.id === String(data.paymentId ?? '') || (data.providerRef && p.providerRef === data.providerRef));
      if (type === 'charge.succeeded') {
        if (!payment) throw new Error(`Payment not found for event charge.succeeded (${String(data.paymentId ?? '')})`);
        if (payment.status === 'succeeded') return { status: 'ignored', detail: 'already settled' };
        if (payment.status !== 'pending') throw new Error(`Payment ${payment.id} is ${payment.status}, cannot settle`);
        settlePayment(store, env, payment);
        ctx.bus.publish('payment.succeeded', { paymentId: payment.id, amountCents: payment.amountCents, kind: payment.kind });
        return { status: 'processed', detail: `settled ${payment.id}` };
      }
      if (type === 'charge.dispute.created') {
        if (!payment) throw new Error('Payment not found for dispute');
        if (payment.status === 'disputed') return { status: 'ignored', detail: 'already disputed' };
        if (payment.status !== 'succeeded') return { status: 'ignored', detail: `status ${payment.status}` };
        payment.status = 'disputed';
        payment.updatedAt = new Date().toISOString();
        postChargebackLedger(store, payment, 'system');
        ctx.bus.publish('payment.dispute', { paymentId: payment.id, amountCents: payment.amountCents });
        return { status: 'processed', detail: `dispute ${payment.id}` };
      }
      if (type === 'charge.refunded') {
        if (!payment) throw new Error('Payment not found for refund');
        if (payment.status !== 'succeeded') return { status: 'ignored', detail: `status ${payment.status}` };
        const amount = Math.min(payment.amountCents, Math.max(1, Math.round(Number(data.amountCents ?? payment.amountCents))));
        postRefundLedger(store, env, payment, amount, 'system');
        refundPayment(store, env, payment, 'system');
        payment.status = 'refunded';
        payment.refundedCents = amount;
        payment.updatedAt = new Date().toISOString();
        return { status: 'processed', detail: `refunded ${payment.id}` };
      }
      return { status: 'ignored', detail: `unhandled type ${type}` };
    }),
  );

  // ---------------- Crypto ----------------
  r.post(
    '/webhooks/crypto',
    handle('crypto', (type, data) => {
      const invoice = store.cryptoInvoices.find((i) => i.id === String(data.invoiceId ?? ''));
      if (!invoice) throw new Error(`Invoice not found: ${String(data.invoiceId ?? '')}`);
      const terminal = invoice.status === 'settled' || invoice.status === 'expired' || invoice.status === 'underpaid';
      if (type === 'invoice.expired') {
        if (terminal) return { status: 'ignored', detail: `already ${invoice.status}` };
        invoice.status = 'expired';
        return { status: 'processed', detail: `expired ${invoice.id}` };
      }
      if (type === 'invoice.confirming' || type === 'invoice.settled' || type === 'invoice.underpaid') {
        if (terminal) return { status: 'ignored', detail: `already ${invoice.status}` };
        expireInvoiceIfDue(invoice);
        if (invoice.status === 'expired') return { status: 'ignored', detail: 'invoice expired before payment arrived' };
        const receivedCents = data.receivedCents !== undefined ? Number(data.receivedCents) : undefined;
        let confirmations = data.confirmations !== undefined ? Number(data.confirmations) : undefined;
        if (type === 'invoice.settled') {
          confirmations = Math.max(confirmations ?? 0, invoice.requiredConfirmations);
        }
        if (type === 'invoice.underpaid') {
          if (receivedCents !== undefined) invoice.receivedCents = Math.max(invoice.receivedCents, receivedCents);
          invoice.status = 'underpaid';
          return { status: 'processed', detail: `underpaid ${invoice.id}` };
        }
        const before = invoice.status;
        const next = applyCryptoEvent(store, env, invoice, {
          txHash: data.txHash ? String(data.txHash) : undefined,
          confirmations,
          receivedCents,
        });
        if (next === 'settled') {
          ctx.bus.publish('payment.succeeded', { paymentId: invoice.paymentId, amountCents: invoice.amountCents, kind: 'crypto' });
          ctx.bus.publish('crypto.settled', { invoiceId: invoice.id, network: invoice.network, amountCents: invoice.amountCents });
        }
        return { status: 'processed', detail: `${before} -> ${next}` };
      }
      return { status: 'ignored', detail: `unhandled type ${type}` };
    }),
  );

  // ---------------- Live media server ----------------
  r.post(
    '/webhooks/live',
    handle('live', (type, data) => {
      const room = store.liveRooms.find((x) => x.id === String(data.roomId ?? ''));
      if (!room) throw new Error(`Live room not found: ${String(data.roomId ?? '')}`);
      if (type === 'stream.publish') {
        if (room.status === 'live') return { status: 'ignored', detail: 'already live' };
        if (room.status === 'killed') return { status: 'ignored', detail: 'room was killed' };
        room.status = 'live';
        room.startedAt = new Date().toISOString();
        room.endedAt = undefined;
        ctx.bus.publish('live.start', { roomId: room.id, creatorId: room.creatorId, title: room.title });
        return { status: 'processed', detail: 'live' };
      }
      if (type === 'stream.end') {
        if (room.status !== 'live') return { status: 'ignored', detail: `status ${room.status}` };
        endLiveRoom(store, env, room, { status: 'ended', by: 'media-server' }, ctx.bus);
        return { status: 'processed', detail: `ended, recording ${room.recordingMediaId ?? 'n/a'}` };
      }
      return { status: 'ignored', detail: `unhandled type ${type}` };
    }),
  );

  return r;
}
