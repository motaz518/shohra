import { ADMIN_ROLES, type KpiSnapshot, type TimeseriesPoint } from '@shohra/shared';
import type { ApiEnv } from './env';
import { trialBalance } from './ledger';
import { liveViewerCount } from './services';
import type { Store } from './store';

const DAY = 86400_000;

export function getKpis(store: Store, now: number = Date.now()): KpiSnapshot {
  const since = now - 30 * DAY;
  const activeSubs = store.subscriptions.filter(
    (s) => s.status === 'active' && new Date(s.currentPeriodEnd).getTime() > now,
  );
  const mrr = activeSubs.reduce((a, s) => a + s.priceCents, 0);
  const canceled30 = store.subscriptions.filter(
    (s) => s.status === 'canceled' && s.canceledAt && new Date(s.canceledAt).getTime() >= since,
  ).length;
  const churnBase = activeSubs.length + canceled30;

  const payments30 = store.payments.filter((p) => new Date(p.createdAt).getTime() >= since);
  const collected = payments30.filter((p) => p.status === 'succeeded' || p.status === 'disputed' || p.status === 'refunded');
  const gross = collected.reduce((a, p) => a + p.amountCents, 0);

  let netTake = 0;
  for (const e of store.journalEntries) {
    if (new Date(e.createdAt).getTime() < since) continue;
    for (const l of e.lines) {
      if (l.account !== '4000') continue;
      netTake += (l.creditCents ?? 0) - (l.debitCents ?? 0);
    }
  }

  const live = store.liveRooms.filter((r) => r.status === 'live');
  const succeeded30 = collected.filter((p) => p.status === 'succeeded').length;
  const disputed30 = collected.filter((p) => p.status === 'disputed').length;
  const failedWebhooks = [...store.webhookEvents.values()].filter((e) => e.status === 'failed').length;

  return {
    mrrCents: mrr,
    arrCents: mrr * 12,
    grossVolume30dCents: gross,
    netTake30dCents: netTake,
    activeSubscribers: activeSubs.length,
    churnRate: churnBase === 0 ? 0 : Number((canceled30 / churnBase).toFixed(4)),
    liveViewers: live.reduce((a, r) => a + liveViewerCount(store, r, now), 0),
    liveRooms: live.length,
    failedWebhooks,
    chargebackRatio: succeeded30 + disputed30 === 0 ? 0 : Number((disputed30 / (succeeded30 + disputed30)).toFixed(4)),
    openTickets: store.tickets.filter((t) => t.status === 'open').length,
    pendingReview: store.media.filter((m) => m.status === 'pending_review').length,
    totalUsers: store.users.length,
    at: new Date(now).toISOString(),
  };
}

function dayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

export function getTimeseries(store: Store, days = 14, now: number = Date.now()): TimeseriesPoint[] {
  const out: TimeseriesPoint[] = [];
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const dayStart = startOfToday.getTime() - i * DAY;
    const dayEnd = dayStart + DAY;
    const date = dayKey(dayStart);
    let gross = 0;
    let net = 0;
    for (const p of store.payments) {
      const t = new Date(p.createdAt).getTime();
      if (t < dayStart || t >= dayEnd) continue;
      if (p.status === 'pending' || p.status === 'failed') continue;
      gross += p.amountCents;
    }
    for (const e of store.journalEntries) {
      const t = new Date(e.createdAt).getTime();
      if (t < dayStart || t >= dayEnd) continue;
      for (const l of e.lines) if (l.account === '4000') net += (l.creditCents ?? 0) - (l.debitCents ?? 0);
    }
    const subs = store.subscriptions.filter((s) => {
      const t = new Date(s.startedAt).getTime();
      return t >= dayStart && t < dayEnd;
    }).length;
    out.push({ date, grossCents: gross, netCents: net, subs });
  }
  return out;
}

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function getSystemHealth(store: Store, now: number = Date.now()) {
  const lat = [...store.metrics.latencies].sort((a, b) => a - b);
  const avg = lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : 0;
  const liveRooms = store.liveRooms.filter((r) => r.status === 'live').length;
  const events = [...store.webhookEvents.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  const mem = process.memoryUsage();
  const tb = trialBalance(store);
  return {
    api: {
      p50Ms: Math.round(percentile(lat, 50) * 10) / 10,
      p95Ms: Math.round(percentile(lat, 95) * 10) / 10,
      p99Ms: Math.round(percentile(lat, 99) * 10) / 10,
      avgMs: Math.round(avg * 10) / 10,
      requests: store.metrics.requests,
      samples: lat.length,
      rateLimitHits: store.metrics.rateLimitHits,
      uptimeSec: Math.round((now - new Date(store.metrics.startedAt).getTime()) / 1000),
    },
    queue: {
      driver: 'redis / BullMQ',
      status: 'connected',
      depth: store.metrics.queueDepthBase + liveRooms * 3,
      workers: 4,
      delayed: store.cryptoInvoices.filter((i) => i.status === 'pending' || i.status === 'confirming').length,
    },
    storage: {
      provider: 'S3-compatible private bucket',
      usedBytes: store.metrics.storageBytes,
      quotaBytes: 20 * 1024 ** 4,
      cdnEgressBytes: store.metrics.cdnEgressBytes,
      assets: store.media.length,
    },
    webhooks: {
      failed: events.filter((e) => e.status === 'failed').length,
      processed: events.filter((e) => e.status === 'processed').length,
      retries: store.webhookRetries.slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20),
      events: events.slice(0, 20),
    },
    ledger: { balanced: tb.balanced, totalDebitCents: tb.totalDebitCents, totalCreditCents: tb.totalCreditCents },
    process: {
      rssMb: Math.round(mem.rss / 1048576),
      heapUsedMb: Math.round(mem.heapUsed / 1048576),
      node: process.version,
    },
    adminRoles: ADMIN_ROLES.length,
    at: new Date(now).toISOString(),
  };
}

