import type { Lang } from './i18n-core';

export interface ChipStyle {
  text: string;
  cls: string;
}

const pickL = (lang: Lang, ar: string, en: string) => (lang === 'ar' ? ar : en);

export function roleLabel(role: string, lang: Lang): string {
  const map: Record<string, [string, string]> = {
    SUPER_ADMIN: ['مدير عام', 'Super admin'],
    ADMIN: ['مدير', 'Admin'],
    MODERATOR: ['مشرف', 'Moderator'],
    FINANCE_OPS: ['عمليات مالية', 'Finance ops'],
    CREATOR: ['مبدع', 'Creator'],
    SUBSCRIBER: ['مشترك', 'Subscriber'],
    GUEST: ['زائر', 'Guest'],
  };
  const pair = map[role] ?? [role, role];
  return pickL(lang, pair[0], pair[1]);
}

export function roleChipClass(role: string): string {
  if (role === 'SUPER_ADMIN') return 'chip-gold';
  if (role === 'ADMIN') return 'chip-violet';
  if (role === 'MODERATOR') return 'chip-sky';
  if (role === 'FINANCE_OPS') return 'chip-emerald';
  if (role === 'CREATOR') return 'chip-rose';
  return 'chip-slate';
}

export function userStatusChip(status: string, lang: Lang): ChipStyle {
  const map: Record<string, [string, string, string]> = {
    active: ['نشط', 'Active', 'chip-emerald'],
    suspended: ['موقوف', 'Suspended', 'chip-amber'],
    banned: ['محظور', 'Banned', 'chip-rose'],
    shadow_restricted: ['تقييد خفي', 'Shadow-restricted', 'chip-sky'],
  };
  const row = map[status] ?? [status, status, 'chip-slate'];
  return { text: pickL(lang, row[0], row[1]), cls: row[2] };
}

export function kycChip(status: string, lang: Lang): ChipStyle {
  const map: Record<string, [string, string, string]> = {
    none: ['غير مطلوب', 'Not required', 'chip-slate'],
    pending: ['قيد المراجعة', 'Pending review', 'chip-amber'],
    approved: ['موثّق', 'Verified', 'chip-emerald'],
    rejected: ['مرفوض', 'Rejected', 'chip-rose'],
  };
  const row = map[status] ?? [status, status, 'chip-slate'];
  return { text: pickL(lang, row[0], row[1]), cls: row[2] };
}

export function mediaStatusChip(status: string, lang: Lang): ChipStyle {
  const map: Record<string, [string, string, string]> = {
    approved: ['منشور', 'Published', 'chip-emerald'],
    pending_review: ['بانتظار المراجعة', 'Pending review', 'chip-amber'],
    blurred: ['مموّه', 'Blurred', 'chip-sky'],
    takedown: ['محذوف', 'Removed', 'chip-rose'],
  };
  const row = map[status] ?? [status, status, 'chip-slate'];
  return { text: pickL(lang, row[0], row[1]), cls: row[2] };
}

export function accessLabel(access: string, lang: Lang): string {
  if (access === 'free') return pickL(lang, 'مجاني', 'Free');
  if (access === 'subscribers') return pickL(lang, 'للمشتركين', 'Subscribers');
  return pickL(lang, 'دفع لكل مشاهدة', 'PPV');
}

export function payoutStatusChip(status: string, lang: Lang): ChipStyle {
  const map: Record<string, [string, string, string]> = {
    pending: ['معلّق', 'Pending', 'chip-slate'],
    held: ['موقوف', 'On hold', 'chip-amber'],
    released: ['جاهز للتحويل', 'Released', 'chip-sky'],
    in_batch: ['في دفعة', 'In batch', 'chip-violet'],
    paid: ['مدفوع', 'Paid', 'chip-emerald'],
    rejected: ['مرفوض', 'Rejected', 'chip-rose'],
  };
  const row = map[status] ?? [status, status, 'chip-slate'];
  return { text: pickL(lang, row[0], row[1]), cls: row[2] };
}

export function paymentStatusChip(status: string, lang: Lang): ChipStyle {
  const map: Record<string, [string, string, string]> = {
    pending: ['قيد الانتظار', 'Pending', 'chip-amber'],
    succeeded: ['ناجحة', 'Succeeded', 'chip-emerald'],
    failed: ['فاشلة', 'Failed', 'chip-rose'],
    refunded: ['مستردة', 'Refunded', 'chip-sky'],
    disputed: ['نزاع', 'Disputed', 'chip-rose'],
  };
  const row = map[status] ?? [status, status, 'chip-slate'];
  return { text: pickL(lang, row[0], row[1]), cls: row[2] };
}

export function cryptoStatusChip(status: string, lang: Lang): ChipStyle {
  const map: Record<string, [string, string, string]> = {
    pending: ['بانتظار الدفع', 'Awaiting payment', 'chip-slate'],
    confirming: ['قيد التأكيد', 'Confirming', 'chip-amber'],
    settled: ['تمت التسوية', 'Settled', 'chip-emerald'],
    expired: ['منتهية', 'Expired', 'chip-slate'],
    underpaid: ['دفع ناقص', 'Underpaid', 'chip-rose'],
  };
  const row = map[status] ?? [status, status, 'chip-slate'];
  return { text: pickL(lang, row[0], row[1]), cls: row[2] };
}

export function liveStatusChip(status: string, lang: Lang): ChipStyle {
  const map: Record<string, [string, string, string]> = {
    live: ['مباشر', 'Live', 'chip-rose'],
    ended: ['منتهي', 'Ended', 'chip-slate'],
    killed: ['مقطوع', 'Cut by moderation', 'chip-amber'],
    offline: ['غير متصل', 'Offline', 'chip-slate'],
  };
  const row = map[status] ?? [status, status, 'chip-slate'];
  return { text: pickL(lang, row[0], row[1]), cls: row[2] };
}

