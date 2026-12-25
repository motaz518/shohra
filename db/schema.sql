-- ===========================================================================
-- Shohra (شهرة) — PostgreSQL schema
-- Double-entry ledger, RBAC/ownership, feature flags, live ops, audit trail.
-- The running demo API uses an in-memory repository with the same shape;
-- this schema is the production target (docker compose mounts it at init).
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('SUPER_ADMIN','ADMIN','MODERATOR','FINANCE_OPS','CREATOR','SUBSCRIBER','GUEST');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE user_status AS ENUM ('active','suspended','banned','shadow_restricted');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE kyc_status AS ENUM ('none','pending','approved','rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE media_access AS ENUM ('free','subscribers','ppv');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE media_status AS ENUM ('pending_review','approved','blurred','takedown');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE crypto_status AS ENUM ('pending','confirming','settled','expired','underpaid');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE payout_status AS ENUM ('pending','held','released','in_batch','paid','rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE live_status AS ENUM ('offline','live','ended','killed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- Identity & access
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  email           CITEXT UNIQUE NOT NULL,
  password_hash   TEXT NOT NULL,
  has_password    BOOLEAN NOT NULL DEFAULT TRUE,
  email_verified  BOOLEAN NOT NULL DEFAULT FALSE,
  counters        JSONB NOT NULL DEFAULT '{"profileViews":0,"loginStreak":0,"unreadBadges":0,"onboardingStep":0,"testMetric":0}'::jsonb,
  name            TEXT NOT NULL,
  handle          TEXT UNIQUE NOT NULL,
  role            user_role NOT NULL DEFAULT 'SUBSCRIBER',
  status          user_status NOT NULL DEFAULT 'active',
  status_reason   TEXT,
  kyc_status      kyc_status NOT NULL DEFAULT 'none',
  risk_flags      JSONB NOT NULL DEFAULT '[]'::jsonb,
  wallet_cents    BIGINT NOT NULL DEFAULT 0 CHECK (wallet_cents >= 0),
  sub_price_cents INTEGER,
  bio             TEXT,
  hue             INTEGER NOT NULL DEFAULT 270,
  last_ip         INET,
  last_device     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

CREATE TABLE IF NOT EXISTS sessions (
  sid          TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip           INET,
  device       TEXT,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Revoked JWT ids / session ids / per-user cutoffs ("revoke everything before").
CREATE TABLE IF NOT EXISTS session_revocations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope       TEXT NOT NULL CHECK (scope IN ('token','session','all')),
  jti         TEXT,
  sid         TEXT,
  revoked_before TIMESTAMPTZ,
  reason      TEXT,
  revoked_by  TEXT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_revocations_user ON session_revocations(user_id);
CREATE INDEX IF NOT EXISTS idx_revocations_jti ON session_revocations(jti);

CREATE TABLE IF NOT EXISTS kyc_cases (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc_type     TEXT NOT NULL,
  doc_ref      TEXT NOT NULL,
  status       kyc_status NOT NULL DEFAULT 'pending',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by   TEXT REFERENCES users(id),
  decided_at   TIMESTAMPTZ,
  note         TEXT
);

-- ---------------------------------------------------------------------------
-- Dynamic feature flags & admin overrides (kill switches)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS feature_flags (
  key          TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  description  TEXT,
  category     TEXT NOT NULL DEFAULT 'product',
  kill_switch  BOOLEAN NOT NULL DEFAULT FALSE,
  enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by   TEXT REFERENCES users(id),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Targeted overrides: per-creator payout blocks, per-user or per-rail overrides.
CREATE TABLE IF NOT EXISTS admin_overrides (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope       TEXT NOT NULL CHECK (scope IN ('creator_payout','user','rail')),
  target_id   TEXT NOT NULL,
  action      TEXT NOT NULL CHECK (action IN ('block','allow','force_flag')),
  flag_key    TEXT,
  reason      TEXT NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_by  TEXT REFERENCES users(id),
  revoked_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_override_active
  ON admin_overrides(scope, target_id, action, COALESCE(flag_key, '')) WHERE active;

-- ---------------------------------------------------------------------------
-- Creator content, subscriptions & entitlements
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS creator_profiles (
  user_id         TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bio             TEXT NOT NULL DEFAULT '',
  sub_price_cents INTEGER NOT NULL CHECK (sub_price_cents > 0),
  category        TEXT NOT NULL DEFAULT 'general',
  payout_method   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS media (
  id             TEXT PRIMARY KEY,
  creator_id     TEXT NOT NULL REFERENCES users(id),
  title          TEXT NOT NULL,
  description    TEXT,
  kind           TEXT NOT NULL DEFAULT 'video' CHECK (kind IN ('video','clip','live_recording','photo')),
  access         media_access NOT NULL DEFAULT 'subscribers',
  price_cents    INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  status         media_status NOT NULL DEFAULT 'pending_review',
  storage_key    TEXT NOT NULL,             -- private bucket key, never public
  duration_sec   INTEGER NOT NULL DEFAULT 0,
  hue            INTEGER NOT NULL DEFAULT 270,
  views          BIGINT NOT NULL DEFAULT 0,
  in_vault       BOOLEAN NOT NULL DEFAULT FALSE,
  live_room_id   TEXT,
  moderated_by   TEXT REFERENCES users(id),
  moderated_at   TIMESTAMPTZ,
  moderation_note TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_media_creator ON media(creator_id);
CREATE INDEX IF NOT EXISTS idx_media_status ON media(status);
CREATE INDEX IF NOT EXISTS idx_media_access ON media(access);

CREATE TABLE IF NOT EXISTS subscriptions (
  id                  TEXT PRIMARY KEY,
  creator_id          TEXT NOT NULL REFERENCES users(id),
  subscriber_id       TEXT NOT NULL REFERENCES users(id),
  price_cents         INTEGER NOT NULL,
  rail                TEXT NOT NULL DEFAULT 'card',
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','canceled','past_due')),
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  current_period_end  TIMESTAMPTZ NOT NULL,
  canceled_at         TIMESTAMPTZ,
  UNIQUE (creator_id, subscriber_id)
);
CREATE INDEX IF NOT EXISTS idx_subs_creator ON subscriptions(creator_id, status);

CREATE TABLE IF NOT EXISTS entitlements (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_id    TEXT REFERENCES media(id) ON DELETE CASCADE,
  creator_id  TEXT REFERENCES users(id),
  kind        TEXT NOT NULL CHECK (kind IN ('subscription','ppv','live','free')),
  granted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ,
  UNIQUE (user_id, media_id, kind)
);

-- Dynamic per-viewer watermark ledger (leak tracing)
CREATE TABLE IF NOT EXISTS watermark_traces (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trace_code      TEXT UNIQUE NOT NULL,
  media_id        TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  viewer_id       TEXT NOT NULL REFERENCES users(id),
  session_id      TEXT,
  ip              INET,
  token_jti       TEXT NOT NULL,
  issued_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_watermark_media ON watermark_traces(media_id);

-- Live rooms
CREATE TABLE IF NOT EXISTS live_rooms (
  id                TEXT PRIMARY KEY,
  creator_id        TEXT NOT NULL REFERENCES users(id),
  title             TEXT NOT NULL,
  access            media_access NOT NULL DEFAULT 'subscribers',
  status            live_status NOT NULL DEFAULT 'offline',
  ingest_key_hash   TEXT NOT NULL,
  slow_mode_sec     INTEGER NOT NULL DEFAULT 0,
  peak_viewers      INTEGER NOT NULL DEFAULT 0,
  recording_media_id TEXT REFERENCES media(id),
  started_at        TIMESTAMPTZ,
  ended_at          TIMESTAMPTZ,
  killed_by         TEXT REFERENCES users(id),
  kill_reason       TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS live_chat_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id    TEXT NOT NULL REFERENCES live_rooms(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  deleted_at TIMESTAMPTZ,
  deleted_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_room ON live_chat_messages(room_id, created_at DESC);

CREATE TABLE IF NOT EXISTS live_viewer_heartbeats (
  room_id     TEXT NOT NULL REFERENCES live_rooms(id) ON DELETE CASCADE,
  viewer_id   TEXT NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, viewer_id)
);

-- Direct messages
CREATE TABLE IF NOT EXISTS dm_threads (
  id          TEXT PRIMARY KEY,
  creator_id  TEXT NOT NULL REFERENCES users(id),
  subscriber_id TEXT NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (creator_id, subscriber_id)
);
CREATE TABLE IF NOT EXISTS dm_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id  TEXT NOT NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
  sender_id  TEXT NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Payments, crypto state machine, webhooks, ledger, payouts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  creator_id        TEXT REFERENCES users(id),
  kind              TEXT NOT NULL CHECK (kind IN ('subscription','ppv','wallet_topup')),
  rail              TEXT NOT NULL CHECK (rail IN ('card','wallet','crypto')),
  amount_cents      INTEGER NOT NULL CHECK (amount_cents > 0),
  status            TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed','refunded','disputed')),
  provider_ref      TEXT,
  idempotency_key   TEXT UNIQUE,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payments_created ON payments(created_at DESC);

CREATE TABLE IF NOT EXISTS crypto_invoices (
  id                     TEXT PRIMARY KEY,
  payment_id             TEXT NOT NULL REFERENCES payments(id),
  network                TEXT NOT NULL CHECK (network IN ('BTC','ETH','USDT_TRC20','USDT_POLYGON')),
  address                TEXT NOT NULL,
  amount_cents           INTEGER NOT NULL,
  amount_crypto          NUMERIC(28,10) NOT NULL,
  received_cents         INTEGER NOT NULL DEFAULT 0,
  confirmations          INTEGER NOT NULL DEFAULT 0,
  required_confirmations INTEGER NOT NULL DEFAULT 3,
  status                 crypto_status NOT NULL DEFAULT 'pending',
  tx_hash                TEXT,
  expires_at             TIMESTAMPTZ NOT NULL,
  settled_at             TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (amount_crypto > 0)
);

-- Idempotent webhook inbox + replay protection (unique provider event id).
CREATE TABLE IF NOT EXISTS webhook_events (
  provider        TEXT NOT NULL,
  event_id        TEXT NOT NULL,
  event_type      TEXT NOT NULL,
  payload_hash    TEXT NOT NULL,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at    TIMESTAMPTZ,
  status          TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','processed','failed','ignored')),
  attempts        INTEGER NOT NULL DEFAULT 1,
  last_error      TEXT,
  payload         JSONB NOT NULL,
  PRIMARY KEY (provider, event_id)
);
CREATE INDEX IF NOT EXISTS idx_webhook_status ON webhook_events(provider, status);

CREATE TABLE IF NOT EXISTS ledger_accounts (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('asset','liability','revenue','expense','equity'))
);
INSERT INTO ledger_accounts (code, name, type) VALUES
  ('1000','Cash — card processor','asset'),
  ('1010','Cash — crypto','asset'),
  ('1020','Cash — payouts','asset'),
  ('2000','Creator payable','liability'),
  ('2020','User wallet balances','liability'),
  ('4000','Platform fee revenue','revenue'),
  ('5000','Refunds','expense'),
  ('5010','Chargebacks','expense'),
  ('5020','Processor fees','expense')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS journal_entries (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref_type    TEXT NOT NULL,
  ref_id      TEXT NOT NULL,
  memo        TEXT NOT NULL,
  created_by  TEXT REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_journal_ref ON journal_entries(ref_type, ref_id);

-- Each entry MUST balance: SUM(debit) = SUM(credit). Enforced by trigger.
CREATE TABLE IF NOT EXISTS ledger_lines (
  id          BIGSERIAL PRIMARY KEY,
  entry_id    UUID NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_code TEXT NOT NULL REFERENCES ledger_accounts(code),
  debit_cents  BIGINT NOT NULL DEFAULT 0 CHECK (debit_cents >= 0),
  credit_cents BIGINT NOT NULL DEFAULT 0 CHECK (credit_cents >= 0),
  CHECK ((debit_cents > 0) <> (credit_cents > 0))
);
CREATE INDEX IF NOT EXISTS idx_ledger_account ON ledger_lines(account_code);

CREATE OR REPLACE FUNCTION check_journal_balanced() RETURNS TRIGGER AS $$
DECLARE d BIGINT; c BIGINT;
BEGIN
  SELECT COALESCE(SUM(debit_cents),0), COALESCE(SUM(credit_cents),0) INTO d, c
    FROM ledger_lines WHERE entry_id = NEW.entry_id;
  IF d <> c THEN RAISE EXCEPTION 'Unbalanced journal entry %: debit % <> credit %', NEW.entry_id, d, c; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_journal_balanced ON ledger_lines;
CREATE TRIGGER trg_journal_balanced
  AFTER INSERT ON ledger_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_journal_balanced();

CREATE TABLE IF NOT EXISTS payouts (
  id            TEXT PRIMARY KEY,
  creator_id    TEXT NOT NULL REFERENCES users(id),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents > 0),
  status        payout_status NOT NULL DEFAULT 'pending',
  hold_reason   TEXT,
  batch_id      TEXT,
  rail          TEXT NOT NULL DEFAULT 'bank',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at   TIMESTAMPTZ,
  paid_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_payouts_creator ON payouts(creator_id, status);

CREATE TABLE IF NOT EXISTS payout_batches (
  id            TEXT PRIMARY KEY,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','processing','paid','failed')),
  total_cents   BIGINT NOT NULL DEFAULT 0,
  payout_count  INTEGER NOT NULL DEFAULT 0,
  created_by    TEXT NOT NULL REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at       TIMESTAMPTZ
);

-- ---------------------------------------------------------------------------
-- Trust & safety
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tickets (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL CHECK (type IN ('dmca','policy','billing','security','support')),
  priority     TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  subject      TEXT NOT NULL,
  body         TEXT,
  reporter     TEXT,
  target_type  TEXT,
  target_id    TEXT,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  resolution   TEXT,
  resolved_by  TEXT REFERENCES users(id),
  resolved_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only audit log with before/after diffs (no UPDATE/DELETE grants in prod).
CREATE TABLE IF NOT EXISTS audit_logs (
  id           BIGSERIAL PRIMARY KEY,
  actor_id     TEXT REFERENCES users(id),
  actor_role   TEXT,
  action       TEXT NOT NULL,
  target_type  TEXT,
  target_id    TEXT,
  before       JSONB,
  after        JSONB,
  ip           INET,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id, created_at DESC);

CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_audit_immutable ON audit_logs;
CREATE TRIGGER trg_audit_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();

-- ===========================================================================
-- Identity: email verification tokens, OAuth accounts, owner mail routing,
-- creator tiers, payment intents and clean-slate counter reset logs.
-- ===========================================================================
CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('email_verify','password_reset')),
  token       TEXT NOT NULL UNIQUE,
  code        TEXT,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vtok_user ON email_verification_tokens(user_id, kind);

-- One provider identity maps to exactly one Shohra user (account-merge safety).
CREATE TABLE IF NOT EXISTS oauth_accounts (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider            TEXT NOT NULL CHECK (provider IN ('google','x')),
  provider_account_id TEXT NOT NULL,
  email               TEXT,
  linked_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_account_id)
);
CREATE INDEX IF NOT EXISTS idx_oauth_user ON oauth_accounts(user_id);

-- Owner-controlled mailboxes: SPF/DKIM/DMARC setup is verified for the domain.
CREATE TABLE IF NOT EXISTS mail_routes (
  id          TEXT PRIMARY KEY,
  address     CITEXT UNIQUE NOT NULL,
  purpose     TEXT NOT NULL CHECK (purpose IN ('owner','billing','support','security','noreply')),
  provider    TEXT NOT NULL DEFAULT 'resend',
  enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  forward_to  CITEXT NOT NULL,
  updated_by  TEXT REFERENCES users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only record of every Owner counter reset (non-financial counters only).
CREATE TABLE IF NOT EXISTS counters_reset_logs (
  id                TEXT PRIMARY KEY,
  actor_id          TEXT NOT NULL REFERENCES users(id),
  scope             TEXT NOT NULL CHECK (scope IN ('all','user')),
  target_user_id    TEXT REFERENCES users(id),
  users_affected    INTEGER NOT NULL,
  media_views_reset BIGINT NOT NULL DEFAULT 0,
  before            JSONB NOT NULL,
  after             JSONB NOT NULL,
  preserved         JSONB NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Creator subscription tiers with symbolic coin unlock costs.
CREATE TABLE IF NOT EXISTS creator_tiers (
  id               TEXT PRIMARY KEY,
  creator_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  price_cents      INTEGER NOT NULL CHECK (price_cents > 0),
  coin_unlock_cost INTEGER NOT NULL CHECK (coin_unlock_cost > 0),
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tiers_creator ON creator_tiers(creator_id);

-- Card checkout intents (3DS + idempotent webhooks); never stores raw card data.
CREATE TABLE IF NOT EXISTS payment_intents (
  id                TEXT PRIMARY KEY,
  payment_id        TEXT NOT NULL REFERENCES payments(id),
  user_id           TEXT NOT NULL REFERENCES users(id),
  rail              TEXT NOT NULL DEFAULT 'card' CHECK (rail IN ('card')),
  provider_ref      TEXT NOT NULL,
  client_secret_ref TEXT,
  status            TEXT NOT NULL DEFAULT 'requires_confirmation' CHECK (status IN ('requires_confirmation','processing','succeeded','failed','canceled')),
  idempotency_key   TEXT UNIQUE,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Named views that expose the core domain tables under their product names.
CREATE OR REPLACE VIEW media_assets AS SELECT * FROM media;
CREATE OR REPLACE VIEW live_streams AS SELECT * FROM live_rooms;
CREATE OR REPLACE VIEW coin_wallets AS
  SELECT id AS user_id, wallet_cents AS balance_cents, updated_at FROM users;
CREATE OR REPLACE VIEW ledger_entries AS
  SELECT j.id AS entry_id, j.ref_type, j.ref_id, j.memo, j.created_at,
         l.account_code, l.debit_cents, l.credit_cents
    FROM journal_entries j JOIN ledger_lines l ON l.entry_id = j.id;
