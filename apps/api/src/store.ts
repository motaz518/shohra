import {
  AUDIT_ACTIONS,
  CRYPTO_RATES,
  FLAG_CATALOGUE,
  type CryptoNetwork,
  type CryptoStatus,
  type FlagKey,
  type KycStatus,
  type LiveStatus,
  type MediaAccess,
  type MediaStatus,
  type PayoutStatus,
  type Rail,
  type Role,
  type UserCounters,
  type UserStatus,
  type UserDTO,
} from '@shohra/shared';
import type { ApiEnv } from './env';
import { postJournal } from './ledger';
import { postPaymentLedger, postPayoutLedger, splitFor } from './money';
import { hashPassword, randomId, sha256Hex, uuid } from './security';

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------
export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  hasPassword: boolean;
  emailVerified: boolean;
  counters: UserCounters;
  name: string;
  handle: string;
  role: Role;
  status: UserStatus;
  statusReason?: string;
  kycStatus: KycStatus;
  riskFlags: string[];
  walletCents: number;
  subPriceCents?: number;
  bio?: string;
  hue: number;
  lastIp?: string;
  lastDevice?: string;
  createdAt: string;
}

export interface OAuthAccountRecord {
  id: string;
  userId: string;
  provider: 'google' | 'x';
  providerAccountId: string;
  email?: string;
  linkedAt: string;
}

