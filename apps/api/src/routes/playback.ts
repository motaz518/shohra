import { Router } from 'express';
import {
  ah,
  auditFromReq,
  clientIp,
  HttpError,
  optionalAuth,
  rateLimit,
  requireAuth,
  requirePerm,
  type AppContext,
  type AuthedRequest,
} from '../core';
import {
  hmacHex,
  randomId,
  signPlaybackToken,
  uuid,
  verifyPlaybackToken,
  type PlaybackTokenPayload,
} from '../security';
import { checkEntitlement, endLiveRoom, liveViewerCount } from '../services';
import type { ChatMessageRecord, LiveRoomRecord, MediaRecord, Store, UserRecord, WatermarkTraceRecord } from '../store';
import { liveCard } from './public';

export function watermarkLabel(user: UserRecord): string {
  const tail = user.id.replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase() || 'VIEWER';
  return `${user.name} · ${tail}`;
}

export function makeWatermarkCode(secret: string, viewerId: string, mediaId: string, jti: string): string {
  return 'WMT-' + hmacHex(secret, `${viewerId}:${mediaId}:${jti}`).slice(0, 10).toUpperCase();
}

export function playbackRouter(ctx: AppContext): Router {
  const { store, env } = ctx;
  const r = Router();

  /** Issue a short-lived, viewer-bound, watermarked manifest + segment token. */
  r.post(
    '/media/:id/playback',
    requireAuth(ctx),
    requirePerm('media.play'),
    rateLimit(ctx, 'playback', 240, 60_000),
    ah((req, res) => {
      const user = req.authUser!;
      const media = store.media.find((m) => m.id === req.params.id);
      if (!media) throw new HttpError(404, 'NOT_FOUND', 'Media not found.');
      if (media.status === 'takedown') {
        throw new HttpError(410, 'MEDIA_REMOVED', 'This media was removed after a moderation action.');
      }
      const decision = checkEntitlement(store, user, media);
      if (!decision.allowed) {
        if (media.status !== 'approved') throw new HttpError(403, 'MEDIA_NOT_AVAILABLE', 'This media is not published.');
        throw new HttpError(403, 'ENTITLEMENT_REQUIRED', 'An active subscription or unlock is required to play this media.', {
          requires: decision.requires,
          access: media.access,
        });
      }
      const now = Math.floor(Date.now() / 1000);
      const exp = now + env.PLAYBACK_TOKEN_TTL_SEC;
      const tokenJti = uuid();
      const traceCode = makeWatermarkCode(env.PLAYBACK_SIGNING_SECRET, user.id, media.id, tokenJti);
      const trace: WatermarkTraceRecord = {
        id: randomId('wmt'),
        code: traceCode,
        mediaId: media.id,
        viewerId: user.id,
        sessionId: req.authToken!.sid,
        ip: clientIp(req),
        tokenJti,
        issuedAt: new Date(now * 1000).toISOString(),
        expiresAt: new Date(exp * 1000).toISOString(),
      };
      store.watermarkTraces.push(trace);
      if (store.watermarkTraces.length > 1000) store.watermarkTraces.splice(0, store.watermarkTraces.length - 1000);

      const base: Omit<PlaybackTokenPayload, 'typ' | 'jti' | 'iat' | 'exp'> = {
        mediaId: media.id,
        viewerId: user.id,
        traceCode,
        sid: req.authToken!.sid,
      };
      const manifestToken = signPlaybackToken({ ...base, typ: 'manifest', jti: tokenJti, iat: now, exp }, env.PLAYBACK_SIGNING_SECRET);
      const segmentToken = signPlaybackToken({ ...base, typ: 'segment', jti: tokenJti, iat: now, exp }, env.PLAYBACK_SIGNING_SECRET);

      media.views += 1;
      store.metrics.cdnEgressBytes += Math.max(1, media.durationSec) * 150_000;
      ctx.bus.publish('media.view', { mediaId: media.id, views: media.views });

      res.setHeader('Cache-Control', 'private, no-store');
      res.json({
        mediaId: media.id,
        title: media.title,
        durationSec: media.durationSec,
        hue: media.hue,
        manifestUrl: `/api/playback/manifest/${media.id}?token=${encodeURIComponent(manifestToken)}`,
        segmentBase: `/api/playback/segment/${media.id}`,
        segmentToken,
        watermark: {
          viewerId: user.id,
          label: watermarkLabel(user),
          traceCode,
          notice: 'This stream is watermarked to your account. Sharing it is traceable.',
        },
        traceId: trace.id,
        expiresAt: new Date(exp * 1000).toISOString(),
        ttlSec: env.PLAYBACK_TOKEN_TTL_SEC,
        entitlement: decision.reason,
      });
    }),
  );

  /** Tokenized HLS manifest — re-checks entitlement, media status and watermark trace on every request. */
  r.get(
    '/playback/manifest/:mediaId',
    ah((req, res) => {
      const token = String(req.query.token ?? '');
      const payload = verifyPlaybackToken(token, env.PLAYBACK_SIGNING_SECRET);
      if (!payload || payload.typ !== 'manifest') throw new HttpError(401, 'PLAYBACK_TOKEN_INVALID', 'Playback token is invalid or expired.');
      if (payload.mediaId !== req.params.mediaId) throw new HttpError(403, 'TOKEN_MISMATCH', 'Token does not match this media.');
      const media = store.media.find((m) => m.id === payload.mediaId);
      if (!media) throw new HttpError(404, 'NOT_FOUND', 'Media not found.');
      const viewer = store.userById(payload.viewerId);
      if (!viewer || viewer.status === 'banned' || viewer.status === 'suspended') throw new HttpError(403, 'VIEWER_BLOCKED', 'Viewer is not active.');
      if (media.status === 'takedown') throw new HttpError(410, 'MEDIA_REMOVED', 'This media was removed.');
      const trace = store.watermarkTraces.find((t) => t.code === payload.traceCode);
      if (!trace || trace.revokedAt || new Date(trace.expiresAt).getTime() <= Date.now()) {
        throw new HttpError(401, 'TRACE_REVOKED', 'Watermark trace is no longer valid.');
      }
      const decision = checkEntitlement(store, viewer, media);
      if (!decision.allowed) throw new HttpError(403, 'ENTITLEMENT_REQUIRED', 'Entitlement check failed at manifest time.');
      if (media.status !== 'approved' && decision.reason !== 'owner' && decision.reason !== 'moderator') {
        throw new HttpError(403, 'MEDIA_NOT_AVAILABLE', 'This media is not published.');
      }
      const segCount = Math.max(2, Math.min(6, Math.ceil(media.durationSec / 6)));
      const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:7',
        '#EXT-X-TARGETDURATION:6',
        '#EXT-X-MEDIA-SEQUENCE:0',
        `#SHOHRA-WATERMARK:VIEWER=${payload.viewerId};TRACE=${payload.traceCode}`,
        `#EXT-X-KEY:METHOD=AES-128,URI="/api/playback/key/${media.id}?token=${encodeURIComponent(token)}"`,
      ];
      for (let i = 0; i < segCount; i++) {
        lines.push('#EXTINF:6.0,');
        lines.push(`/api/playback/segment/${media.id}/${i}?token=${encodeURIComponent(token)}`);
      }
      lines.push('#EXT-X-ENDLIST');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(lines.join('\n') + '\n');
    }),
  );

  r.get(
    '/playback/segment/:mediaId/:seq',
    ah((req, res) => {
      const token = String(req.query.token ?? '');
      const payload = verifyPlaybackToken(token, env.PLAYBACK_SIGNING_SECRET);
      if (!payload || (payload.typ !== 'segment' && payload.typ !== 'manifest')) {
        throw new HttpError(401, 'PLAYBACK_TOKEN_INVALID', 'Playback token is invalid or expired.');
      }
      if (payload.mediaId !== req.params.mediaId) throw new HttpError(403, 'TOKEN_MISMATCH', 'Token does not match this media.');
      const media = store.media.find((m) => m.id === payload.mediaId);
      if (!media) throw new HttpError(404, 'NOT_FOUND', 'Media not found.');
      if (media.status === 'takedown') throw new HttpError(410, 'MEDIA_REMOVED', 'This media was removed.');
      const viewer = store.userById(payload.viewerId);
      if (!viewer || viewer.status === 'banned' || viewer.status === 'suspended') throw new HttpError(403, 'VIEWER_BLOCKED', 'Viewer is not active.');
      const trace = store.watermarkTraces.find((t) => t.code === payload.traceCode);
      if (!trace || trace.revokedAt || new Date(trace.expiresAt).getTime() <= Date.now()) {
        throw new HttpError(401, 'TRACE_REVOKED', 'Watermark trace is no longer valid.');
      }
      const decision = checkEntitlement(store, viewer, media);
      if (!decision.allowed) throw new HttpError(403, 'ENTITLEMENT_REQUIRED', 'Entitlement check failed.');
      const seq = Math.max(0, Math.min(999, Number(req.params.seq) || 0));
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(`SHOHRA-SEGMENT media=${media.id} seq=${seq} viewer=${payload.viewerId} trace=${payload.traceCode}\n`);
    }),
  );

  /** Live room player: heartbeat gated by subscription, returns a short-lived live manifest URL. */
  r.post(
    '/live/:id/heartbeat',
    requireAuth(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const room = store.liveRooms.find((x) => x.id === req.params.id);
      if (!room) throw new HttpError(404, 'NOT_FOUND', 'Live room not found.');
      if (room.status === 'killed') throw new HttpError(410, 'LIVE_KILLED', 'This live stream was cut by moderation.');
      if (room.status !== 'live') throw new HttpError(409, 'LIVE_OFFLINE', 'This live stream is not running.');
      const allowed = canWatchLive(store, user, room);
      if (!allowed) throw new HttpError(403, 'ENTITLEMENT_REQUIRED', 'A subscription is required to watch this live stream.', { requires: 'subscription' });
      const nowMs = Date.now();
      store.liveViewerHeartbeats.set(`${room.id}:${user.id}`, { viewerId: user.id, roomId: room.id, lastSeenAt: nowMs });
      room.peakViewers = Math.max(room.peakViewers, store.liveRooms ? liveViewerCount(store, room, nowMs) : 0);
      const now = Math.floor(nowMs / 1000);
      const exp = now + 45;
      const payload: PlaybackTokenPayload = {
        typ: 'live',
        mediaId: room.id,
        viewerId: user.id,
        traceCode: 'LIVE',
        jti: uuid(),
        sid: req.authToken!.sid,
        iat: now,
        exp,
      };
      const token = signPlaybackToken(payload, env.PLAYBACK_SIGNING_SECRET);
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({
        roomId: room.id,
        viewers: liveViewerCount(store, room, nowMs),
        manifestUrl: `/api/playback/live/${room.id}?token=${encodeURIComponent(token)}`,
        expiresAt: new Date(exp * 1000).toISOString(),
        watermark: { viewerId: user.id, label: watermarkLabel(user) },
      });
    }),
  );

  r.get(
    '/playback/live/:roomId',
    ah((req, res) => {
      const payload = verifyPlaybackToken(String(req.query.token ?? ''), env.PLAYBACK_SIGNING_SECRET);
      if (!payload || payload.typ !== 'live' || payload.mediaId !== req.params.roomId) {
        throw new HttpError(401, 'PLAYBACK_TOKEN_INVALID', 'Live playback token is invalid or expired.');
      }
      const room = store.liveRooms.find((x) => x.id === req.params.roomId);
      if (!room) throw new HttpError(404, 'NOT_FOUND', 'Live room not found.');
      if (room.status === 'killed') throw new HttpError(410, 'LIVE_KILLED', 'This live stream was cut by moderation.');
      if (room.status !== 'live') throw new HttpError(410, 'LIVE_ENDED', 'This live stream has ended.');
      const viewer = store.userById(payload.viewerId);
      if (!viewer || viewer.status === 'banned' || viewer.status === 'suspended') throw new HttpError(403, 'VIEWER_BLOCKED', 'Viewer is not active.');
      if (!canWatchLive(store, viewer, room)) throw new HttpError(403, 'ENTITLEMENT_REQUIRED', 'A subscription is required to watch this live stream.');
      const seq = Math.floor(Date.now() / 2000);
      const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:9',
        '#EXT-X-TARGETDURATION:2',
        '#EXT-X-PART-INF:PART-TARGET=0.5',
        `#EXT-X-MEDIA-SEQUENCE:${seq}`,
        `#SHOHRA-WATERMARK:VIEWER=${payload.viewerId};TRACE=LIVE-${room.id}`,
        '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080',
        `${env.LIVE_HLS_BASE}/${room.id}/ll-hls.m3u8?st=${encodeURIComponent(String(req.query.token ?? '')).slice(0, 24)}`,
        '#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1280x720',
        `${env.LIVE_HLS_BASE}/${room.id}/ll-hls-720.m3u8?st=${encodeURIComponent(String(req.query.token ?? '')).slice(0, 24)}`,
      ];
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(lines.join('\n') + '\n');
    }),
  );

  // ---- Live chat ----
  r.get(
    '/live/:id/chat',
    optionalAuth(ctx),
    ah((req, res) => {
      const room = store.liveRooms.find((x) => x.id === req.params.id);
      if (!room) throw new HttpError(404, 'NOT_FOUND', 'Live room not found.');
      const viewer = req.authUser;
      const isPriv = !!viewer && (viewer.id === room.creatorId || viewer.role === 'MODERATOR' || viewer.role === 'ADMIN' || viewer.role === 'SUPER_ADMIN');
      const messages = store.chatMessages
        .filter((m) => m.roomId === room.id && !m.deleted && (!m.shadowed || isPriv || m.userId === viewer?.id))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(-100)
        .map((m) => ({ id: m.id, userId: m.userId, userName: m.userName, body: m.body, createdAt: m.createdAt, shadowed: !!m.shadowed && (isPriv || m.userId === viewer?.id) }));
      res.json({ messages, slowModeSec: room.slowModeSec, status: room.status });
    }),
  );

  r.post(
    '/live/:id/chat',
    requireAuth(ctx),
    rateLimit(ctx, 'chat', 60, 60_000),
    ah((req, res) => {
      const user = req.authUser!;
      const room = store.liveRooms.find((x) => x.id === req.params.id);
      if (!room) throw new HttpError(404, 'NOT_FOUND', 'Live room not found.');
      if (room.status !== 'live') throw new HttpError(409, 'LIVE_OFFLINE', 'Chat is closed because the stream is not live.');
      if (!canWatchLive(store, user, room)) throw new HttpError(403, 'ENTITLEMENT_REQUIRED', 'Subscribe to join this live chat.');
      const body = String(req.body?.body ?? '').trim();
      if (body.length < 1 || body.length > 300) throw new HttpError(400, 'INVALID_MESSAGE', 'Message must be 1–300 characters.');
      const isPriv = user.id === room.creatorId || user.role === 'MODERATOR' || user.role === 'ADMIN' || user.role === 'SUPER_ADMIN';
      const now = Date.now();
      if (room.slowModeSec > 0 && !isPriv) {
        const last = store.chatMessages.filter((m) => m.roomId === room.id && m.userId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        if (last && now - new Date(last.createdAt).getTime() < room.slowModeSec * 1000) {
          const retryAfter = Math.ceil((room.slowModeSec * 1000 - (now - new Date(last.createdAt).getTime())) / 1000);
          res.setHeader('Retry-After', String(retryAfter));
          throw new HttpError(429, 'SLOW_MODE', `Slow mode is on. Wait ${retryAfter}s.`, { retryAfter });
        }
      }
      const lower = body.toLowerCase();
      const trigger = POLICY_TRIGGERS.find((w) => lower.includes(w));
      const msg: ChatMessageRecord = {
        id: randomId('chat'),
        roomId: room.id,
        userId: user.id,
        userName: user.name,
        body,
        shadowed: user.status === 'shadow_restricted',
        createdAt: new Date(now).toISOString(),
      };
      store.chatMessages.push(msg);
      if (trigger) {
        // Instant auto-cut on policy trigger.
        msg.deleted = true;
        endLiveRoom(store, env, room, { status: 'killed', by: 'system', reason: `policy:auto_cut (${trigger})` }, ctx.bus);
        store.tickets.push({
          id: randomId('tkt'),
          type: 'policy',
          priority: 'urgent',
          subject: `Auto-cut live room: ${room.title}`,
          body: `Policy trigger "${trigger}" posted in chat by ${user.name}.`,
          reporter: 'policy-engine',
          targetType: 'live_room',
          targetId: room.id,
          status: 'open',
          createdAt: new Date(now).toISOString(),
        });
        store.audit({ actorId: 'system', actorRole: 'SYSTEM', action: 'live.kill', targetType: 'live_room', targetId: room.id, before: { status: 'live' }, after: { status: 'killed', reason: `policy:auto_cut (${trigger})` }, ip: clientIp(req) });
        ctx.bus.publish('live.kill', { roomId: room.id, reason: `policy:auto_cut (${trigger})`, auto: true });
        return res.status(201).json({ message: { ...msg, deleted: true, shadowed: false }, autoCut: true, room: liveCard(store, room) });
      }
      ctx.bus.publish('chat.message', { roomId: room.id, id: msg.id, userId: msg.userId, userName: msg.userName, body: msg.body });
      res.status(201).json({ message: msg, autoCut: false });
    }),
  );

  r.delete(
    '/live/:id/chat/:msgId',
    requireAuth(ctx),
    ah((req, res) => {
      const user = req.authUser!;
      const room = store.liveRooms.find((x) => x.id === req.params.id);
      if (!room) throw new HttpError(404, 'NOT_FOUND', 'Live room not found.');
      const allowed = user.id === room.creatorId || ['MODERATOR', 'ADMIN', 'SUPER_ADMIN'].includes(user.role);
      if (!allowed) throw new HttpError(403, 'FORBIDDEN', 'Only the host or a moderator can remove chat messages.');
      const msg = store.chatMessages.find((m) => m.id === req.params.msgId && m.roomId === room.id);
      if (!msg) throw new HttpError(404, 'NOT_FOUND', 'Message not found.');
      msg.deleted = true;
      msg.deletedBy = user.id;
      auditFromReq(req, ctx, 'live.chat.delete', 'chat_message', msg.id, { body: msg.body }, { deleted: true });
      res.json({ ok: true });
    }),
  );

  return r;
}

export function canWatchLive(store: Store, user: UserRecord | undefined, room: LiveRoomRecord): boolean {
  if (room.access === 'free') return true;
  if (!user) return false;
  if (user.id === room.creatorId) return true;
  if (['MODERATOR', 'ADMIN', 'SUPER_ADMIN'].includes(user.role)) return true;
  return !!store.activeSubscription(user.id, room.creatorId);
}

export const POLICY_TRIGGERS = ['leak the', 'doxx', 'swat', 'cp link', 'kill yourself'];
