import supertest from 'supertest';
import { createApp, type AppBundle } from '../src/app';
import { loadEnv } from '../src/env';
import { hmacHex } from '../src/security';

export const TEST_SECRETS = {
  JWT_SECRET: 'test-jwt-secret-000000000000000000000000000000',
  PLAYBACK_SIGNING_SECRET: 'test-playback-secret-000000000000000000000000',
  CARD_WEBHOOK_SECRET: 'whsec_test_cards',
  CRYPTO_WEBHOOK_SECRET: 'whsec_test_crypto',
  LIVE_WEBHOOK_SECRET: 'whsec_test_live',
};

export function testEnv() {
  return loadEnv({
    NODE_ENV: 'test',
    SEED_DEMO: '1',
    JWT_SECRET: TEST_SECRETS.JWT_SECRET,
    PLAYBACK_SIGNING_SECRET: TEST_SECRETS.PLAYBACK_SIGNING_SECRET,
    CARD_WEBHOOK_SECRET: TEST_SECRETS.CARD_WEBHOOK_SECRET,
    CRYPTO_WEBHOOK_SECRET: TEST_SECRETS.CRYPTO_WEBHOOK_SECRET,
    LIVE_WEBHOOK_SECRET: TEST_SECRETS.LIVE_WEBHOOK_SECRET,
    WEBHOOK_TOLERANCE_SEC: '300',
    PLATFORM_FEE_BPS: '2000',
    CARD_PROCESSOR_FEE_BPS: '290',
    CARD_PROCESSOR_FEE_FIXED_CENTS: '30',
    CRYPTO_REQUIRED_CONFIRMATIONS: '3',
    CRYPTO_INVOICE_TTL_SEC: '1800',
  });
}

export function makeApp(): AppBundle {
  return createApp({ env: testEnv(), seed: true });
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export async function login(app: AppBundle, email: string, password = 'demo1234'): Promise<string> {
  const res = await supertest(app.app).post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token as string;
}

export async function loginAll(app: AppBundle) {
  const [superAdmin, admin, mod, finance, lina, omar, sara, maya, shadow] = await Promise.all([
    login(app, 'super@shohra.app'),
    login(app, 'admin@shohra.app'),
    login(app, 'mod@shohra.app'),
    login(app, 'finance@shohra.app'),
    login(app, 'lina@shohra.app'),
    login(app, 'omar@shohra.app'),
    login(app, 'sara@shohra.app'),
    login(app, 'maya@shohra.app'),
    login(app, 'shadow@shohra.app'),
  ]);
  return { superAdmin, admin, mod, finance, lina, omar, sara, maya, shadow };
}

/** Sign up and confirm the email with the dev preview token so the account can pay. */
export async function signupVerified(app: AppBundle, body: Record<string, unknown>) {
  const res = await supertest(app.app).post('/api/auth/signup').send(body);
  expectStatus(res, 201);
  const token = res.body?.devPreview?.token as string | undefined;
  if (token) {
    const confirmed = await supertest(app.app).post('/api/auth/verify/confirm').send({ token });
    expectStatus(confirmed, 200);
  }
  return res;
}

export function signedWebhook(
  app: AppBundle,
  provider: 'cards' | 'crypto' | 'live',
  body: Record<string, unknown>,
  secret: string,
  opts: { t?: number; signature?: string; omit?: boolean } = {},
) {
  const raw = JSON.stringify(body);
  const t = opts.t ?? Math.floor(Date.now() / 1000);
  const v1 = opts.signature ?? hmacHex(secret, `${t}.${raw}`);
  const req = supertest(app.app).post(`/api/webhooks/${provider}`).set('Content-Type', 'application/json');
  if (!opts.omit) req.set('x-showhra-signature', `t=${t},v1=${v1}`);
  return req.send(raw);
}

export async function trialBalance(app: AppBundle, token: string) {
  const res = await supertest(app.app).get('/api/admin/ledger?limit=10').set(bearer(token));
  expectStatus(res, 200);
  return res.body.trialBalance as { balanced: boolean; totalDebitCents: number; totalCreditCents: number; rows: Array<{ account: string; balanceCents: number }> };
}

export function expectStatus(res: { status: number; body: unknown }, status: number): void {
  if (res.status !== status) {
    throw new Error(`Expected HTTP ${status} but got ${res.status}: ${JSON.stringify(res.body)}`);
  }
}
