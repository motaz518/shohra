import { Router } from 'express';
import { ah, HttpError, optionalAuth, rateLimit, type AppContext } from '../core';
import { liveViewerCount, checkEntitlement } from '../services';
import { randomId } from '../security';
import type { LiveRoomRecord, MediaRecord, Store, TicketRecord, UserRecord } from '../store';

export interface CreatorSummary {
  id: string;
  name: string;
  handle: string;
  bio: string;
  hue: number;
  subPriceCents: number;
  activeSubscribers: number;
  mediaCount: number;
  isLive: boolean;
  liveRoomId?: string;
  liveViewers?: number;
}

export function creatorSummary(store: Store, c: UserRecord, now = Date.now()): CreatorSummary {
  const activeSubscribers = store.subscriptions.filter(
    (s) => s.creatorId === c.id && s.status === 'active' && new Date(s.currentPeriodEnd).getTime() > now,
  ).length;
  const live = store.liveRooms.find((r) => r.creatorId === c.id && r.status === 'live');
  const summary: CreatorSummary = {
    id: c.id,
    name: c.name,
    handle: c.handle,
    bio: c.bio ?? '',
    hue: c.hue,
    subPriceCents: c.subPriceCents ?? 999,
    activeSubscribers,
    mediaCount: store.media.filter((m) => m.creatorId === c.id && m.status === 'approved').length,
    isLive: !!live,
  };
  if (live) {
    summary.liveRoomId = live.id;
    summary.liveViewers = liveViewerCount(store, live, now);
  }
  return summary;
}

export function mediaCard(store: Store, m: MediaRecord, user: UserRecord | undefined, now = Date.now()) {
  const decision = checkEntitlement(store, user, m);
  const creator = store.userById(m.creatorId);
  // Never leak the private storage key or CDN origin to clients.
  return {
    id: m.id,
    creatorId: m.creatorId,
    creatorName: creator?.name ?? 'Creator',
    creatorHandle: creator?.handle ?? '',
    creatorHue: creator?.hue ?? 270,
    title: m.title,
    description: m.description,
    kind: m.kind,
    access: m.access,
    priceCents: m.priceCents,
    status: m.status,
    durationSec: m.durationSec,
    hue: m.hue,
    views: m.views,
    inVault: m.inVault,
    liveRoomId: m.liveRoomId,
    createdAt: m.createdAt,
    entitled: decision.allowed,
    entitlement: decision.reason,
    requires: decision.requires ?? null,
    live: false,
    now,
  };
}

export function liveCard(store: Store, r: LiveRoomRecord, now = Date.now()) {
  const creator = store.userById(r.creatorId);
  return {
    id: r.id,
    creatorId: r.creatorId,
    creatorName: creator?.name ?? 'Creator',
    creatorHandle: creator?.handle ?? '',
    creatorHue: creator?.hue ?? 270,
    title: r.title,
    access: r.access,
    status: r.status,
    slowModeSec: r.slowModeSec,
    peakViewers: r.peakViewers,
    viewers: liveViewerCount(store, r, now),
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    killReason: r.killReason,
    recordingMediaId: r.recordingMediaId,
    createdAt: r.createdAt,
  };
}

