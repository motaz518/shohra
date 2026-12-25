import crypto from 'node:crypto';

export interface TokenPayload {
  sub: string;
  role: string;
  jti: string;
  sid: string;
  iat: number;
  exp: number;
}

const SCRYPT_KEYLEN = 32;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expected] = parts;
  const actual = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return safeEqual(actual, expected);
}

export function hmacHex(secret: string, data: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

export function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/** Compact HMAC-SHA256 JWT (HS256) implemented on node:crypto. */
export function signToken(payload: TokenPayload, secret: string): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyToken(token: string, secret: string): TokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.jti || !parsed.exp) return null;
    if (parsed.exp * 1000 <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Signed short-lived playback token, scoped to one media item and one viewer. */
export interface PlaybackTokenPayload {
  typ: 'manifest' | 'segment' | 'live';
  mediaId: string;
  viewerId: string;
  traceCode: string;
  jti: string;
  sid?: string;
  iat: number;
  exp: number;
}

export function signPlaybackToken(payload: PlaybackTokenPayload, secret: string): string {
  return signToken(payload as unknown as TokenPayload, secret);
}

export function verifyPlaybackToken(token: string, secret: string): PlaybackTokenPayload | null {
  return verifyToken(token, secret) as unknown as PlaybackTokenPayload | null;
}

/**
 * Verify a signed webhook: `x-showhra-signature: t=<unix>,v1=<hex hmac(secret, t + "." + rawBody)>`.
 * Rejects bad signatures and stale timestamps (replay window).
 */
export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
  toleranceSec: number,
  nowSec: number = Math.floor(Date.now() / 1000),
): { ok: true } | { ok: false; reason: 'missing' | 'malformed' | 'bad_signature' | 'stale_timestamp' } {
  if (!header) return { ok: false, reason: 'missing' };
  const parts = header.split(',').map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith('t='));
  const vParts = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!tPart || vParts.length === 0) return { ok: false, reason: 'malformed' };
  const t = Number(tPart.slice(2));
  if (!Number.isFinite(t)) return { ok: false, reason: 'malformed' };
  if (Math.abs(nowSec - t) > toleranceSec) return { ok: false, reason: 'stale_timestamp' };
  const expected = hmacHex(secret, `${t}.${rawBody}`);
  const match = vParts.some((v) => safeEqual(v, expected));
  return match ? { ok: true } : { ok: false, reason: 'bad_signature' };
}

export function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function uuid(): string {
  return crypto.randomUUID();
}
