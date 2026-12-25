import type { CryptoNetwork } from '@shohra/shared';

export interface ApiEnv {
  NODE_ENV: string;
  PORT: number;
  CORS_ORIGIN: string;
  JWT_SECRET: string;
  ACCESS_TOKEN_TTL_SEC: number;
  PLAYBACK_SIGNING_SECRET: string;
  PLAYBACK_TOKEN_TTL_SEC: number;
  MEDIA_CDN_BASE: string;
  PLATFORM_FEE_BPS: number;
  CARD_PROCESSOR_FEE_BPS: number;
  CARD_PROCESSOR_FEE_FIXED_CENTS: number;
  CARD_WEBHOOK_SECRET: string;
  CRYPTO_WEBHOOK_SECRET: string;
  LIVE_WEBHOOK_SECRET: string;
  WEBHOOK_TOLERANCE_SEC: number;
  CRYPTO_REQUIRED_CONFIRMATIONS: number;
  CRYPTO_INVOICE_TTL_SEC: number;
  CRYPTO_ADDRESSES: Record<CryptoNetwork, string>;
  LIVE_WHIP_BASE: string;
  LIVE_HLS_BASE: string;
  APP_URL: string;
  MAIL_FROM: string;
  RESEND_API_KEY: string;
  /** Seed the full demo dataset (tests / local previews). Off by default. */
  SEED_DEMO: boolean;
  /** Owner (super admin) account created by the clean seed. */
  OWNER_EMAIL: string;
  OWNER_PASSWORD: string;
  OWNER_NAME: string;
  OAUTH_GOOGLE_CLIENT_ID: string;
  OAUTH_GOOGLE_CLIENT_SECRET: string;
  OAUTH_X_CLIENT_ID: string;
  OAUTH_X_CLIENT_SECRET: string;
  /** JSON snapshot file for the local store. Empty string disables persistence. */
  PERSIST_FILE: string;
  /** Serve the built web app from the API origin (single-port mode). */
  SERVE_WEB: boolean;
  WEB_DIST: string;
}

function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadEnv(src: NodeJS.ProcessEnv = process.env): ApiEnv {
  return {
    NODE_ENV: src.NODE_ENV ?? 'development',
    PORT: num(src.PORT, 4000),
    CORS_ORIGIN: src.CORS_ORIGIN || src.RENDER_EXTERNAL_URL || 'http://localhost:5173',
    JWT_SECRET: src.JWT_SECRET ?? 'dev-only-jwt-secret-change-me-please-000000',
    ACCESS_TOKEN_TTL_SEC: num(src.ACCESS_TOKEN_TTL_SEC, 3600),
    PLAYBACK_SIGNING_SECRET: src.PLAYBACK_SIGNING_SECRET ?? 'dev-only-playback-secret-change-me-0000',
    PLAYBACK_TOKEN_TTL_SEC: num(src.PLAYBACK_TOKEN_TTL_SEC, 120),
    MEDIA_CDN_BASE: src.MEDIA_CDN_BASE ?? 'https://cdn.shohra.example',
    PLATFORM_FEE_BPS: num(src.PLATFORM_FEE_BPS, 2000),
    CARD_PROCESSOR_FEE_BPS: num(src.CARD_PROCESSOR_FEE_BPS, 290),
    CARD_PROCESSOR_FEE_FIXED_CENTS: Number.isFinite(Number(src.CARD_PROCESSOR_FEE_FIXED_CENTS))
      ? Number(src.CARD_PROCESSOR_FEE_FIXED_CENTS)
      : 30,
    CARD_WEBHOOK_SECRET: src.CARD_WEBHOOK_SECRET ?? 'whsec_dev_cards',
    CRYPTO_WEBHOOK_SECRET: src.CRYPTO_WEBHOOK_SECRET ?? 'whsec_dev_crypto',
    LIVE_WEBHOOK_SECRET: src.LIVE_WEBHOOK_SECRET ?? 'whsec_dev_live',
    WEBHOOK_TOLERANCE_SEC: num(src.WEBHOOK_TOLERANCE_SEC, 300),
    CRYPTO_REQUIRED_CONFIRMATIONS: num(src.CRYPTO_REQUIRED_CONFIRMATIONS, 3),
    CRYPTO_INVOICE_TTL_SEC: num(src.CRYPTO_INVOICE_TTL_SEC, 1800),
    CRYPTO_ADDRESSES: {
      BTC: src.CRYPTO_ADDRESS_BTC ?? 'bc1qshohrademo0000000000000000000000000',
      ETH: src.CRYPTO_ADDRESS_ETH ?? '0x5h0hra0000000000000000000000000000000000',
      USDT_TRC20: src.CRYPTO_ADDRESS_USDT_TRC20 ?? 'TShohraDemo0000000000000000000000000',
      USDT_POLYGON: src.CRYPTO_ADDRESS_USDT_POLYGON ?? '0x5h0hrausdt00000000000000000000000000000',
    },
    LIVE_WHIP_BASE: src.LIVE_WHIP_BASE ?? 'https://ingest.shohra.example/whip',
    LIVE_HLS_BASE: src.LIVE_HLS_BASE ?? 'https://live.shohra.example/hls',
    APP_URL: src.APP_URL || src.RENDER_EXTERNAL_URL || 'http://localhost:5173',
    MAIL_FROM: src.MAIL_FROM || 'owner@shohra.app',
    RESEND_API_KEY: src.RESEND_API_KEY ?? '',
    SEED_DEMO: src.SEED_DEMO === '1' || src.SEED_DEMO === 'true',
    OWNER_EMAIL: src.OWNER_EMAIL ?? '',
    OWNER_PASSWORD: src.OWNER_PASSWORD ?? '',
    OWNER_NAME: src.OWNER_NAME ?? '',
    OAUTH_GOOGLE_CLIENT_ID: src.OAUTH_GOOGLE_CLIENT_ID ?? '',
    OAUTH_GOOGLE_CLIENT_SECRET: src.OAUTH_GOOGLE_CLIENT_SECRET ?? '',
    OAUTH_X_CLIENT_ID: src.OAUTH_X_CLIENT_ID ?? '',
    OAUTH_X_CLIENT_SECRET: src.OAUTH_X_CLIENT_SECRET ?? '',
    PERSIST_FILE: src.PERSIST_FILE ?? 'data/store.json',
    SERVE_WEB: src.SERVE_WEB === '1' || src.SERVE_WEB === 'true',
    WEB_DIST: src.WEB_DIST ?? '../web/dist',
  };
}