export function publicRouter(ctx: AppContext): Router {
  const { store } = ctx;
  const r = Router();

  r.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'shohra-api', time: new Date().toISOString() });
  });

  // Public support contact form → creates a ticket for the support team.
  r.post(
    '/support/contact',
    rateLimit(ctx, 'support-contact', 5, 10 * 60_000),
    ah((req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const name = String(body.name ?? '').trim().slice(0, 80);
      const email = String(body.email ?? '').trim().toLowerCase().slice(0, 160);
      const subject = String(body.subject ?? '').trim().slice(0, 120);
      const topic = String(body.topic ?? 'general');
      const message = String(body.message ?? '').trim().slice(0, 2000);
      if (name.length < 2) throw new HttpError(400, 'NAME_REQUIRED', 'Write your name.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, 'EMAIL_INVALID', 'Write a valid email.');
      if (message.length < 10) throw new HttpError(400, 'MESSAGE_TOO_SHORT', 'Write at least 10 characters.');
      const topics: Record<string, { type: TicketRecord['type']; priority: TicketRecord['priority']; label: string }> = {
        billing: { type: 'billing', priority: 'high', label: 'Billing' },
        creator: { type: 'support', priority: 'normal', label: 'Creator onboarding' },
        report: { type: 'policy', priority: 'high', label: 'Content report' },
        security: { type: 'security', priority: 'urgent', label: 'Security' },
        general: { type: 'support', priority: 'normal', label: 'General' },
      };
      const cfg = topics[topic] ?? topics.general;
      const ticket: TicketRecord = {
        id: randomId('tkt'),
        type: cfg.type,
        priority: cfg.priority,
        subject: `${subject || `${cfg.label} request`}`.slice(0, 140),
        body: `${message}\n\n— ${name} <${email}>`,
        reporter: email,
        status: 'open',
        createdAt: new Date().toISOString(),
      };
      store.tickets.push(ticket);
      res.status(201).json({ ticketId: ticket.id, status: ticket.status });
    }),
  );

  r.get('/creators', (_req, res) => {
    const creators = store.users.filter((u) => u.role === 'CREATOR' && u.status === 'active');
    res.json({ creators: creators.map((c) => creatorSummary(store, c)) });
  });

  r.get(
    '/creators/:id',
    optionalAuth(ctx),
    ah((req, res) => {
      const c = store.userById(String(req.params.id));
      if (!c || c.role !== 'CREATOR') return res.status(404).json({ error: 'NOT_FOUND', message: 'Creator not found.' });
      const media = store.media
        .filter((m) => m.creatorId === c.id && m.status === 'approved')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((m) => mediaCard(store, m, req.authUser));
      const live = store.liveRooms.filter((x) => x.creatorId === c.id && (x.status === 'live' || x.status === 'ended')).slice(0, 3);
      res.json({ creator: creatorSummary(store, c), media, live: live.map((x) => liveCard(store, x)) });
    }),
  );

  r.get(
    '/media',
    optionalAuth(ctx),
    ah((req, res) => {
      const creatorId = typeof req.query.creatorId === 'string' ? req.query.creatorId : undefined;
      const user = req.authUser;
      let items = store.media.filter((m) => m.status === 'approved');
      if (creatorId) items = items.filter((m) => m.creatorId === creatorId);
      // Creators only publish approved content; removed items are never listed.
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      res.json({ media: items.map((m) => mediaCard(store, m, user)) });
    }),
  );

  r.get(
    '/media/:id',
    optionalAuth(ctx),
    ah((req, res) => {
      const m = store.media.find((x) => x.id === req.params.id);
      if (!m) return res.status(404).json({ error: 'NOT_FOUND', message: 'Media not found.' });
      const user = req.authUser;
      const isPrivileged = !!user && (user.id === m.creatorId || user.role === 'ADMIN' || user.role === 'SUPER_ADMIN' || user.role === 'MODERATOR');
      if ((m.status === 'takedown' || m.status === 'pending_review') && !isPrivileged) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Media not found.' });
      }
      res.json({ media: mediaCard(store, m, user), ...(isPrivileged ? { storageKey: m.storageKey, moderationNote: m.moderationNote ?? null } : {}) });
    }),
  );

  r.get(
    '/live',
    optionalAuth(ctx),
    ah((_req, res) => {
      const rooms = store.liveRooms
        .filter((x) => x.status === 'live' || x.status === 'ended')
        .sort((a, b) => Number(b.status === 'live') - Number(a.status === 'live') || b.createdAt.localeCompare(a.createdAt));
      res.json({ rooms: rooms.map((x) => liveCard(store, x)) });
    }),
  );

  r.get(
    '/live/:id',
    optionalAuth(ctx),
    ah((req, res) => {
      const room = store.liveRooms.find((x) => x.id === req.params.id);
      if (!room) return res.status(404).json({ error: 'NOT_FOUND', message: 'Live room not found.' });
      const user = req.authUser;
      let canWatch = room.access === 'free';
      if (!canWatch && user) {
        canWatch = user.id === room.creatorId || !!store.activeSubscription(user.id, room.creatorId) || user.role === 'MODERATOR' || user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';
      }
      res.json({ room: liveCard(store, room), canWatch });
    }),
  );

  return r;
}
