import { Router } from 'express';
import { ah, auditFromReq, guardFlag, HttpError, requireAuth, requirePerm, requireVerified, type AppContext } from '../core';
import { creatorOverview } from '../analytics';
import { randomId } from '../security';
import { endLiveRoom, liveViewerCount } from '../services';
import type { MediaRecord } from '../store';
import { liveCard } from './public';

export function creatorRouter(ctx: AppContext): Router {
  const { store, env } = ctx;
  const r = Router();

  r.use('/creator', requireAuth(ctx), requirePerm('creator.studio'));

  r.get(
    '/creator/overview',
    ah((req, res) => {
      const user = req.authUser!;
      res.json({
        overview: creatorOverview(store, user.id),
        payoutBlocked: !!store.isCreatorPayoutBlocked(user.id),
        kycStatus: user.kycStatus,
        flags: Object.fromEntries(store.featureFlags.map((f) => [f.key, f.enabled])),
      });
    }),
  );

  r.get(
    '/creator/media',
    ah((req, res) => {
      const user = req.authUser!;
      // Ownership: creators only ever see their own library.
      const items = store.media
        .filter((m) => m.creatorId === user.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((m) => ({
          id: m.id,
          creatorId: m.creatorId,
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
          storageKey: m.storageKey,
          moderationNote: m.moderationNote ?? null,
          createdAt: m.createdAt,
        }));
      res.json({ media: items });
    }),
  );

  r.post(
    '/creator/media',
    requireVerified(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const title = String(req.body?.title ?? '').trim();
      const description = String(req.body?.description ?? '').trim().slice(0, 2000);
      const access = String(req.body?.access ?? 'subscribers');
      const kind = String(req.body?.kind ?? 'video');
      const durationSec = Math.max(1, Math.min(36000, Number(req.body?.durationSec) || 480));
      if (title.length < 3 || title.length > 140) throw new HttpError(400, 'INVALID_TITLE', 'Title must be 3–140 characters.');
      if (!['free', 'subscribers', 'ppv'].includes(access)) throw new HttpError(400, 'INVALID_ACCESS', 'Access must be free, subscribers or ppv.');
      if (!['video', 'clip', 'photo', 'live_recording'].includes(kind)) throw new HttpError(400, 'INVALID_KIND', 'Unsupported media kind.');
      let priceCents: number | null = null;
      if (access === 'ppv') {
        if (!store.isFlagEnabled('ppv_unlocks')) throw new HttpError(423, 'FEATURE_DISABLED', 'Pay-per-view is disabled by an administrator.', { flag: 'ppv_unlocks' });
        priceCents = Math.round(Number(req.body?.priceCents));
        if (!Number.isFinite(priceCents) || priceCents < 100 || priceCents > 500_000) {
          throw new HttpError(400, 'INVALID_PRICE', 'PPV price must be between $1.00 and $5,000.00.');
        }
      }
      const id = `m_${randomId('upl').slice(4)}`;
      const media: MediaRecord = {
        id,
        creatorId: user.id,
        title,
        description,
        kind: kind as MediaRecord['kind'],
        access: access as MediaRecord['access'],
        priceCents,
        status: 'pending_review',
        storageKey: `private/media/${id}/master.mp4`,
        durationSec,
        hue: (user.hue + 40) % 360,
        views: 0,
        inVault: false,
        createdAt: new Date().toISOString(),
      };
      store.media.push(media);
      auditFromReq(req, ctx, 'media.upload', 'media', media.id, undefined, { title, access, priceCents, status: 'pending_review' });
      ctx.bus.publish('media.upload', { mediaId: media.id, creatorId: user.id, title });
      res.status(201).json({ media: { ...media, storageKey: undefined }, message: 'Upload received. Media is queued for review.' });
    }),
  );

  r.get(
    '/creator/payouts',
    ah((req, res) => {
      const user = req.authUser!;
      const payouts = store.payouts.filter((p) => p.creatorId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const batches = store.payoutBatches.filter((b) => payouts.some((p) => p.batchId === b.id));
      res.json({ payouts, batches, blocked: !!store.isCreatorPayoutBlocked(user.id), kycStatus: user.kycStatus });
    }),
  );

  // ---- Creator live studio ----
  r.get(
    '/creator/live',
    ah((req, res) => {
      const user = req.authUser!;
      const rooms = store.liveRooms.filter((x) => x.creatorId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      res.json({ rooms: rooms.map((x) => liveCard(store, x)), kycStatus: user.kycStatus, flagEnabled: store.isFlagEnabled('live_streaming') });
    }),
  );

  r.post(
    '/creator/live',
    requireVerified(ctx),
    guardFlag(ctx, 'live_streaming'),
    ah((req, res) => {
      const user = req.authUser!;
      if (user.kycStatus !== 'approved') throw new HttpError(403, 'KYC_REQUIRED', 'Identity verification must be approved before going live.');
      const title = String(req.body?.title ?? '').trim();
      if (title.length < 3 || title.length > 120) throw new HttpError(400, 'INVALID_TITLE', 'Title must be 3–120 characters.');
      const access = String(req.body?.access ?? 'subscribers');
      if (!['free', 'subscribers'].includes(access)) throw new HttpError(400, 'INVALID_ACCESS', 'Live access must be free or subscribers.');
      const slowModeSec = Math.max(0, Math.min(300, Number(req.body?.slowModeSec) || 0));
      if (store.liveRooms.some((x) => x.creatorId === user.id && x.status === 'live')) {
        throw new HttpError(409, 'ALREADY_LIVE', 'You already have an active live room.');
      }
      const id = `room_${randomId('lv').slice(3)}`;
      const streamKey = `sk_live_${randomId('k').slice(2)}`;
      const room = {
        id,
        creatorId: user.id,
        title,
        access: access as 'free' | 'subscribers',
        status: 'live' as const,
        ingestKey: streamKey,
        slowModeSec,
        peakViewers: 0,
        baseViewers: 0,
        startedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      store.liveRooms.push(room);
      auditFromReq(req, ctx, 'live.start', 'live_room', room.id, undefined, { title, access });
      ctx.bus.publish('live.start', { roomId: room.id, creatorId: user.id, title });
      res.status(201).json({
        room: liveCard(store, room),
        ingest: { whipUrl: `${env.LIVE_WHIP_BASE}/${room.id}`, streamKey, hlsUrl: `${env.LIVE_HLS_BASE}/${room.id}/ll-hls.m3u8` },
      });
    }),
  );

  r.post(
    '/creator/live/:id/ingest',
    guardFlag(ctx, 'live_streaming'),
    ah((req, res) => {
      const user = req.authUser!;
      const room = store.liveRooms.find((x) => x.id === req.params.id && x.creatorId === user.id);
      if (!room) throw new HttpError(404, 'NOT_FOUND', 'Live room not found.');
      if (room.status !== 'live') throw new HttpError(409, 'LIVE_OFFLINE', 'Room is not live.');
      // Rotate the ingest key each time it is shown.
      room.ingestKey = `sk_live_${randomId('k').slice(2)}`;
      res.json({ whipUrl: `${env.LIVE_WHIP_BASE}/${room.id}`, streamKey: room.ingestKey, hlsUrl: `${env.LIVE_HLS_BASE}/${room.id}/ll-hls.m3u8` });
    }),
  );

  r.patch(
    '/creator/live/:id',
    ah((req, res) => {
      const user = req.authUser!;
      const room = store.liveRooms.find((x) => x.id === req.params.id && x.creatorId === user.id);
      if (!room) throw new HttpError(404, 'NOT_FOUND', 'Live room not found.');
      if (typeof req.body?.slowModeSec === 'number') {
        room.slowModeSec = Math.max(0, Math.min(300, Math.round(req.body.slowModeSec)));
      }
      if (typeof req.body?.title === 'string' && req.body.title.trim().length >= 3) {
        room.title = req.body.title.trim().slice(0, 120);
      }
      res.json({ room: liveCard(store, room), viewers: liveViewerCount(store, room) });
    }),
  );

  r.post(
    '/creator/live/:id/end',
    ah((req, res) => {
      const user = req.authUser!;
      const room = store.liveRooms.find((x) => x.id === req.params.id && x.creatorId === user.id);
      if (!room) throw new HttpError(404, 'NOT_FOUND', 'Live room not found.');
      if (room.status !== 'live') throw new HttpError(409, 'LIVE_OFFLINE', 'Room is not live.');
      endLiveRoom(store, env, room, { status: 'ended', by: user.id }, ctx.bus);
      auditFromReq(req, ctx, 'live.end', 'live_room', room.id, { status: 'live' }, { status: 'ended', recordingMediaId: room.recordingMediaId });
      res.json({ room: liveCard(store, room), recordingMediaId: room.recordingMediaId ?? null });
    }),
  );

  // ---- Creator subscription tiers (symbolic coin unlock costs + monthly price) ----
  r.get(
    '/creator/tiers',
    ah((req, res) => {
      res.json({ tiers: store.creatorTiers.filter((t) => t.creatorId === req.authUser!.id) });
    }),
  );

  r.put(
    '/creator/tiers',
    requireVerified(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const raw: unknown = req.body?.tiers;
      if (!Array.isArray(raw)) throw new HttpError(400, 'INVALID_TIERS', 'tiers must be an array.');
      if (raw.length < 1 || raw.length > 6) throw new HttpError(400, 'INVALID_TIERS', 'Set between 1 and 6 tiers.');
      const next = raw.map((item, i) => {
        const t = (item ?? {}) as Record<string, unknown>;
        const name = String(t.name ?? '').trim().slice(0, 40);
        const priceCents = Math.round(Number(t.priceCents));
        const coinUnlockCost = Math.round(Number(t.coinUnlockCost));
        if (name.length < 2) throw new HttpError(400, 'INVALID_TIER_NAME', `Tier ${i + 1} needs a name.`);
        if (!Number.isFinite(priceCents) || priceCents < 100 || priceCents > 500_000) throw new HttpError(400, 'INVALID_PRICE', `Tier ${i + 1} price must be $1.00–$5,000.00.`);
        if (!Number.isFinite(coinUnlockCost) || coinUnlockCost < 1 || coinUnlockCost > 1_000_000) throw new HttpError(400, 'INVALID_COIN_COST', `Tier ${i + 1} coin cost must be 1–1,000,000.`);
        return { id: `tier_${user.id}_${i + 1}`, creatorId: user.id, name, priceCents, coinUnlockCost, active: t.active !== false };
      });
      store.creatorTiers = store.creatorTiers.filter((t) => t.creatorId !== user.id).concat(next);
      const base = next[0];
      user.subPriceCents = base.priceCents;
      auditFromReq(req, ctx, 'creator.tiers_update', 'creator_tiers', user.id, undefined, { tiers: next.map((t) => ({ name: t.name, priceCents: t.priceCents, coinUnlockCost: t.coinUnlockCost })) });
      res.json({ tiers: next });
    }),
  );

  return r;
}
