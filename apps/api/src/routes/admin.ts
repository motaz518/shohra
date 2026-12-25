import { Router } from 'express';
import { can, ROLES, type Role } from '@shohra/shared';
import {
  ah,
  auditFromReq,
  guardFlag,
  HttpError,
  requireAuth,
  requirePerm,
  roleRank,
  type AppContext,
  type AuthedRequest,
} from '../core';
import { getKpis, getSystemHealth, getTimeseries } from '../analytics';
import { postPayoutLedger, postRefundLedger } from '../money';
import { trialBalance } from '../ledger';
import { randomId } from '../security';
import { endLiveRoom, expireInvoiceIfDue, liveViewerCount, refundPayment, simulateFeeSplit } from '../services';
import { toUserDTO, type PayoutRecord, type Store, type UserRecord } from '../store';
import type { Rail } from '@shohra/shared';

function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows: Array<Record<string, unknown>>, columns: string[]): string {
  const head = columns.join(',');
  const body = rows.map((row) => columns.map((c) => csvEscape(row[c])).join(',')).join('\n');
  return `${head}\n${body}\n`;
}

function creatorName(store: Store, id: string): string {
  return store.userById(id)?.name ?? id;
}

export function adminRouter(ctx: AppContext): Router {
  const { store, env } = ctx;
  const r = Router();
  r.use('/admin', requireAuth(ctx));

  // =========================================================================
  // Dashboard
  // =========================================================================
  r.get(
    '/admin/overview',
    requirePerm('dashboard.admin'),
    ah((_req, res) => {
      const kpis = getKpis(store);
      res.json({
        kpis,
        timeseries: getTimeseries(store, 14),
        liveRooms: store.liveRooms
          .filter((x) => x.status === 'live' || x.status === 'killed' || x.status === 'ended')
          .sort((a, b) => Number(b.status === 'live') - Number(a.status === 'live') || (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))
          .slice(0, 6)
          .map((x) => ({ ...x, ingestKey: undefined, creatorName: creatorName(store, x.creatorId), viewers: liveViewerCount(store, x) })),
        reviewQueue: store.media.filter((m) => m.status === 'pending_review').length,
        failedWebhooks: [...store.webhookEvents.values()].filter((e) => e.status === 'failed').length,
        flags: store.featureFlags,
        recentAudit: store.auditLogs.slice(-6).reverse(),
        crypto: {
          pending: store.cryptoInvoices.filter((i) => i.status === 'pending' || i.status === 'confirming').length,
          settled: store.cryptoInvoices.filter((i) => i.status === 'settled').length,
        },
        payouts: {
          pending: store.payouts.filter((p) => p.status === 'pending').length,
          held: store.payouts.filter((p) => p.status === 'held').length,
          released: store.payouts.filter((p) => p.status === 'released').length,
        },
      });
    }),
  );

  r.get(
    '/admin/timeseries',
    requirePerm('dashboard.admin'),
    ah((req, res) => {
      const days = Math.max(7, Math.min(30, Number(req.query.days) || 14));
      res.json({ series: getTimeseries(store, days) });
    }),
  );

  // =========================================================================
  // Users, sessions & KYC
  // =========================================================================
  r.get(
    '/admin/users',
    requirePerm('users.read'),
    ah((req, res) => {
      const q = String(req.query.q ?? '').trim().toLowerCase();
      const role = String(req.query.role ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const page = Math.max(1, Number(req.query.page) || 1);
      const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize) || 25));
      let users = store.users.slice();
      if (q) users = users.filter((u) => u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q) || u.handle.toLowerCase().includes(q) || u.id.toLowerCase().includes(q));
      if (role) users = users.filter((u) => u.role === role);
      if (status) users = users.filter((u) => u.status === status);
      const total = users.length;
      const items = users.slice((page - 1) * pageSize, page * pageSize).map((u) => ({
        ...toUserDTO(u),
        activeSessions: store.sessions.filter((s) => s.userId === u.id && !s.revokedAt && new Date(s.expiresAt).getTime() > Date.now()).length,
        subscriptions: store.subscriptions.filter((s) => s.subscriberId === u.id && s.status === 'active').length,
        payoutBlocked: !!store.isCreatorPayoutBlocked(u.id),
      }));
      res.json({ users: items, total, page, pageSize });
    }),
  );

  r.get(
    '/admin/users/:id',
    requirePerm('users.read'),
    ah((req, res) => {
      const user = store.userById(String(req.params.id));
      if (!user) throw new HttpError(404, 'NOT_FOUND', 'User not found.');
      res.json({
        user: { ...toUserDTO(user), payoutBlocked: !!store.isCreatorPayoutBlocked(user.id) },
        sessions: store.sessions.filter((s) => s.userId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20),
        revocations: store.sessionRevocations.filter((x) => x.userId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20),
        kycCases: store.kycCases.filter((k) => k.userId === user.id),
        payments: store.payments.filter((p) => p.userId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10),
        activeSubscription: store.subscriptions.find((s) => s.subscriberId === user.id && s.status === 'active') ?? null,
      });
    }),
  );

  const manageUser = (action: string) => {
    if (action === 'suspend' || action === 'shadow_restrict' || action === 'reactivate') return 'users.restrict' as const;
    if (action === 'ban') return 'users.ban' as const;
    return null;
  };

  r.patch(
    '/admin/users/:id',
    ah((req, res) => {
      const actor = req.authUser!;
      const action = String(req.body?.action ?? '');
      const perm = manageUser(action);
      if (!perm) throw new HttpError(400, 'INVALID_ACTION', 'Action must be suspend, ban, shadow_restrict or reactivate.');
      if (!can(actor.role, perm)) throw new HttpError(403, 'FORBIDDEN', `Missing permission: ${perm}`);
      const target = store.userById(String(req.params.id));
      if (!target) throw new HttpError(404, 'NOT_FOUND', 'User not found.');
      if (target.id === actor.id) throw new HttpError(400, 'CANNOT_TARGET_SELF', 'You cannot change your own account status.');
      if (roleRank(actor.role) <= roleRank(target.role)) {
        throw new HttpError(403, 'ROLE_HIERARCHY', 'You cannot modify a user with an equal or higher role.');
      }
      const before = { status: target.status, statusReason: target.statusReason ?? null };
      const reason = String(req.body?.reason ?? '').trim().slice(0, 300);
      if (action === 'suspend' || action === 'ban') {
        if (reason.length < 3) throw new HttpError(400, 'REASON_REQUIRED', 'Give a reason for this action.');
        target.status = action === 'ban' ? 'banned' : 'suspended';
        target.statusReason = reason;
        // Force-revoke every active session and JWT immediately.
        revokeAllSessions(store, target.id, actor.id, reason);
        auditFromReq(req, ctx, action === 'ban' ? 'user.ban' : 'user.restrict', 'user', target.id, before, { status: target.status, statusReason: reason });
        ctx.bus.publish('user.status', { userId: target.id, status: target.status });
      } else if (action === 'shadow_restrict') {
        if (reason.length < 3) throw new HttpError(400, 'REASON_REQUIRED', 'Give a reason for this action.');
        target.status = 'shadow_restricted';
        target.statusReason = reason;
        auditFromReq(req, ctx, 'user.restrict', 'user', target.id, before, { status: target.status, statusReason: reason });
      } else {
        target.status = 'active';
        target.statusReason = undefined;
        auditFromReq(req, ctx, 'user.reactivate', 'user', target.id, before, { status: 'active' });
      }
      res.json({ user: toUserDTO(target) });
    }),
  );

  r.post(
    '/admin/users/:id/revoke-sessions',
    requirePerm('sessions.revoke'),
    ah((req, res) => {
      const actor = req.authUser!;
      const target = store.userById(String(req.params.id));
      if (!target) throw new HttpError(404, 'NOT_FOUND', 'User not found.');
      if (target.id !== actor.id && roleRank(actor.role) <= roleRank(target.role)) {
        throw new HttpError(403, 'ROLE_HIERARCHY', 'You cannot revoke sessions for a user with an equal or higher role.');
      }
      const reason = String(req.body?.reason ?? 'Administrative session revocation').slice(0, 200);
      const count = revokeAllSessions(store, target.id, actor.id, reason);
      auditFromReq(req, ctx, 'session.revoke', 'user', target.id, undefined, { scope: 'all', revokedSessions: count, reason });
      res.json({ ok: true, revokedSessions: count });
    }),
  );

  r.patch(
    '/admin/users/:id/risk-flags',
    requirePerm('users.restrict'),
    ah((req, res) => {
      const actor = req.authUser!;
      const target = store.userById(String(req.params.id));
      if (!target) throw new HttpError(404, 'NOT_FOUND', 'User not found.');
      if (target.id !== actor.id && roleRank(actor.role) <= roleRank(target.role)) {
        throw new HttpError(403, 'ROLE_HIERARCHY', 'You cannot modify a user with an equal or higher role.');
      }
      const raw: unknown = req.body?.flags;
      if (!Array.isArray(raw)) throw new HttpError(400, 'INVALID_FLAGS', 'flags must be an array of strings.');
      const flags = [...new Set(raw.map((x) => String(x).trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 12);
      const before = { riskFlags: [...target.riskFlags] };
      target.riskFlags = flags;
      auditFromReq(req, ctx, 'user.risk_flag', 'user', target.id, before, { riskFlags: flags });
      res.json({ user: toUserDTO(target) });
    }),
  );

  r.post(
    '/admin/users/:id/role',
    requirePerm('users.role'),
    ah((req, res) => {
      const actor = req.authUser!;
      const target = store.userById(String(req.params.id));
      if (!target) throw new HttpError(404, 'NOT_FOUND', 'User not found.');
      const role = String(req.body?.role ?? '').toUpperCase();
      if (!(ROLES as readonly string[]).includes(role)) throw new HttpError(400, 'INVALID_ROLE', `Role must be one of ${ROLES.join(', ')}.`);
      if (target.id === actor.id) throw new HttpError(400, 'CANNOT_TARGET_SELF', 'You cannot change your own role.');
      if (target.role === 'SUPER_ADMIN' && store.users.filter((u) => u.role === 'SUPER_ADMIN' && u.status === 'active').length <= 1) {
        throw new HttpError(409, 'LAST_SUPER_ADMIN', 'The last super admin cannot be demoted.');
      }
      const before = { role: target.role };
      target.role = role as Role;
      if (role === 'CREATOR' && target.subPriceCents === undefined) target.subPriceCents = 999;
      revokeAllSessions(store, target.id, actor.id, 'Role changed');
      auditFromReq(req, ctx, 'user.role_change', 'user', target.id, before, { role });
      res.json({ user: toUserDTO(target) });
    }),
  );

  r.get(
    '/admin/sessions',
    requirePerm('users.read'),
    ah((_req, res) => {
      const sessions = store.sessions
        .slice()
        .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
        .slice(0, 100)
        .map((s) => {
          const u = store.userById(s.userId);
          return { ...s, userName: u?.name ?? s.userId, userRole: u?.role ?? '', active: !s.revokedAt && new Date(s.expiresAt).getTime() > Date.now() };
        });
      res.json({ sessions });
    }),
  );

  r.delete(
    '/admin/sessions/:sid',
    requirePerm('sessions.revoke'),
    ah((req, res) => {
      const session = store.sessions.find((s) => s.sid === req.params.sid);
      if (!session) throw new HttpError(404, 'NOT_FOUND', 'Session not found.');
      const actor = req.authUser!;
      const target = store.userById(session.userId);
      if (target && target.id !== actor.id && roleRank(actor.role) <= roleRank(target.role)) {
        throw new HttpError(403, 'ROLE_HIERARCHY', 'You cannot revoke sessions for a user with an equal or higher role.');
      }
      if (!session.revokedAt) {
        session.revokedAt = new Date().toISOString();
        store.sessionRevocations.push({ id: randomId('rev'), userId: session.userId, scope: 'session', sid: session.sid, reason: 'admin revoke', revokedBy: actor.id, createdAt: new Date().toISOString() });
      }
      auditFromReq(req, ctx, 'session.revoke', 'session', session.sid, undefined, { userId: session.userId });
      res.json({ ok: true });
    }),
  );

  r.get(
    '/admin/kyc',
    requirePerm('kyc.review'),
    ah((_req, res) => {
      const cases = store.kycCases
        .slice()
        .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
        .map((k) => {
          const u = store.userById(k.userId);
          return { ...k, userName: u?.name ?? k.userId, userEmail: u?.email ?? '', userHandle: u?.handle ?? '', riskFlags: u?.riskFlags ?? [], userStatus: u?.status ?? 'unknown' };
        });
      res.json({ cases });
    }),
  );

  r.post(
    '/admin/kyc/:id/decision',
    requirePerm('kyc.review'),
    ah((req, res) => {
      const kase = store.kycCases.find((k) => k.id === req.params.id);
      if (!kase) throw new HttpError(404, 'NOT_FOUND', 'KYC case not found.');
      const decision = String(req.body?.decision ?? '');
      if (decision !== 'approve' && decision !== 'reject') throw new HttpError(400, 'INVALID_DECISION', 'Decision must be approve or reject.');
      if (kase.status !== 'pending') throw new HttpError(409, 'ALREADY_DECIDED', `Case is already ${kase.status}.`);
      const user = store.userById(kase.userId);
      if (!user) throw new HttpError(404, 'NOT_FOUND', 'User not found.');
      const before = { kycStatus: user.kycStatus, caseStatus: kase.status };
      const note = String(req.body?.note ?? '').trim().slice(0, 300);
      kase.status = decision === 'approve' ? 'approved' : 'rejected';
      kase.decidedBy = req.authUser!.id;
      kase.decidedAt = new Date().toISOString();
      kase.note = note || undefined;
      user.kycStatus = kase.status;
      auditFromReq(req, ctx, decision === 'approve' ? 'kyc.approve' : 'kyc.reject', 'kyc_case', kase.id, before, { kycStatus: user.kycStatus, note });
      res.json({ case: kase, user: toUserDTO(user) });
    }),
  );

  // =========================================================================
  // Feature flags & overrides (kill switches)
  // =========================================================================
  r.get(
    '/admin/flags',
    requirePerm('flags.manage'),
    ah((_req, res) => {
      res.json({ flags: store.featureFlags, overrides: store.adminOverrides.filter((o) => o.active) });
    }),
  );

  r.patch(
    '/admin/flags/:key',
    requirePerm('flags.manage'),
    ah((req, res) => {
      const flag = store.featureFlags.find((f) => f.key === req.params.key);
      if (!flag) throw new HttpError(404, 'NOT_FOUND', 'Feature flag not found.');
      if (typeof req.body?.enabled !== 'boolean') throw new HttpError(400, 'INVALID_STATE', 'enabled must be a boolean.');
      const before = { enabled: flag.enabled };
      flag.enabled = req.body.enabled;
      flag.updatedAt = new Date().toISOString();
      flag.updatedBy = req.authUser!.id;
      auditFromReq(req, ctx, 'flag.toggle', 'feature_flag', flag.key, before, { enabled: flag.enabled });
      ctx.bus.publish('flag.toggle', { key: flag.key, enabled: flag.enabled });
      res.json({ flag });
    }),
  );

  r.get(
    '/admin/overrides',
    requirePerm('flags.manage'),
    ah((_req, res) => {
      res.json({ overrides: store.adminOverrides });
    }),
  );

  r.post(
    '/admin/overrides',
    requirePerm('overrides.manage'),
    ah((req, res) => {
      const scope = String(req.body?.scope ?? 'creator_payout');
      const targetId = String(req.body?.targetId ?? '');
      const action = String(req.body?.action ?? 'block');
      const reason = String(req.body?.reason ?? '').trim().slice(0, 300);
      if (scope !== 'creator_payout') throw new HttpError(400, 'INVALID_SCOPE', 'Only creator_payout overrides are supported.');
      if (action !== 'block') throw new HttpError(400, 'INVALID_ACTION', 'Action must be block.');
      if (reason.length < 3) throw new HttpError(400, 'REASON_REQUIRED', 'Give a reason for this override.');
      const creator = store.userById(targetId);
      if (!creator || creator.role !== 'CREATOR') throw new HttpError(404, 'CREATOR_NOT_FOUND', 'Creator not found.');
      if (store.isCreatorPayoutBlocked(targetId)) throw new HttpError(409, 'ALREADY_BLOCKED', 'Creator payouts are already blocked.');
      const override = { id: randomId('ovr'), scope: 'creator_payout' as const, targetId, action: 'block' as const, reason, active: true, createdBy: req.authUser!.id, createdAt: new Date().toISOString() };
      store.adminOverrides.push(override);
      auditFromReq(req, ctx, 'override.create', 'admin_override', override.id, undefined, { scope, targetId, action, reason });
      ctx.bus.publish('override.create', { overrideId: override.id, creatorId: targetId });
      res.status(201).json({ override });
    }),
  );

  r.delete(
    '/admin/overrides/:id',
    requirePerm('overrides.manage'),
    ah((req, res) => {
      const o = store.adminOverrides.find((x) => x.id === req.params.id);
      if (!o) throw new HttpError(404, 'NOT_FOUND', 'Override not found.');
      if (!o.active) throw new HttpError(409, 'ALREADY_REVOKED', 'Override is already inactive.');
      o.active = false;
      o.revokedBy = req.authUser!.id;
      o.revokedAt = new Date().toISOString();
      auditFromReq(req, ctx, 'override.revoke', 'admin_override', o.id, { active: true }, { active: false });
      res.json({ override: o });
    }),
  );

  // =========================================================================
  // Review queue & watermark leak traces
  // =========================================================================
  r.get(
    '/admin/review',
    requirePerm('media.review'),
    ah((_req, res) => {
      const media = store.media
        .filter((m) => m.status === 'pending_review' || m.status === 'blurred')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((m) => ({
          ...m,
          creatorName: creatorName(store, m.creatorId),
          creatorHandle: store.userById(m.creatorId)?.handle ?? '',
          traces: store.watermarkTraces.filter((t) => t.mediaId === m.id).length,
        }));
      const counts = {
        pending_review: store.media.filter((m) => m.status === 'pending_review').length,
        blurred: store.media.filter((m) => m.status === 'blurred').length,
        takedown: store.media.filter((m) => m.status === 'takedown').length,
        approved: store.media.filter((m) => m.status === 'approved').length,
      };
      res.json({ media, counts });
    }),
  );

  r.post(
    '/admin/media/:id/moderate',
    requirePerm('media.review'),
    ah((req, res) => {
      const actor = req.authUser!;
      const media = store.media.find((m) => m.id === req.params.id);
      if (!media) throw new HttpError(404, 'NOT_FOUND', 'Media not found.');
      const action = String(req.body?.action ?? '');
      if (!['approve', 'blur', 'takedown'].includes(action)) throw new HttpError(400, 'INVALID_ACTION', 'Action must be approve, blur or takedown.');
      if (action === 'takedown' && !can(actor.role, 'media.takedown')) throw new HttpError(403, 'FORBIDDEN', 'Missing permission: media.takedown');
      const note = String(req.body?.note ?? '').trim().slice(0, 300);
      const before = { status: media.status };
      media.status = action === 'approve' ? 'approved' : action === 'blur' ? 'blurred' : 'takedown';
      media.moderatedBy = actor.id;
      media.moderatedAt = new Date().toISOString();
      media.moderationNote = note || undefined;
      if (action === 'takedown') {
        const now = new Date().toISOString();
        for (const t of store.watermarkTraces) if (t.mediaId === media.id && !t.revokedAt) t.revokedAt = now;
      }
      auditFromReq(req, ctx, action === 'takedown' ? 'media.takedown' : 'media.moderate', 'media', media.id, before, { status: media.status, note });
      ctx.bus.publish('media.moderate', { mediaId: media.id, status: media.status, action });
      res.json({ media });
    }),
  );

  r.get(
    '/admin/watermark-traces',
    requirePerm('media.review'),
    ah((req, res) => {
      const mediaId = typeof req.query.mediaId === 'string' ? req.query.mediaId : undefined;
      let traces = store.watermarkTraces.slice();
      if (mediaId) traces = traces.filter((t) => t.mediaId === mediaId);
      const counts = new Map<string, number>();
      for (const t of traces) counts.set(t.mediaId, (counts.get(t.mediaId) ?? 0) + 1);
      const items = traces
        .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
        .slice(0, 200)
        .map((t) => {
          const viewer = store.userById(t.viewerId);
          const media = store.media.find((m) => m.id === t.mediaId);
          const db = store.userById(media?.creatorId ?? '');
          return {
            ...t,
            viewerName: viewer?.name ?? t.viewerId,
            viewerStatus: viewer?.status ?? 'external',
            viewerRiskFlags: viewer?.riskFlags ?? [],
            mediaTitle: media?.title ?? t.mediaId,
            creatorName: db?.name ?? '',
            expires: new Date(t.expiresAt).getTime() <= Date.now(),
            leaked: new Date(t.expiresAt).getTime() <= Date.now() && !t.revokedAt,
          };
        });
      res.json({ traces: items });
    }),
  );

  // =========================================================================
  // Live operations
  // =========================================================================
  r.get(
    '/admin/live',
    requirePerm('live.view'),
    ah((_req, res) => {
      const rooms = store.liveRooms
        .slice()
        .sort((a, b) => Number(b.status === 'live') - Number(a.status === 'live') || b.createdAt.localeCompare(a.createdAt))
        .map((x) => ({ ...x, creatorName: creatorName(store, x.creatorId), viewers: liveViewerCount(store, x), killedByName: x.killedBy ? (store.userById(x.killedBy)?.name ?? x.killedBy) : null }));
      res.json({ rooms });
    }),
  );

  r.post(
    '/admin/live/:id/kill',
    requirePerm('live.kill'),
    ah((req, res) => {
      const room = store.liveRooms.find((x) => x.id === req.params.id);
      if (!room) throw new HttpError(404, 'NOT_FOUND', 'Live room not found.');
      if (room.status !== 'live') throw new HttpError(409, 'NOT_LIVE', `Room is ${room.status}.`);
      const reason = String(req.body?.reason ?? '').trim().slice(0, 300);
      if (reason.length < 3) throw new HttpError(400, 'REASON_REQUIRED', 'Give a reason for the kill switch.');
      endLiveRoom(store, env, room, { status: 'killed', by: req.authUser!.id, reason }, ctx.bus);
      auditFromReq(req, ctx, 'live.kill', 'live_room', room.id, { status: 'live' }, { status: 'killed', reason });
      res.json({ room: { ...room, viewers: 0 }, killed: true });
    }),
  );

  // =========================================================================
  // Tickets (DMCA / policy)
  // =========================================================================
  r.get(
    '/admin/tickets',
    requirePerm('tickets.manage'),
    ah((_req, res) => {
      const tickets = store.tickets
        .slice()
        .sort((a, b) => Number(a.status === 'open') - Number(b.status === 'open') || b.createdAt.localeCompare(a.createdAt))
        .map((t) => ({ ...t, resolvedByName: t.resolvedBy ? creatorName(store, t.resolvedBy) : null }));
      res.json({ tickets, open: tickets.filter((t) => t.status === 'open').length });
    }),
  );

  r.post(
    '/admin/tickets/:id/resolve',
    requirePerm('tickets.manage'),
    ah((req, res) => {
      const actor = req.authUser!;
      const ticket = store.tickets.find((t) => t.id === req.params.id);
      if (!ticket) throw new HttpError(404, 'NOT_FOUND', 'Ticket not found.');
      if (ticket.status !== 'open') throw new HttpError(409, 'ALREADY_CLOSED', `Ticket is already ${ticket.status}.`);
      const resolution = String(req.body?.resolution ?? '').trim().slice(0, 500);
      if (resolution.length < 3) throw new HttpError(400, 'RESOLUTION_REQUIRED', 'Write a short resolution.');
      const outcome = req.body?.status === 'dismissed' ? 'dismissed' : 'resolved';
      const takedown = req.body?.takedownTarget === true;
      if (takedown && !can(actor.role, 'media.takedown')) throw new HttpError(403, 'FORBIDDEN', 'Missing permission: media.takedown');
      if (takedown && ticket.targetType === 'media') {
        const media = store.media.find((m) => m.id === ticket.targetId);
        if (media && media.status !== 'takedown') {
          const before = { status: media.status };
          media.status = 'takedown';
          media.moderatedBy = actor.id;
          media.moderatedAt = new Date().toISOString();
          media.moderationNote = `Ticket ${ticket.id}: ${resolution}`;
          const now = new Date().toISOString();
          for (const t of store.watermarkTraces) if (t.mediaId === media.id && !t.revokedAt) t.revokedAt = now;
          auditFromReq(req, ctx, 'media.takedown', 'media', media.id, before, { status: 'takedown', note: media.moderationNote });
          ctx.bus.publish('media.moderate', { mediaId: media.id, status: 'takedown' });
        }
      }
      const before = { status: ticket.status };
      ticket.status = outcome;
      ticket.resolution = resolution;
      ticket.resolvedBy = actor.id;
      ticket.resolvedAt = new Date().toISOString();
      auditFromReq(req, ctx, 'ticket.resolve', 'ticket', ticket.id, before, { status: ticket.status, resolution, takedownTarget: takedown });
      res.json({ ticket });
    }),
  );

  // =========================================================================
  // Financial & ledger console
  // =========================================================================
  r.get(
    '/admin/ledger',
    requirePerm('ledger.read'),
    ah((req, res) => {
      const account = String(req.query.account ?? '');
      const refType = String(req.query.refType ?? '');
      const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 60));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      let entries = store.journalEntries.slice();
      if (account) entries = entries.filter((e) => e.lines.some((l) => l.account === account));
      if (refType) entries = entries.filter((e) => e.refType === refType);
      entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const tb = trialBalance(store);
      res.json({
        entries: entries.slice(offset, offset + limit),
        total: entries.length,
        limit,
        offset,
        trialBalance: tb,
        accounts: tb.rows,
      });
    }),
  );

  r.get(
    '/admin/finance/reconciliation',
    requirePerm('finance.read'),
    ah((_req, res) => {
      const rails: Rail[] = ['card', 'crypto', 'wallet'];
      const railsOut = rails.map((rail) => {
        const pays = store.payments.filter((p) => p.rail === rail && p.status !== 'pending' && p.status !== 'failed');
        const gross = pays.reduce((a, p) => a + p.amountCents, 0);
        const refunded = store.payments.filter((p) => p.rail === rail).reduce((a, p) => a + (p.refundedCents ?? 0), 0);
        const disputed = pays.filter((p) => p.status === 'disputed').reduce((a, p) => a + p.amountCents, 0);
        const fees = pays.reduce((a, p) => {
          const split = simulateFeeSplit(env, { amountCents: p.amountCents, rail });
          return a + split.processorFeeCents;
        }, 0);
        return { rail, count: pays.length, grossCents: gross, refundedCents: refunded, disputedCents: disputed, processorFeesCents: fees, netCents: gross - refunded - disputed - fees };
      });
      const invoices = store.cryptoInvoices.slice();
      for (const inv of invoices) expireInvoiceIfDue(inv);
      const cryptoSettlement = {
        pending: invoices.filter((i) => i.status === 'pending').length,
        confirming: invoices.filter((i) => i.status === 'confirming').length,
        settled: invoices.filter((i) => i.status === 'settled').length,
        expired: invoices.filter((i) => i.status === 'expired').length,
        underpaid: invoices.filter((i) => i.status === 'underpaid').length,
        pendingCents: invoices.filter((i) => i.status === 'pending' || i.status === 'confirming').reduce((a, i) => a + i.amountCents, 0),
        settledCents: invoices.filter((i) => i.status === 'settled').reduce((a, i) => a + i.amountCents, 0),
        invoices: invoices.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 40),
      };
      const payouts = {
        pendingCents: store.payouts.filter((p) => p.status === 'pending').reduce((a, p) => a + p.amountCents, 0),
        heldCents: store.payouts.filter((p) => p.status === 'held').reduce((a, p) => a + p.amountCents, 0),
        releasedCents: store.payouts.filter((p) => p.status === 'released').reduce((a, p) => a + p.amountCents, 0),
        inBatchCents: store.payouts.filter((p) => p.status === 'in_batch').reduce((a, p) => a + p.amountCents, 0),
        paidCents: store.payouts.filter((p) => p.status === 'paid').reduce((a, p) => a + p.amountCents, 0),
      };
      const tb = trialBalance(store);
      res.json({ rails: railsOut, crypto: cryptoSettlement, payouts, ledger: { balanced: tb.balanced, totalDebitCents: tb.totalDebitCents, totalCreditCents: tb.totalCreditCents }, chargebacks: { count: store.payments.filter((p) => p.status === 'disputed').length, amountCents: store.payments.filter((p) => p.status === 'disputed').reduce((a, p) => a + p.amountCents, 0) } });
    }),
  );

  r.get(
    '/admin/payouts',
    requirePerm('finance.read'),
    ah((_req, res) => {
      const payouts = store.payouts
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((p) => {
          const creator = store.userById(p.creatorId);
          return { ...p, creatorName: creator?.name ?? p.creatorId, creatorHandle: creator?.handle ?? '', kycStatus: creator?.kycStatus ?? 'none', creatorStatus: creator?.status ?? 'unknown', payoutBlocked: !!store.isCreatorPayoutBlocked(p.creatorId) };
        });
      const batches = store.payoutBatches.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const flagEnabled = store.isFlagEnabled('creator_payouts');
      res.json({ payouts, batches, flagEnabled });
    }),
  );

  r.post(
    '/admin/payouts/:id/hold',
    requirePerm('finance.payouts.manage'),
    ah((req, res) => {
      const payout = store.payouts.find((p) => p.id === req.params.id);
      if (!payout) throw new HttpError(404, 'NOT_FOUND', 'Payout not found.');
      if (payout.status !== 'pending' && payout.status !== 'released') throw new HttpError(409, 'INVALID_STATE', `Cannot hold a payout that is ${payout.status}.`);
      const reason = String(req.body?.reason ?? '').trim().slice(0, 300);
      if (reason.length < 3) throw new HttpError(400, 'REASON_REQUIRED', 'Give a reason for the hold.');
      const before = { status: payout.status };
      payout.status = 'held';
      payout.holdReason = reason;
      auditFromReq(req, ctx, 'payout.hold', 'payout', payout.id, before, { status: 'held', holdReason: reason });
      res.json({ payout });
    }),
  );

  r.post(
    '/admin/payouts/:id/release',
    requirePerm('finance.payouts.manage'),
    guardFlag(ctx, 'creator_payouts'),
    ah((req, res) => {
      const payout = store.payouts.find((p) => p.id === req.params.id);
      if (!payout) throw new HttpError(404, 'NOT_FOUND', 'Payout not found.');
      if (payout.status !== 'held' && payout.status !== 'pending') throw new HttpError(409, 'INVALID_STATE', `Cannot release a payout that is ${payout.status}.`);
      const check = payoutEligibility(store, payout);
      if (!check.ok) throw new HttpError(check.status, check.code, check.message, check.extra);
      const before = { status: payout.status, holdReason: payout.holdReason ?? null };
      payout.status = 'released';
      payout.holdReason = undefined;
      payout.releasedAt = new Date().toISOString();
      auditFromReq(req, ctx, 'payout.release', 'payout', payout.id, before, { status: 'released' });
      res.json({ payout });
    }),
  );

  r.post(
    '/admin/payouts/batch',
    requirePerm('finance.payouts.manage'),
    guardFlag(ctx, 'creator_payouts'),
    ah((req, res) => {
      const ids: string[] | null = Array.isArray(req.body?.payoutIds) ? req.body.payoutIds.map(String) : null;
      const candidates = store.payouts.filter((p) => (ids ? ids.includes(p.id) : p.status === 'released'));
      if (candidates.length === 0) throw new HttpError(400, 'NO_PAYOUTS', 'No eligible payouts to batch. Release payouts first.');
      const invalid: Array<{ id: string; code: string }> = [];
      for (const p of candidates) {
        if (p.status !== 'released') {
          invalid.push({ id: p.id, code: 'NOT_RELEASED' });
          continue;
        }
        const check = payoutEligibility(store, p);
        if (!check.ok) invalid.push({ id: p.id, code: check.code });
      }
      if (invalid.length > 0) throw new HttpError(409, 'PAYOUTS_INELIGIBLE', 'Some payouts cannot be batched.', { invalid });
      const batch = {
        id: `pb_${randomId('b').slice(2)}`,
        status: 'processing' as const,
        totalCents: candidates.reduce((a, p) => a + p.amountCents, 0),
        payoutCount: candidates.length,
        createdBy: req.authUser!.id,
        createdAt: new Date().toISOString(),
      };
      store.payoutBatches.push(batch);
      for (const p of candidates) {
        p.status = 'in_batch';
        p.batchId = batch.id;
      }
      auditFromReq(req, ctx, 'payout.batch', 'payout_batch', batch.id, undefined, { totalCents: batch.totalCents, payoutIds: candidates.map((p) => p.id) });
      res.status(201).json({ batch, payouts: candidates });
    }),
  );

  r.post(
    '/admin/payouts/batches/:id/pay',
    requirePerm('finance.payouts.manage'),
    guardFlag(ctx, 'creator_payouts'),
    ah((req, res) => {
      const batch = store.payoutBatches.find((b) => b.id === req.params.id);
      if (!batch) throw new HttpError(404, 'NOT_FOUND', 'Batch not found.');
      if (batch.status !== 'processing') throw new HttpError(409, 'INVALID_STATE', `Batch is ${batch.status}.`);
      const payouts = store.payouts.filter((p) => p.batchId === batch.id && p.status === 'in_batch');
      const now = new Date().toISOString();
      for (const p of payouts) {
        const check = payoutEligibility(store, p);
        if (!check.ok) throw new HttpError(check.status, check.code, check.message, check.extra);
        p.status = 'paid';
        p.paidAt = now;
        postPayoutLedger(store, p.id, p.creatorId, p.amountCents, req.authUser!.id);
      }
      batch.status = 'paid';
      batch.paidAt = now;
      auditFromReq(req, ctx, 'payout.paid', 'payout_batch', batch.id, { status: 'processing' }, { status: 'paid', totalCents: batch.totalCents, payoutIds: payouts.map((p) => p.id) });
      ctx.bus.publish('payout.paid', { batchId: batch.id, totalCents: batch.totalCents });
      res.json({ batch, payouts });
    }),
  );

  r.post(
    '/admin/payments/:id/refund',
    requirePerm('finance.refund'),
    ah((req, res) => {
      const actor = req.authUser!;
      const payment = store.payments.find((p) => p.id === req.params.id);
      if (!payment) throw new HttpError(404, 'NOT_FOUND', 'Payment not found.');
      if (payment.status !== 'succeeded') throw new HttpError(409, 'NOT_REFUNDABLE', `Payment is ${payment.status}. Only succeeded payments can be refunded.`);
      const remaining = payment.amountCents - (payment.refundedCents ?? 0);
      const requested = req.body?.amountCents === undefined ? remaining : Math.round(Number(req.body.amountCents));
      if (!Number.isFinite(requested) || requested < 1 || requested > remaining) {
        throw new HttpError(400, 'INVALID_AMOUNT', `Refund must be between $0.01 and the remaining $${(remaining / 100).toFixed(2)}.`);
      }
      const before = { status: payment.status, refundedCents: payment.refundedCents ?? 0 };
      postRefundLedger(store, env, payment, requested, actor.id);
      payment.refundedCents = (payment.refundedCents ?? 0) + requested;
      payment.updatedAt = new Date().toISOString();
      if (payment.refundedCents >= payment.amountCents) {
        payment.status = 'refunded';
        refundPayment(store, env, payment, actor.id);
      }
      auditFromReq(req, ctx, 'payment.refund', 'payment', payment.id, before, { status: payment.status, refundedCents: payment.refundedCents });
      ctx.bus.publish('payment.refund', { paymentId: payment.id, amountCents: requested });
      res.json({ payment });
    }),
  );

  r.post(
    '/admin/simulator/fee-split',
    requirePerm('finance.simulate'),
    ah((req, res) => {
      const amountCents = Math.round(Number(req.body?.amountCents));
      if (!Number.isFinite(amountCents) || amountCents < 1 || amountCents > 100_000_000) {
        throw new HttpError(400, 'INVALID_AMOUNT', 'Enter an amount between $0.01 and $1,000,000.');
      }
      const platformFeeBps = req.body?.platformFeeBps === undefined ? undefined : Number(req.body.platformFeeBps);
      if (platformFeeBps !== undefined && (!Number.isFinite(platformFeeBps) || platformFeeBps < 0 || platformFeeBps > 5000)) {
        throw new HttpError(400, 'INVALID_FEE', 'Platform fee must be between 0 and 5000 bps.');
      }
      const rail = (['card', 'crypto', 'wallet'].includes(String(req.body?.rail)) ? String(req.body.rail) : 'card') as Rail;
      res.json({ result: simulateFeeSplit(env, { amountCents, platformFeeBps, rail }), defaults: { platformFeeBps: env.PLATFORM_FEE_BPS, processorFeeBps: env.CARD_PROCESSOR_FEE_BPS, processorFeeFixedCents: env.CARD_PROCESSOR_FEE_FIXED_CENTS } });
    }),
  );

  r.get(
    '/admin/export',
    requirePerm('finance.export'),
    ah((req, res) => {
      const dataset = String(req.query.dataset ?? 'ledger');
      const format = String(req.query.format ?? 'csv') === 'json' ? 'json' : 'csv';
      let rows: Array<Record<string, unknown>> = [];
      let columns: string[] = [];
      if (dataset === 'ledger') {
        columns = ['entryId', 'createdAt', 'refType', 'refId', 'memo', 'account', 'debitCents', 'creditCents'];
        for (const e of store.journalEntries) for (const l of e.lines) rows.push({ entryId: e.id, createdAt: e.createdAt, refType: e.refType, refId: e.refId, memo: e.memo, account: l.account, debitCents: l.debitCents ?? 0, creditCents: l.creditCents ?? 0 });
      } else if (dataset === 'payments') {
        columns = ['id', 'createdAt', 'userId', 'creatorId', 'kind', 'rail', 'amountCents', 'status', 'refundedCents', 'providerRef'];
        rows = store.payments.map((p) => ({ ...p, metadata: undefined }));
      } else if (dataset === 'payouts') {
        columns = ['id', 'createdAt', 'creatorId', 'amountCents', 'status', 'rail', 'batchId', 'holdReason', 'releasedAt', 'paidAt'];
        rows = store.payouts.map((p) => ({ ...p }));
      } else if (dataset === 'users') {
        columns = ['id', 'email', 'name', 'handle', 'role', 'status', 'kycStatus', 'walletCents', 'riskFlags', 'createdAt'];
        rows = store.users.map((u) => ({ ...toUserDTO(u), riskFlags: u.riskFlags.join('|') }));
      } else if (dataset === 'audit') {
        columns = ['id', 'at', 'actorId', 'actorRole', 'action', 'targetType', 'targetId', 'before', 'after', 'ip'];
        rows = store.auditLogs.map((a) => ({ ...a }));
      } else if (dataset === 'crypto_invoices') {
        columns = ['id', 'createdAt', 'network', 'address', 'amountCents', 'amountCrypto', 'receivedCents', 'confirmations', 'status', 'txHash', 'expiresAt', 'settledAt'];
        rows = store.cryptoInvoices.map((i) => ({ ...i }));
      } else {
        throw new HttpError(400, 'INVALID_DATASET', 'Dataset must be ledger, payments, payouts, users, audit or crypto_invoices.');
      }
      auditFromReq(req, ctx, 'export.data', 'dataset', dataset, undefined, { format, rows: rows.length });
      const filename = `shohra-${dataset}-${new Date().toISOString().slice(0, 10)}.${format}`;
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.send(JSON.stringify(rows, null, 2));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.send(toCsv(rows, columns));
    }),
  );

  // =========================================================================
  // System health, webhooks & audit
  // =========================================================================
  r.get(
    '/admin/system',
    requirePerm('system.read'),
    ah((_req, res) => {
      res.json(getSystemHealth(store));
    }),
  );

  r.get(
    '/admin/webhooks',
    requirePerm('system.read'),
    ah((_req, res) => {
      const events = [...store.webhookEvents.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
      res.json({ events, retries: store.webhookRetries.slice().sort((a, b) => b.at.localeCompare(a.at)) });
    }),
  );

  r.post(
    '/admin/webhooks/:provider/:eventId/retry',
    requirePerm('system.read'),
    ah((req, res) => {
      const key = `${req.params.provider}:${req.params.eventId}`;
      const event = store.webhookEvents.get(key);
      if (!event) throw new HttpError(404, 'NOT_FOUND', 'Webhook event not found.');
      if (event.status !== 'failed') throw new HttpError(409, 'NOT_FAILED', `Event is ${event.status}; only failed events can be retried.`);
      event.attempts += 1;
      event.status = 'processed';
      event.processedAt = new Date().toISOString();
      event.lastError = undefined;
      store.webhookRetries.push({ id: `whr_${store.nextSeq()}`, provider: event.provider, eventId: event.eventId, attempt: event.attempts, status: 'succeeded', at: new Date().toISOString() });
      res.json({ event });
    }),
  );

  r.get(
    '/admin/audit',
    requirePerm('audit.read'),
    ah((req, res) => {
      const action = String(req.query.action ?? '');
      const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 60));
      let logs = store.auditLogs.slice();
      if (action) logs = logs.filter((l) => l.action === action || l.action.startsWith(action + '.'));
      logs.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
      res.json({
        entries: logs.slice(0, limit).map((l) => ({ ...l, actorName: l.actorId ? (store.userById(l.actorId)?.name ?? l.actorId) : 'System' })),
        total: logs.length,
      });
    }),
  );

  r.get(
    '/admin/audit/:id',
    requirePerm('audit.read'),
    ah((req, res) => {
      const log = store.auditLogs.find((l) => l.id === req.params.id);
      if (!log) throw new HttpError(404, 'NOT_FOUND', 'Audit entry not found.');
      res.json({ entry: { ...log, actorName: log.actorId ? (store.userById(log.actorId)?.name ?? log.actorId) : 'System' } });
    }),
  );

  return r;
}

