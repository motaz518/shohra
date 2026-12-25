// @shohra/shared — domain types, RBAC matrix, feature flag catalogue and money helpers.
// Consumed by both the API and the web app (source-level TS, bundled by tsx / Vite).

export const ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'MODERATOR',
  'FINANCE_OPS',
  'CREATOR',
  'SUBSCRIBER',
  'GUEST',
] as const;

export type Role = (typeof ROLES)[number];

export const ADMIN_ROLES: Role[] = ['SUPER_ADMIN', 'ADMIN', 'MODERATOR', 'FINANCE_OPS'];

export type Permission =
  | 'dashboard.admin'
  | 'users.read'
  | 'users.restrict'
  | 'users.ban'
  | 'users.role'
  | 'sessions.revoke'
  | 'kyc.review'
  | 'flags.manage'
  | 'overrides.manage'
  | 'media.review'
  | 'media.takedown'
  | 'live.view'
  | 'live.kill'
  | 'finance.read'
  | 'finance.refund'
  | 'finance.payouts.manage'
  | 'finance.export'
  | 'finance.simulate'
  | 'ledger.read'
  | 'system.read'
  | 'audit.read'
  | 'tickets.manage'
  | 'creator.studio'
  | 'live.start'
  | 'subscriber.access'
  | 'dm.use'
  | 'payments.create'
  | 'media.play'
  | 'live.watch'
  | 'owner.manage';

const CREATOR_PERMS: Permission[] = [
  'creator.studio',
  'dm.use',
  'payments.create',
  'media.play',
  'live.watch',
  'live.start',
];

const SUBSCRIBER_PERMS: Permission[] = [
  'subscriber.access',
  'dm.use',
  'payments.create',
  'media.play',
  'live.watch',
];

const GUEST_PERMS: Permission[] = ['live.watch'];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  SUPER_ADMIN: [
    'dashboard.admin',
    'users.read',
    'users.restrict',
    'users.ban',
    'users.role',
    'sessions.revoke',
    'kyc.review',
    'flags.manage',
    'overrides.manage',
    'media.review',
    'media.takedown',
    'live.view',
    'live.kill',
    'finance.read',
    'finance.refund',
    'finance.payouts.manage',
    'finance.export',
    'finance.simulate',
    'ledger.read',
    'system.read',
    'audit.read',
    'tickets.manage',
    'media.play',
    'owner.manage',
  ],
  ADMIN: [
    'dashboard.admin',
    'users.read',
    'users.restrict',
    'users.ban',
    'sessions.revoke',
    'kyc.review',
    'flags.manage',
    'overrides.manage',
    'media.review',
    'media.takedown',
    'live.view',
    'live.kill',
    'finance.read',
    'ledger.read',
    'system.read',
    'audit.read',
    'tickets.manage',
    'media.play',
  ],
  MODERATOR: [
    'dashboard.admin',
    'users.read',
    'users.restrict',
    'sessions.revoke',
    'media.review',
    'media.takedown',
    'live.view',
    'live.kill',
    'tickets.manage',
    'media.play',
  ],
  FINANCE_OPS: [
    'dashboard.admin',
    'users.read',
    'finance.read',
    'finance.refund',
    'finance.payouts.manage',
    'finance.export',
    'finance.simulate',
    'ledger.read',
    'audit.read',
    'media.play',
  ],
  CREATOR: CREATOR_PERMS,
  SUBSCRIBER: SUBSCRIBER_PERMS,
  GUEST: GUEST_PERMS,
};

export function can(role: Role | string | undefined, permission: Permission | string): boolean {
  if (!role) return false;
  const perms = ROLE_PERMISSIONS[role as Role];
  if (!perms) return false;
  return (perms as string[]).includes(permission);
}

// ---------------------------------------------------------------------------
// Feature flags / kill switches
// ---------------------------------------------------------------------------

export type FlagKey =
  | 'crypto_payments'
  | 'card_checkout'
  | 'ppv_unlocks'
  | 'dms'
  | 'live_streaming'
  | 'signups'
  | 'creator_payouts';

export interface FlagDefinition {
  key: FlagKey;
  name: string;
  nameAr: string;
  description: string;
  category: 'payments' | 'product' | 'growth' | 'finance';
  killSwitch: boolean;
  defaultEnabled: boolean;
}

export const FLAG_CATALOGUE: FlagDefinition[] = [
  { key: 'card_checkout', name: 'Card checkout', nameAr: 'الدفع بالبطاقة', description: 'Accept card payments for subscriptions, PPV and top-ups.', category: 'payments', killSwitch: true, defaultEnabled: true },
  { key: 'crypto_payments', name: 'Crypto payments', nameAr: 'المدفوعات الرقمية', description: 'Create multi-network crypto invoices and accept confirmations.', category: 'payments', killSwitch: true, defaultEnabled: true },
  { key: 'ppv_unlocks', name: 'PPV unlocks', nameAr: 'فتح المحتوى المدفوع', description: 'Allow pay-per-view unlocks of gated media.', category: 'payments', killSwitch: true, defaultEnabled: true },
  { key: 'creator_payouts', name: 'Creator payouts', nameAr: 'تحويلات صنّاع المحتوى', description: 'Release payouts and build payout batches.', category: 'finance', killSwitch: true, defaultEnabled: true },
  { key: 'dms', name: 'Direct messages', nameAr: 'الرسائل المباشرة', description: 'Creator ↔ subscriber direct messages.', category: 'product', killSwitch: true, defaultEnabled: true },
  { key: 'live_streaming', name: 'Live streaming', nameAr: 'البث المباشر', description: 'Start live rooms, WHIP ingest and live chat.', category: 'product', killSwitch: true, defaultEnabled: true },
  { key: 'signups', name: 'New signups', nameAr: 'التسجيل الجديد', description: 'Allow new subscriber and creator accounts to register.', category: 'growth', killSwitch: false, defaultEnabled: true },
];