export function flagLabel(key: string, lang: Lang): { name: string; desc: string } {
  const map: Record<string, [string, string, string, string]> = {
    card_checkout: ['الدفع بالبطاقة', 'Card checkout', 'قبول مدفوعات البطاقات للاشتراكات والمحتوى المدفوع.', 'Accept card payments for subscriptions, PPV and top-ups.'],
    crypto_payments: ['المدفوعات الرقمية', 'Crypto payments', 'إنشاء فواتير عملات رقمية متعددة الشبكات وقبول التأكيدات.', 'Create multi-network crypto invoices and accept confirmations.'],
    ppv_unlocks: ['فتح المحتوى المدفوع', 'PPV unlocks', 'السماح بفتح المحتوى المدفوع لكل مشاهدة.', 'Allow pay-per-view unlocks of gated media.'],
    creator_payouts: ['تحويلات المبدعين', 'Creator payouts', 'تحرير التحويلات وبناء دفعات الدفع.', 'Release payouts and build payout batches.'],
    dms: ['الرسائل المباشرة', 'Direct messages', 'رسائل بين المبدع والمشترك.', 'Creator ↔ subscriber direct messages.'],
    live_streaming: ['البث المباشر', 'Live streaming', 'بدء الغرف المباشرة والاستقبال والدردشة.', 'Start live rooms, WHIP ingest and live chat.'],
    signups: ['التسجيل الجديد', 'New signups', 'السماح بإنشاء حسابات جديدة.', 'Allow new account registrations.'],
  };
  const row = map[key] ?? [key, key, '', ''];
  return { name: pickL(lang, row[0], row[1]), desc: pickL(lang, row[2], row[3]) };
}

export function auditLabel(action: string, lang: Lang): string {
  const map: Record<string, [string, string]> = {
    'auth.login': ['تسجيل دخول', 'Sign in'],
    'auth.login_failed': ['فشل تسجيل دخول', 'Failed sign-in'],
    'auth.logout': ['تسجيل خروج', 'Sign out'],
    'auth.signup': ['حساب جديد', 'New signup'],
    'user.restrict': ['تقييد مستخدم', 'Restrict user'],
    'user.ban': ['حظر مستخدم', 'Ban user'],
    'user.reactivate': ['إعادة تفعيل', 'Reactivate user'],
    'user.role_change': ['تغيير دور', 'Role change'],
    'user.risk_flag': ['تحديث أعلام الخطر', 'Risk flags updated'],
    'session.revoke': ['إلغاء جلسات', 'Revoke sessions'],
    'kyc.approve': ['قبول توثيق', 'KYC approved'],
    'kyc.reject': ['رفض توثيق', 'KYC rejected'],
    'flag.toggle': ['مفتاح ميزة', 'Feature flag'],
    'override.create': ['حظر تحويلات', 'Payout block'],
    'override.revoke': ['رفع حظر تحويلات', 'Payout block removed'],
    'media.moderate': ['مراجعة محتوى', 'Moderate media'],
    'media.takedown': ['حذف محتوى', 'Take down media'],
    'media.upload': ['رفع محتوى', 'Upload media'],
    'media.view': ['مشاهدة', 'View'],
    'live.start': ['بدء بث', 'Start live'],
    'live.end': ['إنهاء بث', 'End live'],
    'live.kill': ['قطع بث', 'Kill live'],
    'live.chat.delete': ['حذف رسالة', 'Delete chat message'],
    'ticket.resolve': ['حل تذكرة', 'Resolve ticket'],
    'payment.refund': ['استرداد دفعة', 'Refund payment'],
    'payout.hold': ['إيقاف تحويل', 'Hold payout'],
    'payout.release': ['تحرير تحويل', 'Release payout'],
    'payout.batch': ['إنشاء دفعة', 'Create payout batch'],
    'payout.paid': ['دفع دفعة', 'Pay payout batch'],
    'export.data': ['تصدير بيانات', 'Export data'],
  };
  const row = map[action] ?? [action, action];
  return pickL(lang, row[0], row[1]);
}

export function ticketTypeLabel(type: string, lang: Lang): string {
  const map: Record<string, [string, string]> = {
    dmca: ['حقوق نشر DMCA', 'DMCA'],
    policy: ['سياسة المحتوى', 'Policy'],
    billing: ['فواتير', 'Billing'],
    security: ['أمان', 'Security'],
    support: ['دعم فني', 'Support'],
  };
  const row = map[type] ?? [type, type];
  return pickL(lang, row[0], row[1]);
}

export function ticketPriorityChip(priority: string, lang: Lang): ChipStyle {
  const map: Record<string, [string, string, string]> = {
    urgent: ['عاجل', 'Urgent', 'chip-rose'],
    high: ['مرتفع', 'High', 'chip-amber'],
    normal: ['عادي', 'Normal', 'chip-slate'],
    low: ['منخفض', 'Low', 'chip-slate'],
  };
  const row = map[priority] ?? [priority, priority, 'chip-slate'];
  return { text: pickL(lang, row[0], row[1]), cls: row[2] };
}

export function ticketStatusChip(status: string, lang: Lang): ChipStyle {
  if (status === 'open') return { text: pickL(lang, 'مفتوحة', 'Open'), cls: 'chip-amber' };
  if (status === 'dismissed') return { text: pickL(lang, 'مرفوضة', 'Dismissed'), cls: 'chip-slate' };
  return { text: pickL(lang, 'محلولة', 'Resolved'), cls: 'chip-emerald' };
}
