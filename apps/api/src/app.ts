import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { loadEnv, type ApiEnv } from './env';
import { HttpError, metricsMiddleware, type AppContext, type AuthedRequest } from './core';
import { EventBus } from './realtime';
import { Store } from './store';
import { adminRouter } from './routes/admin';
import { authRouter } from './routes/auth';
import { creatorRouter } from './routes/creator';
import { paymentsRouter } from './routes/payments';
import { playbackRouter } from './routes/playback';
import { publicRouter } from './routes/public';
import { realtimeRouter } from './routes/realtime';
import { webhookRouter } from './routes/webhooks';
import { identityRouter } from './routes/identity';
import { ownerRouter } from './routes/owner';

export interface AppBundle {
  app: express.Express;
  store: Store;
  bus: EventBus;
  ctx: AppContext;
  close: () => void;
}

export function createApp(opts: { env?: ApiEnv; seed?: boolean } = {}): AppBundle {
  const env = opts.env ?? loadEnv();
  const store = new Store(env, { seed: opts.seed });
  const bus = new EventBus();
  const ctx: AppContext = { store, env, bus };
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', true);

  // CORS (credentials + explicit origins)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const allowed = env.CORS_ORIGIN.split(',').map((o) => o.trim());
    if (origin && (allowed.includes('*') || allowed.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', String(req.headers['access-control-request-headers'] ?? 'content-type,authorization,idempotency-key'));
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(204).end();
      return;
    }
    next();
  });

  // Baseline security headers
  const WEB_CSP =
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', req.path.startsWith('/api') ? 'no-referrer' : 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', req.path.startsWith('/api') ? "default-src 'none'; frame-ancestors 'none'" : WEB_CSP);
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    if (req.path.startsWith('/api/playback') || req.path.startsWith('/api/webhooks')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.use(metricsMiddleware(ctx));

  // Capture raw body for HMAC webhook verification.
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as AuthedRequest).rawBody = buf.toString('utf8');
      },
    }),
  );

  app.use('/api', authRouter(ctx));
  app.use('/api', identityRouter(ctx));
  app.use('/api', ownerRouter(ctx));
  app.use('/api', publicRouter(ctx));
  app.use('/api', playbackRouter(ctx));
  app.use('/api', creatorRouter(ctx));
  app.use('/api', paymentsRouter(ctx));
  app.use('/api', webhookRouter(ctx));
  app.use('/api', adminRouter(ctx));
  app.use('/api', realtimeRouter(ctx));

  app.use('/api', (req: Request, res: Response) => {
    res.status(404).json({ error: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` });
  });

  // Single-port mode: serve the built web app from the same origin as the API.
  if (env.SERVE_WEB) {
    const webDir = path.resolve(process.cwd(), env.WEB_DIST);
    const indexFile = path.join(webDir, 'index.html');
    if (fs.existsSync(indexFile)) {
      app.use(
        express.static(webDir, {
          index: false,
          dotfiles: 'ignore',
          setHeaders: (res, filePath) => {
            const p = filePath.replace(/\\/g, '/');
            if (p.includes('/assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            else if (p.endsWith('/sw.js') || p.endsWith('/index.html')) res.setHeader('Cache-Control', 'no-cache');
            else if (p.endsWith('/manifest.webmanifest')) res.setHeader('Content-Type', 'application/manifest+json');
          },
        }),
      );
      // SPA fallback for client-side routes (everything that is not an API call or a missing file).
      app.use((req: Request, res: Response, next: NextFunction) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        if (req.path.startsWith('/api') || /\.[a-zA-Z0-9]+$/.test(req.path)) return next();
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexFile);
      });
    } else {
      console.warn(`[shohra-api] SERVE_WEB is on but ${indexFile} does not exist. Run "npm run build" first.`);
    }
  }

  // Central error handler
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.code, message: err.message, ...err.extra });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'INVALID_JSON', message: 'Request body is not valid JSON.' });
      return;
    }
    if (env.NODE_ENV !== 'test') console.error('[api] unhandled error', err);
    res.status(500).json({ error: 'INTERNAL', message: 'Unexpected server error.' });
    void req;
  });

  return {
    app,
    store,
    bus,
    ctx,
    close: () => {
      bus.closeAll();
    },
  };
}