function revokeAllSessions(store: Store, userId: string, by: string, reason: string): number {
  const now = new Date().toISOString();
  let count = 0;
  for (const s of store.sessions) {
    if (s.userId === userId && !s.revokedAt) {
      s.revokedAt = now;
      count += 1;
    }
  }
  store.sessionRevocations.push({ id: randomId('rev'), userId, scope: 'all', revokedBefore: now, reason, revokedBy: by, createdAt: now });
  return count;
}

function payoutEligibility(store: Store, payout: PayoutRecord): { ok: true } | { ok: false; status: number; code: string; message: string; extra?: Record<string, unknown> } {
  if (!store.isFlagEnabled('creator_payouts')) {
    return { ok: false, status: 423, code: 'FEATURE_DISABLED', message: 'Creator payouts are disabled by an administrator.', extra: { flag: 'creator_payouts' } };
  }
  const override = store.isCreatorPayoutBlocked(payout.creatorId);
  if (override) {
    return { ok: false, status: 423, code: 'PAYOUT_BLOCKED', message: `Payouts for this creator are blocked: ${override.reason}`, extra: { overrideId: override.id } };
  }
  const creator = store.userById(payout.creatorId);
  if (!creator) return { ok: false, status: 404, code: 'CREATOR_NOT_FOUND', message: 'Creator not found.' };
  if (creator.status !== 'active') return { ok: false, status: 409, code: 'CREATOR_BLOCKED', message: `Creator account is ${creator.status}.` };
  if (creator.kycStatus !== 'approved') return { ok: false, status: 409, code: 'KYC_NOT_APPROVED', message: 'Creator KYC is not approved.' };
  return { ok: true };
}