// ---------------------------------------------------------------------------
// Domain unions
// ---------------------------------------------------------------------------

export type UserStatus = 'active' | 'suspended' | 'banned' | 'shadow_restricted';
export type KycStatus = 'none' | 'pending' | 'approved' | 'rejected';
export type Rail = 'card' | 'wallet' | 'crypto';
export type MediaAccess = 'free' | 'subscribers' | 'ppv';
export type MediaStatus = 'pending_review' | 'approved' | 'blurred' | 'takedown';
export type CryptoNetwork = 'BTC' | 'ETH' | 'USDT_TRC20' | 'USDT_POLYGON';
export type CryptoStatus = 'pending' | 'confirming' | 'settled' | 'expired' | 'underpaid';
export type PayoutStatus = 'pending' | 'held' | 'released' | 'in_batch' | 'paid' | 'rejected';
export type LiveStatus = 'offline' | 'live' | 'ended' | 'killed';

export const CRYPTO_NETWORKS: CryptoNetwork[] = ['BTC', 'ETH', 'USDT_TRC20', 'USDT_POLYGON'];

// USD cents per 1 unit of coin (demo oracle)
export const CRYPTO_RATES: Record<CryptoNetwork, number> = {
  BTC: 9600000,
  ETH: 320000,
  USDT_TRC20: 100,
  USDT_POLYGON: 100,
};

export interface UserCounters {
  profileViews: number;
  loginStreak: number;
  unreadBadges: number;
  onboardingStep: number;
  testMetric: number;
}

export interface UserDTO {
  id: string;
  email: string;
  name: string;
  handle: string;
  role: Role;
  status: UserStatus;
  kycStatus: KycStatus;
  riskFlags: string[];
  suspendedReason?: string;
  emailVerified: boolean;
  counters: UserCounters;
  walletCents: number;
  createdAt: string;
  hue: number;
  subPriceCents?: number;
  bio?: string;
  lastIp?: string;
  lastDevice?: string;
}

export interface KpiSnapshot {
  mrrCents: number;
  arrCents: number;
  grossVolume30dCents: number;
  netTake30dCents: number;
  activeSubscribers: number;
  churnRate: number;
  liveViewers: number;
  liveRooms: number;
  failedWebhooks: number;
  chargebackRatio: number;
  openTickets: number;
  pendingReview: number;
  totalUsers: number;
  at: string;
}

export interface TimeseriesPoint {
  date: string;
  grossCents: number;
  netCents: number;
  subs: number;
}

export interface FeeSplitInput {
  amountCents: number;
  platformFeeBps: number;
  processorFeeBps: number;
  processorFeeFixedCents: number;
  rail: Rail;
}

export interface FeeSplitResult {
  grossCents: number;
  processorFeeCents: number;
  platformFeeCents: number;
  creatorNetCents: number;
  effectiveTakeBps: number;
}

export function computeFeeSplit(input: FeeSplitInput): FeeSplitResult {
  const gross = Math.max(0, Math.round(input.amountCents));
  const processorFee =
    input.rail === 'card'
      ? Math.round((gross * input.processorFeeBps) / 10000) + input.processorFeeFixedCents
      : 0;
  const platformFee = Math.round((gross * input.platformFeeBps) / 10000);
  const creatorNet = Math.max(0, gross - processorFee - platformFee);
  return {
    grossCents: gross,
    processorFeeCents: Math.max(0, Math.min(processorFee, gross)),
    platformFeeCents: platformFee,
    creatorNetCents: creatorNet,
    effectiveTakeBps: gross === 0 ? 0 : Math.round(((gross - creatorNet) / gross) * 10000),
  };
}

export function formatCents(cents: number, currency = 'USD'): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}$${whole}.${frac} ${currency === 'USD' ? '' : currency}`.trim();
}

export const AUDIT_ACTIONS = [
  'auth.login',
  'auth.login_failed',
  'auth.logout',
  'auth.signup',
  'user.restrict',
  'user.ban',
  'user.reactivate',
  'user.role_change',
  'user.risk_flag',
  'session.revoke',
  'kyc.approve',
  'kyc.reject',
  'flag.toggle',
  'override.create',
  'override.revoke',
  'media.moderate',
  'media.upload',
  'media.takedown',
  'live.start',
  'live.kill',
  'ticket.resolve',
  'payment.refund',
  'payout.hold',
  'payout.release',
  'payout.batch',
  'payout.paid',
  'export.data',
  'auth.email_verified',
  'auth.password_reset',
  'auth.oauth_login',
  'auth.oauth_signup',
  'auth.oauth_link',
  'auth.oauth_unlink',
  'mail_routes.update',
  'counters.reset',
] as const;