export interface MailRouteRecord {
  id: string;
  address: string;
  purpose: 'owner' | 'billing' | 'support' | 'security' | 'noreply';
  provider: string;
  enabled: boolean;
  forwardTo: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface VerificationTokenRecord {
  id: string;
  userId: string;
  kind: 'email_verify' | 'password_reset';
  token: string;
  code?: string;
  expiresAt: string;
  usedAt?: string;
  createdAt: string;
}

export interface MailMessageRecord {
  id: string;
  to: string;
  from: string;
  subject: string;
  body: string;
  kind: 'email_verify' | 'password_reset';
  createdAt: string;
}

export interface CounterResetLogRecord {
  id: string;
  actorId: string;
  confirmPhrase: string;
  scope: 'all' | 'user';
  targetUserId?: string;
  usersAffected: number;
  mediaViewsReset: number;
  before: Record<string, number>;
  after: Record<string, number>;
  preserved: { walletCents: number; payments: number; ledgerEntries: number };
  createdAt: string;
}

export interface CreatorTierRecord {
  id: string;
  creatorId: string;
  name: string;
  priceCents: number;
  coinUnlockCost: number;
  active: boolean;
}

export interface SessionRecord {
  sid: string;
  userId: string;
  ip: string;
  device: string;
  userAgent: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt?: string;
}

export interface SubscriptionRecord {
  id: string;
  creatorId: string;
  subscriberId: string;
  priceCents: number;
  rail: Rail;
  status: 'active' | 'canceled' | 'past_due';
  startedAt: string;
  currentPeriodEnd: string;
  canceledAt?: string;
}

export interface MediaRecord {
  id: string;
  creatorId: string;
  title: string;
  description: string;
  kind: 'video' | 'clip' | 'live_recording' | 'photo';
  access: MediaAccess;
  priceCents: number | null;
  status: MediaStatus;
  storageKey: string;
  durationSec: number;
  hue: number;
  views: number;
  inVault: boolean;
  liveRoomId?: string;
  moderatedBy?: string;
  moderatedAt?: string;
  moderationNote?: string;
  createdAt: string;
}

export interface EntitlementRecord {
  id: string;
  userId: string;
  mediaId?: string;
  creatorId?: string;
  kind: 'subscription' | 'ppv' | 'live' | 'free';
  grantedAt: string;
  expiresAt?: string;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  creatorId?: string;
  kind: 'subscription' | 'ppv' | 'wallet_topup';
  rail: Rail;
  amountCents: number;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded' | 'disputed';
  providerRef?: string;
  idempotencyKey?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  refundedCents?: number;
}

export interface CryptoInvoiceRecord {
  id: string;
  paymentId: string;
  network: CryptoNetwork;
  address: string;
  amountCents: number;
  amountCrypto: number;
  receivedCents: number;
  confirmations: number;
  requiredConfirmations: number;
  status: CryptoStatus;
  txHash?: string;
  expiresAt: string;
  settledAt?: string;
  createdAt: string;
}

export interface WebhookEventRecord {
  provider: 'cards' | 'crypto' | 'live';
  eventId: string;
  eventType: string;
  payloadHash: string;
  receivedAt: string;
  processedAt?: string;
  status: 'received' | 'processed' | 'failed' | 'ignored';
  attempts: number;
  lastError?: string;
  payload: unknown;
}

export interface WebhookRetryRecord {
  id: string;
  provider: string;
  eventId: string;
  attempt: number;
  status: 'failed' | 'succeeded';
  error?: string;
  at: string;
}

export interface LedgerLine {
  account: string;
  debitCents?: number;
  creditCents?: number;
}

export interface JournalEntryRecord {
  id: string;
  refType: string;
  refId: string;
  memo: string;
  createdBy?: string;
  createdAt: string;
  lines: LedgerLine[];
}

export interface FeatureFlagRecord {
  key: FlagKey;
  enabled: boolean;
  updatedAt: string;
  updatedBy?: string;
}

export interface AdminOverrideRecord {
  id: string;
  scope: 'creator_payout' | 'user' | 'rail';
  targetId: string;
  action: 'block' | 'allow' | 'force_flag';
  flagKey?: string;
  reason: string;
  active: boolean;
  createdBy: string;
  createdAt: string;
  revokedBy?: string;
  revokedAt?: string;
}

export interface SessionRevocationRecord {
  id: string;
  userId: string;
  scope: 'token' | 'session' | 'all';
  jti?: string;
  sid?: string;
  revokedBefore?: string;
  reason?: string;
  revokedBy?: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorId?: string;
  actorRole?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
  userAgent?: string;
  at: string;
}

export interface TicketRecord {
  id: string;
  type: 'dmca' | 'policy' | 'billing' | 'security' | 'support';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  subject: string;
  body: string;
  reporter: string;
  targetType?: string;
  targetId?: string;
  status: 'open' | 'resolved' | 'dismissed';
  resolution?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface LiveRoomRecord {
  id: string;
  creatorId: string;
  title: string;
  access: MediaAccess;
  status: LiveStatus;
  ingestKey: string;
  slowModeSec: number;
  peakViewers: number;
  baseViewers: number;
  recordingMediaId?: string;
  startedAt?: string;
  endedAt?: string;
  killedBy?: string;
  killReason?: string;
  createdAt: string;
}

export interface ChatMessageRecord {
  id: string;
  roomId: string;
  userId: string;
  userName: string;
  body: string;
  shadowed?: boolean;
  deleted?: boolean;
  deletedBy?: string;
  createdAt: string;
}

export interface WatermarkTraceRecord {
  id: string;
  code: string;
  mediaId: string;
  viewerId: string;
  sessionId?: string;
  ip?: string;
  tokenJti: string;
  issuedAt: string;
  expiresAt: string;
  revokedAt?: string;
}

export interface KycCaseRecord {
  id: string;
  userId: string;
  docType: string;
  docRef: string;
  status: KycStatus;
  submittedAt: string;
  decidedBy?: string;
  decidedAt?: string;
  note?: string;
}

export interface PayoutRecord {
  id: string;
  creatorId: string;
  amountCents: number;
  status: PayoutStatus;
  holdReason?: string;
  batchId?: string;
  rail: string;
  createdAt: string;
  releasedAt?: string;
  paidAt?: string;
}

export interface PayoutBatchRecord {
  id: string;
  status: 'draft' | 'processing' | 'paid' | 'failed';
  totalCents: number;
  payoutCount: number;
  createdBy: string;
  createdAt: string;
  paidAt?: string;
}

export interface DmThreadRecord {
  id: string;
  creatorId: string;
  subscriberId: string;
  createdAt: string;
}

export interface DmMessageRecord {
  id: string;
  threadId: string;
  senderId: string;
  body: string;
  createdAt: string;
}

export interface MetricsRecord {
  latencies: number[];
  requests: number;
  rateLimitHits: number;
  queueDepthBase: number;
  storageBytes: number;
  cdnEgressBytes: number;
  startedAt: string;
}

export function toUserDTO(u: UserRecord): UserDTO {
  const dto: UserDTO = {
    id: u.id,
    email: u.email,
    name: u.name,
    handle: u.handle,
    role: u.role,
    status: u.status,
    kycStatus: u.kycStatus,
    riskFlags: [...u.riskFlags],
    emailVerified: u.emailVerified,
    counters: { ...u.counters },
    walletCents: u.walletCents,
    createdAt: u.createdAt,
    hue: u.hue,
  };
  if (u.statusReason) dto.suspendedReason = u.statusReason;
  if (u.subPriceCents !== undefined) dto.subPriceCents = u.subPriceCents;
  if (u.bio !== undefined) dto.bio = u.bio;
  if (u.lastIp) dto.lastIp = u.lastIp;
  if (u.lastDevice) dto.lastDevice = u.lastDevice;
  return dto;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
export const SNAPSHOT_COLLECTIONS = [
  'users', 'sessions', 'sessionRevocations', 'kycCases', 'featureFlags', 'adminOverrides',
  'subscriptions', 'media', 'entitlements', 'watermarkTraces', 'liveRooms', 'chatMessages',
  'dmThreads', 'dmMessages', 'payments', 'cryptoInvoices', 'webhookRetries', 'journalEntries',
  'payouts', 'payoutBatches', 'tickets', 'auditLogs', 'oauthAccounts', 'mailRoutes',
  'verificationTokens', 'mailOutbox', 'counterResetLogs', 'creatorTiers',
] as const;

export interface StoreSnapshot {
  version: 1;
  savedAt: string;
  seq: number;
  collections: Partial<Record<(typeof SNAPSHOT_COLLECTIONS)[number], unknown[]>>;
  webhookEvents: Array<[string, WebhookEventRecord]>;
}

export class Store {
  users: UserRecord[] = [];
  sessions: SessionRecord[] = [];
  sessionRevocations: SessionRevocationRecord[] = [];
  kycCases: KycCaseRecord[] = [];
  featureFlags: FeatureFlagRecord[] = [];
  adminOverrides: AdminOverrideRecord[] = [];
  subscriptions: SubscriptionRecord[] = [];
  media: MediaRecord[] = [];
  entitlements: EntitlementRecord[] = [];
  watermarkTraces: WatermarkTraceRecord[] = [];
  liveRooms: LiveRoomRecord[] = [];
  chatMessages: ChatMessageRecord[] = [];
  liveViewerHeartbeats: Map<string, { viewerId: string; roomId: string; lastSeenAt: number }> = new Map();
  dmThreads: DmThreadRecord[] = [];
  dmMessages: DmMessageRecord[] = [];
  payments: PaymentRecord[] = [];
  cryptoInvoices: CryptoInvoiceRecord[] = [];
  webhookEvents: Map<string, WebhookEventRecord> = new Map();
  webhookRetries: WebhookRetryRecord[] = [];
  journalEntries: JournalEntryRecord[] = [];
  payouts: PayoutRecord[] = [];
  payoutBatches: PayoutBatchRecord[] = [];
  tickets: TicketRecord[] = [];
  auditLogs: AuditLogRecord[] = [];
  oauthAccounts: OAuthAccountRecord[] = [];
  mailRoutes: MailRouteRecord[] = [];
  verificationTokens: VerificationTokenRecord[] = [];
  mailOutbox: MailMessageRecord[] = [];
  counterResetLogs: CounterResetLogRecord[] = [];
  creatorTiers: CreatorTierRecord[] = [];
  metrics: MetricsRecord = {
    latencies: [],
    requests: 0,
    rateLimitHits: 0,
    queueDepthBase: 0,
    storageBytes: 0,
    cdnEgressBytes: 0,
    startedAt: new Date().toISOString(),
  };

  private seq = 0;

  constructor(public env: ApiEnv, opts: { seed?: boolean } = {}) {
    if (opts.seed !== false) {
      if (this.env.SEED_DEMO) this.seedDemo();
      else this.seed();
    }
  }

  nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  /** Full copy of the mutable data, used for disk persistence and backups. */
  exportSnapshot(): StoreSnapshot {
    const collections: StoreSnapshot['collections'] = {};
    for (const key of SNAPSHOT_COLLECTIONS) {
      const rows = this[key] as unknown[];
      collections[key] = rows.map((row) => structuredClone(row));
    }
    return {
      version: 1,
      savedAt: new Date().toISOString(),
      seq: this.seq,
      collections,
      webhookEvents: [...this.webhookEvents.entries()].map(([k, v]) => [k, structuredClone(v)] as [string, WebhookEventRecord]),
    };
  }

  /** Replace the in-memory data with a snapshot read from disk. */
  importSnapshot(snap: StoreSnapshot): void {
    if (!snap || snap.version !== 1 || typeof snap.collections !== 'object' || snap.collections === null) {
      throw new Error('unsupported snapshot format');
    }
    const self = this as unknown as Record<string, unknown>;
    for (const key of SNAPSHOT_COLLECTIONS) {
      const rows = snap.collections[key];
      if (Array.isArray(rows)) self[key] = rows;
    }
    this.webhookEvents = new Map(Array.isArray(snap.webhookEvents) ? snap.webhookEvents : []);
    if (typeof snap.seq === 'number' && Number.isFinite(snap.seq)) this.seq = Math.max(this.seq, snap.seq);
  }

  userById(id: string): UserRecord | undefined {
    return this.users.find((u) => u.id === id);
  }

  userByEmail(email: string): UserRecord | undefined {
    const e = email.trim().toLowerCase();
    return this.users.find((u) => u.email.toLowerCase() === e);
  }

  userByHandle(handle: string): UserRecord | undefined {
    const h = handle.trim().toLowerCase();
    return this.users.find((u) => u.handle.toLowerCase() === h);
  }

  flag(key: FlagKey): FeatureFlagRecord {
    const f = this.featureFlags.find((x) => x.key === key);
    if (!f) throw new Error(`Unknown feature flag ${key}`);
    return f;
  }

  isFlagEnabled(key: FlagKey): boolean {
    return this.flag(key).enabled;
  }

  isCreatorPayoutBlocked(creatorId: string): AdminOverrideRecord | undefined {
    return this.adminOverrides.find(
      (o) => o.active && o.scope === 'creator_payout' && o.targetId === creatorId && o.action === 'block',
    );
  }

  activeSubscription(subscriberId: string, creatorId: string): SubscriptionRecord | undefined {
    const now = Date.now();
    return this.subscriptions.find(
      (s) =>
        s.subscriberId === subscriberId &&
        s.creatorId === creatorId &&
        s.status === 'active' &&
        new Date(s.currentPeriodEnd).getTime() > now,
    );
  }

  audit(entry: Omit<AuditLogRecord, 'id' | 'at'> & { at?: string }): AuditLogRecord {
    const log: AuditLogRecord = {
      id: `aud_${String(this.nextSeq()).padStart(6, '0')}`,
      at: entry.at ?? new Date().toISOString(),
      actorId: entry.actorId,
      actorRole: entry.actorRole,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      before: entry.before,
      after: entry.after,
      ip: entry.ip,
      userAgent: entry.userAgent,
    };
    this.auditLogs.push(log);
    return log;
  }

  // -------------------------------------------------------------------------
  // Seed
  // -------------------------------------------------------------------------
  // Production seed: a clean platform with only the owner (super admin) account.
  private seed(): void {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const env = this.env;
    const ownerEmail = (env.OWNER_EMAIL || 'super@shohra.app').trim().toLowerCase();
    const ownerPassword = env.OWNER_PASSWORD || 'ChangeMe!2026';
    const ownerName = env.OWNER_NAME || 'المدير العام';
    const domain = env.MAIL_FROM.split('@')[1] || 'shohra.app';

    this.users = [
      {
        id: 'u_super',
        email: ownerEmail,
        passwordHash: hashPassword(ownerPassword),
        hasPassword: true,
        emailVerified: true,
        counters: { profileViews: 0, loginStreak: 0, unreadBadges: 0, onboardingStep: 0, testMetric: 0 },
        name: ownerName,
        handle: 'owner',
        role: 'SUPER_ADMIN',
        status: 'active',
        kycStatus: 'none',
        riskFlags: [],
        walletCents: 0,
        hue: 270,
        createdAt: iso(now),
      },
    ];

    // Owner-controlled transactional mail routing (addresses + DNS checklist state).
    this.mailRoutes = [
      { id: 'mail_owner', address: `owner@${domain}`, purpose: 'owner', provider: 'resend', enabled: true, forwardTo: `owner@${domain}`, updatedAt: iso(now) },
      { id: 'mail_billing', address: `billing@${domain}`, purpose: 'billing', provider: 'resend', enabled: true, forwardTo: `billing@${domain}`, updatedAt: iso(now) },
      { id: 'mail_support', address: `support@${domain}`, purpose: 'support', provider: 'resend', enabled: true, forwardTo: `support@${domain}`, updatedAt: iso(now) },
      { id: 'mail_security', address: `security@${domain}`, purpose: 'security', provider: 'resend', enabled: true, forwardTo: `security@${domain}`, updatedAt: iso(now) },
      { id: 'mail_noreply', address: `no-reply@${domain}`, purpose: 'noreply', provider: 'resend', enabled: true, forwardTo: `owner@${domain}`, updatedAt: iso(now) },
    ];

    // Feature flags (all other collections start empty).
    this.featureFlags = FLAG_CATALOGUE.map((f) => ({
      key: f.key,
      enabled: f.defaultEnabled,
      updatedAt: iso(now),
      updatedBy: 'u_super',
    }));
    this.seq = 1;
  }

  // Demo seed for tests and local previews (SEED_DEMO=1). Never used in production unless requested.
  private seedDemo(): void {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const daysAgo = (d: number) => iso(now - d * 86400_000);
    const hoursAgo = (h: number) => iso(now - h * 3600_000);
    const minsAgo = (m: number) => iso(now - m * 60_000);
    const env = this.env;

    // Deterministic PRNG so the demo dataset is stable across restarts/tests.
    let seedState = 42;
    const rng = () => {
      seedState |= 0;
      seedState = (seedState + 0x6d2b79f5) | 0;
      let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];

    const pw = hashPassword('demo1234');

    const mkUser = (u: Partial<UserRecord> & Pick<UserRecord, 'id' | 'email' | 'name' | 'handle' | 'role'>): UserRecord => ({
      passwordHash: pw,
      hasPassword: true,
      emailVerified: true,
      counters: { profileViews: 0, loginStreak: 0, unreadBadges: 0, onboardingStep: 0, testMetric: 0 },
      status: 'active',
      kycStatus: 'none',
      riskFlags: [],
      walletCents: 0,
      hue: 270,
      createdAt: daysAgo(120),
      ...u,
    });

    this.users = [
      mkUser({ id: 'u_super', email: 'super@shohra.app', name: 'Noura Al-Saud', handle: 'noura', role: 'SUPER_ADMIN', hue: 280, createdAt: daysAgo(400), lastIp: '10.20.1.4', lastDevice: 'Chrome · macOS' }),
      mkUser({ id: 'u_admin', email: 'admin@shohra.app', name: 'Faisal Rahman', handle: 'faisal', role: 'ADMIN', hue: 210, createdAt: daysAgo(360), lastIp: '10.20.1.8', lastDevice: 'Edge · Windows' }),
      mkUser({ id: 'u_mod', email: 'mod@shohra.app', name: 'Hala Mansour', handle: 'hala', role: 'MODERATOR', hue: 160, createdAt: daysAgo(300), lastIp: '10.20.2.11', lastDevice: 'Safari · iPadOS' }),
      mkUser({ id: 'u_fin', email: 'finance@shohra.app', name: 'Tariq Aziz', handle: 'tariq', role: 'FINANCE_OPS', hue: 35, createdAt: daysAgo(290), lastIp: '10.20.3.5', lastDevice: 'Chrome · Windows' }),
      mkUser({
        id: 'u_lina', email: 'lina@shohra.app', name: 'Lina Al-Harbi', handle: 'lina', role: 'CREATOR',
        kycStatus: 'approved', subPriceCents: 999, hue: 320, createdAt: daysAgo(200), lastIp: '78.93.11.20', lastDevice: 'Chrome · Android',
        bio: 'Studio filmmaker in Riyadh. Weekly behind-the-scenes, film craft and live sessions.',
      }),
      mkUser({
        id: 'u_omar', email: 'omar@shohra.app', name: 'Omar Nasser', handle: 'omar', role: 'CREATOR',
        kycStatus: 'approved', subPriceCents: 1499, hue: 195, createdAt: daysAgo(180), lastIp: '94.56.77.4', lastDevice: 'Safari · iPhone',
        bio: 'Desert drift, track days and car films. New premieres every other week.',
      }),
      mkUser({
        id: 'u_maya', email: 'maya@shohra.app', name: 'Maya Idris', handle: 'maya', role: 'CREATOR',
        kycStatus: 'pending', subPriceCents: 799, hue: 20, createdAt: daysAgo(4), riskFlags: ['new_creator'], lastIp: '51.36.9.30', lastDevice: 'Chrome · Android',
        bio: 'Food and travel shorts. New on Shohra.',
      }),
      mkUser({
        id: 'u_sara', email: 'sara@shohra.app', name: 'Sara Khalid', handle: 'sara', role: 'SUBSCRIBER',
        hue: 140, createdAt: daysAgo(90), lastIp: '188.55.12.71', lastDevice: 'Chrome · Android',
      }),
      mkUser({
        id: 'u_susp', email: 'suspended@shohra.app', name: 'Yousef Karim', handle: 'yousef', role: 'SUBSCRIBER',
        status: 'suspended', statusReason: 'Repeated payment abuse', riskFlags: ['velocity'], hue: 0, createdAt: daysAgo(30), lastIp: '185.220.101.7', lastDevice: 'Firefox · Linux',
      }),
      mkUser({
        id: 'u_shadow', email: 'shadow@shohra.app', name: 'Dana Omar', handle: 'dana', role: 'SUBSCRIBER',
        status: 'shadow_restricted', riskFlags: ['spam_reports'], hue: 55, createdAt: daysAgo(12), lastIp: '102.44.8.19', lastDevice: 'Chrome · Windows',
      }),
      mkUser({
        id: 'u_banned', email: 'banned@shohra.app', name: 'Rami Saleh', handle: 'rami', role: 'SUBSCRIBER',
        status: 'banned', statusReason: 'Content piracy (repeat DMCA)', riskFlags: ['piracy', 'multi_account'], hue: 330, createdAt: daysAgo(45),
      }),
    ];
    this.users.find((u) => u.id === 'u_sara')!.walletCents = 2500;
    // Non-financial engagement counters (demo values; owner tool can reset them to zero).
    const demoCounters: Record<string, Partial<UserCounters>> = {
      u_sara: { profileViews: 42, loginStreak: 6, unreadBadges: 3, onboardingStep: 3, testMetric: 12 },
      u_lina: { profileViews: 1840, loginStreak: 12, unreadBadges: 8, onboardingStep: 5, testMetric: 87 },
      u_omar: { profileViews: 1320, loginStreak: 9, unreadBadges: 4, onboardingStep: 5, testMetric: 54 },
      u_shadow: { profileViews: 5, loginStreak: 1, unreadBadges: 7, onboardingStep: 1, testMetric: 3 },
    };
    for (const u of this.users) {
      const c = demoCounters[u.id];
      if (c) u.counters = { ...u.counters, ...c };
    }

    // Owner-controlled transactional mail routing (addresses + DNS checklist state).
    this.mailRoutes = [
      { id: 'mail_owner', address: `owner@shohra.app`, purpose: 'owner', provider: 'resend', enabled: true, forwardTo: `owner@shohra.app`, updatedAt: daysAgo(30) },
      { id: 'mail_billing', address: `billing@shohra.app`, purpose: 'billing', provider: 'resend', enabled: true, forwardTo: `billing@shohra.app`, updatedAt: daysAgo(30) },
      { id: 'mail_support', address: `support@shohra.app`, purpose: 'support', provider: 'resend', enabled: true, forwardTo: `support@shohra.app`, updatedAt: daysAgo(30) },
      { id: 'mail_security', address: `security@shohra.app`, purpose: 'security', provider: 'resend', enabled: true, forwardTo: `security@shohra.app`, updatedAt: daysAgo(30) },
      { id: 'mail_noreply', address: `no-reply@shohra.app`, purpose: 'noreply', provider: 'resend', enabled: true, forwardTo: `owner@shohra.app`, updatedAt: daysAgo(30) },
    ];

    // Creator subscription tiers (symbolic coin unlock costs + monthly price).
    this.creatorTiers = [
      { id: 'tier_lina_basic', creatorId: 'u_lina', name: 'Supporter', priceCents: 499, coinUnlockCost: 400, active: true },
      { id: 'tier_lina_premium', creatorId: 'u_lina', name: 'Insider', priceCents: 999, coinUnlockCost: 900, active: true },
      { id: 'tier_lina_vip', creatorId: 'u_lina', name: 'Studio Circle', priceCents: 2499, coinUnlockCost: 2000, active: true },
      { id: 'tier_omar_basic', creatorId: 'u_omar', name: 'Track Fan', priceCents: 799, coinUnlockCost: 700, active: true },
      { id: 'tier_omar_premium', creatorId: 'u_omar', name: 'Pit Lane', priceCents: 1499, coinUnlockCost: 1300, active: true },
    ];

    // Feature flags
    this.featureFlags = FLAG_CATALOGUE.map((f) => ({
      key: f.key,
      enabled: f.defaultEnabled,
      updatedAt: daysAgo(60),
      updatedBy: 'u_super',
    }));

    // KYC cases
    this.kycCases = [
      { id: 'kyc_maya', userId: 'u_maya', docType: 'passport', docRef: 'KYC-8841', status: 'pending', submittedAt: daysAgo(2) },
      { id: 'kyc_lina', userId: 'u_lina', docType: 'national_id', docRef: 'KYC-1120', status: 'approved', submittedAt: daysAgo(190), decidedBy: 'u_admin', decidedAt: daysAgo(189) },
      { id: 'kyc_omar', userId: 'u_omar', docType: 'national_id', docRef: 'KYC-1288', status: 'approved', submittedAt: daysAgo(175), decidedBy: 'u_admin', decidedAt: daysAgo(174) },
    ];

    // Media
    const mkMedia = (m: Partial<MediaRecord> & Pick<MediaRecord, 'id' | 'creatorId' | 'title' | 'access' | 'status' | 'hue'>): MediaRecord => ({
      description: '',
      kind: 'video',
      priceCents: null,
      storageKey: `private/media/${m.id}/master.mp4`,
      durationSec: 600,
      views: 0,
      inVault: false,
      createdAt: daysAgo(10),
      ...m,
    });
    this.media = [
      mkMedia({ id: 'm_lina_1', creatorId: 'u_lina', title: 'Behind the scenes: Riyadh studio tour', access: 'subscribers', status: 'approved', hue: 318, durationSec: 742, views: 4820, description: 'Walk through the lighting rig, the lens wall and the color suite.', createdAt: daysAgo(14) }),
      mkMedia({ id: 'm_lina_2', creatorId: 'u_lina', title: 'Weekly Q&A — episode 12', access: 'subscribers', status: 'approved', hue: 300, durationSec: 1850, views: 3110, description: 'Answering subscriber questions on editing rhythm and sound design.', createdAt: daysAgo(7) }),
      mkMedia({ id: 'm_lina_3', creatorId: 'u_lina', title: 'Premium photoshoot reel (PPV)', access: 'ppv', status: 'approved', hue: 42, priceCents: 499, kind: 'photo', durationSec: 95, views: 764, description: '42 edited stills from the neon portrait session.', createdAt: daysAgo(5) }),
      mkMedia({ id: 'm_lina_4', creatorId: 'u_lina', title: 'Late night podcast clip', access: 'free', status: 'approved', hue: 260, kind: 'clip', durationSec: 210, views: 12840, description: 'A free clip about finding your first client.', createdAt: daysAgo(3) }),
      mkMedia({ id: 'm_lina_5', creatorId: 'u_lina', title: 'Unreleased teaser — autumn drop', access: 'subscribers', status: 'pending_review', hue: 290, durationSec: 60, views: 0, description: 'Short teaser awaiting moderation.', createdAt: hoursAgo(6) }),
      mkMedia({ id: 'm_omar_1', creatorId: 'u_omar', title: 'Desert drift — full film', access: 'subscribers', status: 'approved', hue: 200, durationSec: 3240, views: 9020, description: 'The 54-minute director cut shot across Al-Ula dunes.', createdAt: daysAgo(11) }),
      mkMedia({ id: 'm_omar_2', creatorId: 'u_omar', title: 'Track day onboard (PPV)', access: 'ppv', status: 'approved', hue: 12, priceCents: 799, durationSec: 480, views: 1522, description: 'Onboard laps with telemetry overlay in 4K.', createdAt: daysAgo(6) }),
      mkMedia({ id: 'm_omar_3', creatorId: 'u_omar', title: 'Night garage walkthrough', access: 'subscribers', status: 'pending_review', hue: 220, durationSec: 560, views: 0, description: 'Uploaded 40 minutes ago, needs review.', createdAt: minsAgo(40) }),
      mkMedia({ id: 'm_omar_4', creatorId: 'u_omar', title: 'Mirrored clip (removed)', access: 'free', status: 'takedown', kind: 'clip', hue: 0, durationSec: 90, views: 340, description: 'Taken down after a DMCA notice.', createdAt: daysAgo(9), moderatedBy: 'u_mod', moderatedAt: daysAgo(8), moderationNote: 'DMCA-1024: unlicensed footage' }),
      mkMedia({ id: 'm_omar_live_rec', creatorId: 'u_omar', title: 'Desert drift premiere — live replay', access: 'subscribers', status: 'approved', kind: 'live_recording', hue: 205, durationSec: 3680, views: 2210, inVault: true, createdAt: daysAgo(2), liveRoomId: 'room_omar_live', description: 'Automatic recording saved to the creator vault.' }),
    ];

    // Subscriptions + payments + ledger (30 days of history)
    const creators: Array<{ id: string; price: number }> = [
      { id: 'u_lina', price: 999 },
      { id: 'u_omar', price: 1499 },
    ];
    let payN = 0;
    let subN = 0;
    const addPayment = (p: Omit<PaymentRecord, 'updatedAt' | 'metadata'> & { metadata?: Record<string, unknown> }): PaymentRecord => {
      const rec: PaymentRecord = { metadata: {}, ...p, updatedAt: p.createdAt };
      this.payments.push(rec);
      return rec;
    };

    // Sara's demo subscription to Lina (active, 5 days ago, paid by card)
    {
      const created = daysAgo(5);
      const sub: SubscriptionRecord = {
        id: 'sub_sara_lina', creatorId: 'u_lina', subscriberId: 'u_sara', priceCents: 999, rail: 'card',
        status: 'active', startedAt: created, currentPeriodEnd: iso(now + 25 * 86400_000),
      };
      this.subscriptions.push(sub);
      const pay = addPayment({ id: 'pay_seed_sara', userId: 'u_sara', creatorId: 'u_lina', kind: 'subscription', rail: 'card', amountCents: 999, status: 'succeeded', providerRef: 'ch_demo_sara', createdAt: created });
      postPaymentLedger(this, env, pay);
      payN++;
    }

    for (let i = 0; i < 340; i++) {
      const c = i % 9 < 5 ? creators[0] : creators[1];
      const subscriberId = `sub_synth_${String(i + 1).padStart(3, '0')}`;
      const started = daysAgo(rng() * 29.5);
      const roll = rng();
      const rail: Rail = roll < 0.8 ? 'card' : roll < 0.94 ? 'crypto' : 'wallet';
      const canceled = i % 17 === 3;
      this.subscriptions.push({
        id: `sub_${String(++subN).padStart(4, '0')}`,
        creatorId: c.id,
        subscriberId,
        priceCents: c.price,
        rail,
        status: canceled ? 'canceled' : 'active',
        startedAt: started,
        currentPeriodEnd: iso(now + (canceled ? -1 : 30 - (now - new Date(started).getTime()) / 86400_000) * 86400_000 + 86400_000 * 30),
        canceledAt: canceled ? iso(new Date(started).getTime() + 86400_000 * (3 + rng() * 8)) : undefined,
      });
      const pay = addPayment({
        id: `pay_${String(++payN).padStart(5, '0')}`,
        userId: subscriberId,
        creatorId: c.id,
        kind: 'subscription',
        rail,
        amountCents: c.price,
        status: 'succeeded',
        providerRef: `ch_seed_${payN}`,
        createdAt: started,
      });
      postPaymentLedger(this, env, pay);
    }
    // Fix period ends for synthetic active subs to be in the future.
    for (const s of this.subscriptions) {
      if (s.status === 'active' && s.id.startsWith('sub_0')) {
        s.currentPeriodEnd = iso(now + (4 + rng() * 25) * 86400_000);
      }
    }

    // PPV purchases
    const ppvList: Array<{ mediaId: string; creatorId: string; price: number }> = [
      { mediaId: 'm_lina_3', creatorId: 'u_lina', price: 499 },
      { mediaId: 'm_omar_2', creatorId: 'u_omar', price: 799 },
    ];
    for (let i = 0; i < 26; i++) {
      const item = ppvList[i % 2];
      const buyer = `sub_synth_${String(300 + (i % 40)).padStart(3, '0')}`;
      const created = daysAgo(rng() * 6);
      this.entitlements.push({ id: uuid(), userId: buyer, mediaId: item.mediaId, creatorId: item.creatorId, kind: 'ppv', grantedAt: created });
      const pay = addPayment({ id: `pay_${String(++payN).padStart(5, '0')}`, userId: buyer, creatorId: item.creatorId, kind: 'ppv', rail: i % 5 === 0 ? 'crypto' : 'card', amountCents: item.price, status: 'succeeded', providerRef: `ch_seed_${payN}`, metadata: { mediaId: item.mediaId }, createdAt: created });
      postPaymentLedger(this, env, pay);
    }

    // Wallet top-ups
    for (let i = 0; i < 10; i++) {
      const buyer = i === 0 ? 'u_sara' : `sub_synth_${String(200 + i).padStart(3, '0')}`;
      const amount = (1 + Math.floor(rng() * 4)) * 1000;
      const created = daysAgo(rng() * 20);
      const pay = addPayment({ id: `pay_${String(++payN).padStart(5, '0')}`, userId: buyer, kind: 'wallet_topup', rail: i % 4 === 0 ? 'crypto' : 'card', amountCents: amount, status: 'succeeded', providerRef: `ch_seed_${payN}`, createdAt: created });
      postPaymentLedger(this, env, pay);
    }
    // One disputed payment for the chargeback ratio KPI
    {
      const created = daysAgo(8);
      const pay = addPayment({ id: `pay_${String(++payN).padStart(5, '0')}`, userId: 'sub_synth_051', creatorId: 'u_lina', kind: 'subscription', rail: 'card', amountCents: 999, status: 'disputed', providerRef: 'ch_seed_dispute', createdAt: created });
      postPaymentLedger(this, env, pay);
      postJournal(this, {
        refType: 'chargeback', refId: pay.id, memo: `chargeback on payment ${pay.id}`, at: daysAgo(2), createdBy: 'u_fin',
        lines: [{ account: '5010', debitCents: 999 }, { account: '1000', creditCents: 999 }],
      });
    }

    // Payouts
    this.payouts = [
      { id: 'po_lina_1', creatorId: 'u_lina', amountCents: 82000, status: 'pending', rail: 'bank', createdAt: daysAgo(2) },
      { id: 'po_lina_2', creatorId: 'u_lina', amountCents: 54000, status: 'held', holdReason: 'Routine KYC re-check', rail: 'bank', createdAt: daysAgo(4) },
      { id: 'po_omar_1', creatorId: 'u_omar', amountCents: 61000, status: 'pending', rail: 'bank', createdAt: daysAgo(1) },
      { id: 'po_lina_3', creatorId: 'u_lina', amountCents: 30000, status: 'paid', rail: 'bank', batchId: 'pb_seed_1', createdAt: daysAgo(12), releasedAt: daysAgo(11), paidAt: daysAgo(10) },
    ];
    this.payoutBatches = [
      { id: 'pb_seed_1', status: 'paid', totalCents: 30000, payoutCount: 1, createdBy: 'u_fin', createdAt: daysAgo(11), paidAt: daysAgo(10) },
    ];
    postPayoutLedger(this, 'po_lina_3', 'u_lina', 30000, 'u_fin');

    // Watermark traces (includes one suspected leak)
    this.watermarkTraces = [
      { id: 'wmt_seed_1', code: 'WMT-7F3A91C2D0', mediaId: 'm_lina_2', viewerId: 'sub_synth_007', ip: '185.220.101.7', tokenJti: 'seed-jti-1', issuedAt: hoursAgo(20), expiresAt: hoursAgo(19.9), sessionId: 'sess_seed_1' },
      { id: 'wmt_seed_2', code: 'WMT-A18C44E9B7', mediaId: 'm_lina_1', viewerId: 'sub_synth_042', ip: '94.56.77.4', tokenJti: 'seed-jti-2', issuedAt: daysAgo(1), expiresAt: daysAgo(0.99) },
    ];

    // Live rooms
    this.liveRooms = [
      {
        id: 'room_lina_live', creatorId: 'u_lina', title: 'Friday live: studio session', access: 'subscribers',
        status: 'live', ingestKey: 'sk_live_lina_8f2c', slowModeSec: 0, peakViewers: 342, baseViewers: 318,
        startedAt: minsAgo(25), createdAt: minsAgo(30),
      },
      {
        id: 'room_omar_live', creatorId: 'u_omar', title: 'Desert drift premiere', access: 'subscribers',
        status: 'ended', ingestKey: 'sk_live_omar_11ab', slowModeSec: 5, peakViewers: 511, baseViewers: 0,
        startedAt: daysAgo(2), endedAt: iso(now - 2 * 86400_000 + 3680_000), recordingMediaId: 'm_omar_live_rec', createdAt: daysAgo(2),
      },
    ];
    this.chatMessages = [
      { id: 'chat_1', roomId: 'room_lina_live', userId: 'u_sara', userName: 'Sara Khalid', body: 'The lighting setup is amazing!', createdAt: minsAgo(18) },
      { id: 'chat_2', roomId: 'room_lina_live', userId: 'sub_synth_012', userName: 'Fahad', body: 'What lens is on the A-cam?', createdAt: minsAgo(15) },
      { id: 'chat_3', roomId: 'room_lina_live', userId: 'sub_synth_033', userName: 'Reem', body: 'Sending love from Jeddah 💜', createdAt: minsAgo(9) },
    ];

    // Tickets
    this.tickets = [
      { id: 'tkt_1', type: 'dmca', priority: 'urgent', subject: 'DMCA takedown: unreleased studio teaser', body: 'Rights holder reports that m_lina_5 contains licensed footage used without permission.', reporter: 'RightsGuard Agency', targetType: 'media', targetId: 'm_lina_5', status: 'open', createdAt: hoursAgo(5) },
      { id: 'tkt_2', type: 'policy', priority: 'high', subject: 'Harassment report in live chat', body: 'Viewer reports repeated targeted messages during the desert premiere.', reporter: 'Viewer report #5521', targetType: 'live_room', targetId: 'room_omar_live', status: 'open', createdAt: hoursAgo(30) },
      { id: 'tkt_3', type: 'billing', priority: 'normal', subject: 'Possible duplicate card charge', body: 'Subscriber sees two charges of $9.99 on the same day for sub_synth_014.', reporter: 'sara@shohra.app', targetType: 'payment', targetId: 'pay_00003', status: 'open', createdAt: hoursAgo(9) },
      { id: 'tkt_4', type: 'security', priority: 'normal', subject: 'Suspicious login from new device', body: 'Blocked by risk rule; user verified by email.', reporter: 'risk-engine', targetType: 'user', targetId: 'u_sara', status: 'resolved', resolution: 'User confirmed the device. No action needed.', resolvedBy: 'u_mod', resolvedAt: hoursAgo(70), createdAt: daysAgo(4) },
    ];

    // DMs
    this.dmThreads = [
      { id: 'dm_1', creatorId: 'u_lina', subscriberId: 'u_sara', createdAt: daysAgo(4) },
    ];
    this.dmMessages = [
      { id: 'dmm_1', threadId: 'dm_1', senderId: 'u_sara', body: 'Salam Lina! Will the live session cover color grading?', createdAt: daysAgo(2) },
      { id: 'dmm_2', threadId: 'dm_1', senderId: 'u_lina', body: 'Yes! The last 20 minutes are all about the grade.', createdAt: daysAgo(2) },
    ];

    // Webhook inbox (with 2 failed events for the ops dashboard)
    const wh = (e: WebhookEventRecord) => this.webhookEvents.set(`${e.provider}:${e.eventId}`, e);
    wh({ provider: 'cards', eventId: 'evt_seed_ok_1', eventType: 'charge.succeeded', payloadHash: sha256Hex('seed1'), receivedAt: hoursAgo(12), processedAt: hoursAgo(12), status: 'processed', attempts: 1, payload: { type: 'charge.succeeded' } });
    wh({ provider: 'cards', eventId: 'evt_seed_fail_1', eventType: 'charge.succeeded', payloadHash: sha256Hex('seed2'), receivedAt: hoursAgo(3), status: 'failed', attempts: 3, lastError: 'ledger timeout while posting journal', payload: { type: 'charge.succeeded' } });
    wh({ provider: 'cards', eventId: 'evt_seed_fail_2', eventType: 'charge.refunded', payloadHash: sha256Hex('seed3'), receivedAt: hoursAgo(1), status: 'failed', attempts: 2, lastError: 'HTTP 502 from processor when acknowledging', payload: { type: 'charge.refunded' } });
    wh({ provider: 'crypto', eventId: 'evt_seed_crypto_1', eventType: 'invoice.confirming', payloadHash: sha256Hex('seed4'), receivedAt: hoursAgo(6), processedAt: hoursAgo(6), status: 'processed', attempts: 1, payload: { type: 'invoice.confirming' } });
    this.webhookRetries = [
      { id: 'whr_1', provider: 'cards', eventId: 'evt_seed_fail_1', attempt: 1, status: 'failed', error: 'timeout', at: hoursAgo(2.8) },
      { id: 'whr_2', provider: 'cards', eventId: 'evt_seed_fail_1', attempt: 2, status: 'failed', error: 'timeout', at: hoursAgo(2.5) },
      { id: 'whr_3', provider: 'cards', eventId: 'evt_seed_fail_1', attempt: 3, status: 'failed', error: 'ledger timeout while posting journal', at: hoursAgo(2.2) },
      { id: 'whr_4', provider: 'cards', eventId: 'evt_seed_fail_2', attempt: 1, status: 'failed', error: 'HTTP 502', at: hoursAgo(0.9) },
      { id: 'whr_5', provider: 'cards', eventId: 'evt_seed_fail_2', attempt: 2, status: 'failed', error: 'HTTP 502', at: hoursAgo(0.6) },
    ];

    // Metrics
    this.metrics.rateLimitHits = 37;
    this.metrics.requests = 18240;
    this.metrics.queueDepthBase = 14;
    this.metrics.storageBytes = 8.62 * 1024 ** 4;
    this.metrics.cdnEgressBytes = 3.41 * 1024 ** 4;
    for (let i = 0; i < 240; i++) this.metrics.latencies.push(Math.round(24 + rng() * 58 + (i % 37 === 0 ? 140 : 0)));

    // Audit trail
    this.auditLogs = [
      { id: 'aud_seed_1', actorId: 'u_mod', actorRole: 'MODERATOR', action: 'media.moderate', targetType: 'media', targetId: 'm_omar_4', before: { status: 'approved' }, after: { status: 'takedown', note: 'DMCA-1024: unlicensed footage' }, ip: '10.20.2.11', at: daysAgo(8) },
      { id: 'aud_seed_2', actorId: 'u_fin', actorRole: 'FINANCE_OPS', action: 'payout.hold', targetType: 'payout', targetId: 'po_lina_2', before: { status: 'pending' }, after: { status: 'held', reason: 'Routine KYC re-check' }, ip: '10.20.3.5', at: daysAgo(4) },
      { id: 'aud_seed_3', actorId: 'u_admin', actorRole: 'ADMIN', action: 'flag.toggle', targetType: 'feature_flag', targetId: 'dms', before: { enabled: false }, after: { enabled: true }, ip: '10.20.1.8', at: daysAgo(2) },
      { id: 'aud_seed_4', actorId: 'u_admin', actorRole: 'ADMIN', action: 'user.restrict', targetType: 'user', targetId: 'u_susp', before: { status: 'active' }, after: { status: 'suspended', reason: 'Repeated payment abuse' }, ip: '10.20.1.8', at: daysAgo(1) },
    ];
    // keep seq ahead of seeded ids
    this.seq = 1000;
    void AUDIT_ACTIONS;
    void CRYPTO_RATES;
    void randomId;
    void pick;
  }
}
