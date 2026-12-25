import { Router } from 'express';
import { ah, auditFromReq, clientIp, HttpError, rateLimit, requireAuth, requirePerm, type AppContext } from '../core';
import { verifyPassword } from '../security';
import type { MailRouteRecord, Store } from '../store';

/** Owner-only tools: transactional mail routing, outbox visibility and the clean-slate counter reset. */
export function ownerRouter(ctx: AppContext): Router {
  const { store, env } = ctx;
  const r = Router();
  r.use('/admin/mail-routes', requireAuth(ctx), requirePerm('owner.manage'));
  r.use('/admin/counters', requireAuth(ctx), requirePerm('owner.manage'));

  // ---------------- Mail routing ----------------
  const dnsDomain = () => env.MAIL_FROM.split('@')[1] || 'shohra.app';

  r.get(
    '/admin/mail-routes',
    ah((_req, res) => {
      const domain = dnsDomain();
      res.json({
        routes: store.mailRoutes,
        dns: {
          domain,
          records: [
            { type: 'TXT', host: `@`, name: 'SPF', value: `v=spf1 include:mail.shohra.app ~all`, purpose: 'Authorizes Shohra mail servers to send for this domain.' },
            { type: 'CNAME', host: `resend._domainkey`, name: 'DKIM', value: `resend._domainkey.${domain}`, purpose: 'Signs every outgoing message so receivers trust it.' },
            { type: 'TXT', host: `_dmarc`, name: 'DMARC', value: `v=DMARC1; p=quarantine; rua=mailto:security@${domain}; pct=100`, purpose: 'Tells receivers what to do with mail that fails SPF/DKIM.' },
          ],
        },
        recentMail: store.mailOutbox.slice(-20).reverse().map((m) => ({ id: m.id, to: m.to, from: m.from, subject: m.subject, kind: m.kind, createdAt: m.createdAt })),
      });
    }),
  );

  r.patch(
    '/admin/mail-routes/:id',
    ah((req, res) => {
      const route = store.mailRoutes.find((m) => m.id === req.params.id || m.address === req.params.id);
      if (!route) throw new HttpError(404, 'NOT_FOUND', 'Mail route not found.');
      const before: Partial<MailRouteRecord> = { enabled: route.enabled, forwardTo: route.forwardTo, provider: route.provider };
      if (typeof req.body?.enabled === 'boolean') route.enabled = req.body.enabled;
      if (typeof req.body?.forwardTo === 'string') {
        const f = req.body.forwardTo.trim().toLowerCase().slice(0, 160);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f)) throw new HttpError(400, 'INVALID_EMAIL', 'forwardTo must be a valid email address.');
        route.forwardTo = f;
      }
      if (typeof req.body?.provider === 'string' && req.body.provider.trim()) route.provider = req.body.provider.trim().slice(0, 40);
      route.updatedAt = new Date().toISOString();
      route.updatedBy = req.authUser!.id;
      auditFromReq(req, ctx, 'mail_routes.update', 'mail_route', route.id, before, { enabled: route.enabled, forwardTo: route.forwardTo, provider: route.provider });
      res.json({ route });
    }),
  );

  // ---------------- Clean-slate / counter reset ----------------
  const totals = (users: Array<{ counters: { profileViews: number; loginStreak: number; unreadBadges: number; onboardingStep: number; testMetric: number } }>, mediaViews: number) => {
    const sum = { profileViews: 0, loginStreak: 0, unreadBadges: 0, onboardingStep: 0, testMetric: 0, mediaViews };
    for (const u of users) {
      sum.profileViews += u.counters.profileViews;
      sum.loginStreak += u.counters.loginStreak;
      sum.unreadBadges += u.counters.unreadBadges;
      sum.onboardingStep += u.counters.onboardingStep;
      sum.testMetric += u.counters.testMetric;
    }
    return sum;
  };

  r.get(
    '/admin/counters/reset-logs',
    ah((_req, res) => {
      res.json({ logs: store.counterResetLogs.slice().reverse() });
    }),
  );

  r.post(
    '/admin/counters/reset',
    rateLimit(ctx, 'counters-reset', 5, 10 * 60_000),
    ah((req, res) => {
      const actor = req.authUser!;
      const confirmPhrase = String(req.body?.confirm ?? '').trim();
      const password = String(req.body?.password ?? '');
      const scope = req.body?.targetUserId ? 'user' : 'all';
      const targetUserId = req.body?.targetUserId ? String(req.body.targetUserId) : undefined;
      // Double confirmation: typed phrase + the owner's password.
      if (confirmPhrase !== 'RESET-COUNTERS') {
        throw new HttpError(400, 'CONFIRM_PHRASE_REQUIRED', 'Type RESET-COUNTERS to confirm the reset.');
      }
      if (!actor.hasPassword || !verifyPassword(password, actor.passwordHash)) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Owner password is not correct.');
      }
      let targets = store.users.slice();
      if (targetUserId) {
        const target = store.userById(targetUserId);
        if (!target) throw new HttpError(404, 'NOT_FOUND', 'User not found.');
        targets = [target];
      }
      const mediaTargets = targetUserId ? store.media.filter((m) => m.creatorId === targetUserId) : store.media;
      const financialBefore = {
        walletCents: store.users.reduce((a, u) => a + u.walletCents, 0),
        payments: store.payments.length,
        ledgerEntries: store.journalEntries.length,
      };
      const before = totals(targets, mediaTargets.reduce((a, m) => a + m.views, 0));
      for (const u of targets) {
        u.counters = { profileViews: 0, loginStreak: 0, unreadBadges: 0, onboardingStep: 0, testMetric: 0 };
        u.riskFlags = u.riskFlags.filter((f) => !f.startsWith('test_'));
      }
      let mediaViewsReset = 0;
      for (const m of mediaTargets) {
        mediaViewsReset += m.views;
        m.views = 0;
      }
      const after = totals(targets, targetUserId ? mediaTargets.reduce((a, m) => a + m.views, 0) : store.media.reduce((a, m) => a + m.views, 0));
      // Financial records must stay identical (double-entry ledger, wallets, payments).
      const financialAfter = {
        walletCents: store.users.reduce((a, u) => a + u.walletCents, 0),
        payments: store.payments.length,
        ledgerEntries: store.journalEntries.length,
      };
      const log = {
        id: `crl_${store.nextSeq()}`,
        actorId: actor.id,
        confirmPhrase: 'RESET-COUNTERS',
        scope: scope as 'all' | 'user',
        targetUserId,
        usersAffected: targets.length,
        mediaViewsReset,
        before,
        after,
        preserved: financialAfter,
        createdAt: new Date().toISOString(),
      };
      if (financialBefore.walletCents !== financialAfter.walletCents || financialBefore.payments !== financialAfter.payments || financialBefore.ledgerEntries !== financialAfter.ledgerEntries) {
        throw new HttpError(500, 'FINANCIAL_INVARIANT', 'Financial records changed during a counter reset. Aborted.');
      }
      store.counterResetLogs.push(log);
      auditFromReq(req, ctx, 'counters.reset', 'counters', targetUserId ?? 'all', before, { after, usersAffected: targets.length, scope, mediaViewsReset, preserved: financialAfter });
      ctx.bus.publish('counters.reset', { usersAffected: targets.length, scope });
      res.json({ log });
    }),
  );

  void clientIp;
  return r;
}

export type { Store };
