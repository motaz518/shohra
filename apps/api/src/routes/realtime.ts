import { Router } from 'express';
import { can } from '@shohra/shared';
import { clientIp, resolveAuth, type AppContext, type AuthedRequest } from '../core';
import { creatorOverview, getKpis } from '../analytics';
import { randomId } from '../security';

/** Server-Sent Events stream for the live dashboard. */
export function realtimeRouter(ctx: AppContext): Router {
  const { store, bus } = ctx;
  const r = Router();

  r.get('/events', (req: AuthedRequest, res) => {
    // EventSource cannot send headers, so the token travels in the query string.
    const token = String(req.query.token ?? '');
    const auth = resolveAuth(ctx, token);
    if (!auth || !auth.ok) {
      res.status(401).json({ error: 'UNAUTHENTICATED', message: 'A valid token is required for the event stream.' });
      return;
    }
    const user = auth.user;
    const isAdmin = can(user.role, 'dashboard.admin');
    const isCreator = can(user.role, 'creator.studio');
    if (!isAdmin && !isCreator) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Live events are for staff and creators.' });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write('retry: 4000\n\n');

    const id = randomId('sse');
    const send = (event: string, data: unknown) => {
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        /* connection closed */
      }
    };
    const push = () => {
      if (isAdmin) send('kpi', getKpis(store));
      else send('creator', creatorOverview(store, user.id));
    };
    const unsubscribe = bus.subscribe({ id, res, userId: user.id, role: user.role });
    send('hello', { userId: user.id, role: user.role, serverTime: new Date().toISOString() });
    push();
    const timer = setInterval(push, 3000);
    timer.unref?.();

    const close = () => {
      clearInterval(timer);
      unsubscribe();
    };
    req.on('close', close);
    req.on('error', close);
    void clientIp;
  });

  return r;
}