export function isAdminRole(role: string | undefined): boolean {
  return !!role && (ADMIN_ROLES as string[]).includes(role);
}

export function creatorOverview(store: Store, creatorId: string, now: number = Date.now()) {
  const subs = store.subscriptions.filter((s) => s.creatorId === creatorId);
  const active = subs.filter((s) => s.status === 'active' && new Date(s.currentPeriodEnd).getTime() > now);
  const mrr = active.reduce((a, s) => a + s.priceCents, 0);
  const media = store.media.filter((m) => m.creatorId === creatorId);
  const payouts = store.payouts.filter((p) => p.creatorId === creatorId);
  const tb = trialBalance(store);
  let payable = 0;
  for (const e of store.journalEntries) {
    for (const l of e.lines) {
      if (l.account !== '2000') continue;
      // Attribute creator payable by matching sale/refund/payout references.
      const ref = e.refId;
      const pay = store.payments.find((p) => p.id === ref);
      let belongs = false;
      if (pay) belongs = pay.creatorId === creatorId;
      else if (e.refType === 'payout') belongs = store.payouts.find((p) => p.id === ref)?.creatorId === creatorId;
      if (!belongs) continue;
      payable += (l.creditCents ?? 0) - (l.debitCents ?? 0);
    }
  }
  const totalViews = media.reduce((a, m) => a + m.views, 0);
  const live = store.liveRooms.filter((r) => r.creatorId === creatorId);
  const thirtyAgo = now - 30 * DAY;
  const earnings30 = store.payments
    .filter((p) => p.creatorId === creatorId && p.status === 'succeeded' && new Date(p.createdAt).getTime() >= thirtyAgo)
    .reduce((a, p) => a + p.amountCents, 0);
  return {
    creatorId,
    mrrCents: mrr,
    arrCents: mrr * 12,
    activeSubscribers: active.length,
    totalSubscribers: new Set(subs.map((s) => s.subscriberId)).size,
    canceled: subs.filter((s) => s.status === 'canceled').length,
    grossEarnings30dCents: earnings30,
    availableBalanceCents: payable,
    pendingPayoutsCents: payouts.filter((p) => p.status === 'pending' || p.status === 'in_batch').reduce((a, p) => a + p.amountCents, 0),
    heldPayoutsCents: payouts.filter((p) => p.status === 'held').reduce((a, p) => a + p.amountCents, 0),
    paidOutCents: payouts.filter((p) => p.status === 'paid').reduce((a, p) => a + p.amountCents, 0),
    mediaCount: media.length,
    totalViews,
    liveRooms: live.filter((r) => r.status === 'live').length,
    liveViewers: live.reduce((a, r) => a + liveViewerCount(store, r, now), 0),
    platformBalanced: tb.balanced,
    at: new Date(now).toISOString(),
  };
}
