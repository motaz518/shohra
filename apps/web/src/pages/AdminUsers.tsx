import { useCallback, useEffect, useMemo, useState } from 'react';
import { ROLES } from '@shohra/shared';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { dateShort, money, timeAgo } from '../lib/format';
import { kycChip, kycChip as _kyc, roleChipClass, roleLabel, userStatusChip, paymentStatusChip } from '../lib/labels';
import { Avatar, Button, Card, Drawer, EmptyState, ErrorNote, Icon, Modal, SectionHeader, Skeleton, Tabs, useToast } from '../components/ui';

interface UserRow {
  id: string;
  name: string;
  email: string;
  handle: string;
  role: string;
  status: string;
  statusReason?: string;
  kycStatus: string;
  walletCents: number;
  riskFlags: string[];
  hue: number;
  createdAt: string;
  activeSessions?: number;
  subscriptions?: number;
  payoutBlocked?: boolean;
}

interface Detail {
  user: UserRow;
  sessions: Array<{ sid: string; device: string; ip: string; createdAt: string; lastSeenAt: string; expiresAt: string; revokedAt?: string }>;
  revocations: Array<{ id: string; scope: string; reason: string; createdAt: string }>;
  kycCases: Array<{ id: string; status: string; submittedAt: string; decidedAt?: string; note?: string }>;
  payments: Array<{ id: string; amountCents: number; status: string; kind: string; rail: string; createdAt: string }>;
  activeSubscription: { id: string; status: string; currentPeriodEnd: string } | null;
}

type TabId = 'all' | 'active' | 'suspended' | 'banned' | 'shadow_restricted' | 'creators' | 'restricted';
void _kyc;

export function AdminUsers() {
  const { t, lang } = useI18n();
  const { has, user: me } = useAuth();
  const toast = useToast();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<TabId>('all');
  const [roleFilter, setRoleFilter] = useState('');
  const [kycFilter, setKycFilter] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionModal, setActionModal] = useState<{ action: 'suspend' | 'ban' | 'shadow_restrict' } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [riskInput, setRiskInput] = useState('');
  const [roleDraft, setRoleDraft] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ users: UserRow[]; total: number }>('/api/admin/users', {
        query: { q, role: roleFilter, kyc: kycFilter, status: tab === 'all' || tab === 'creators' || tab === 'restricted' ? '' : tab, creators: tab === 'creators' ? '1' : '', restricted: tab === 'restricted' ? '1' : '', pageSize: 200 },
      });
      setUsers(res.users);
      setTotal(res.total);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل المستخدمين', 'Could not load users'));
    } finally {
      setLoading(false);
    }
  }, [q, roleFilter, kycFilter, tab, t]);

  useEffect(() => {
    const id = window.setTimeout(() => void load(), 200);
    return () => window.clearTimeout(id);
  }, [load]);

  const openDetail = async (id: string) => {
    setDetailOpen(true);
    setDetail(null);
    setDetailLoading(true);
    try {
      const res = await api<Detail>(`/api/admin/users/${id}`);
      setDetail(res);
      setRoleDraft(res.user.role);
      setRiskInput(res.user.riskFlags.join(', '));
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('تعذّر تحميل المستخدم', 'Could not load the user'));
      setDetailOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const runAction = async (ids: string[], action: 'suspend' | 'ban' | 'shadow_restrict' | 'reactivate', why: string) => {
    let ok = 0;
    let lastError = '';
    for (const id of ids) {
      try {
        await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { action, reason: why } });
        ok += 1;
      } catch (e) {
        lastError = e instanceof ApiError ? e.message : 'failed';
      }
    }
    if (ok > 0) toast.push('ok', t(`تم تطبيق الإجراء على ${ok} مستخدم`, `Action applied to ${ok} user(s)`));
    if (lastError && ok < ids.length) toast.push('err', lastError);
    setSelected(new Set());
    await load();
    if (detail) await openDetail(detail.user.id);
  };

  const submitAction = async () => {
    if (!actionModal) return;
    setBusy('action');
    try {
      if (detail) await runAction([detail.user.id], actionModal.action, reason);
      else await runAction([...selected], actionModal.action, reason);
      setActionModal(null);
      setReason('');
    } finally {
      setBusy('');
    }
  };

  const revokeSessions = async (id: string) => {
    setBusy('revoke');
    try {
      const res = await api<{ revokedSessions: number }>(`/api/admin/users/${id}/revoke-sessions`, { method: 'POST', body: { reason: 'Admin revocation' } });
      toast.push('ok', t(`تم إلغاء ${res.revokedSessions} جلسة`, `${res.revokedSessions} session(s) revoked`));
      await openDetail(id);
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الإلغاء', 'Revoke failed'));
    } finally {
      setBusy('');
    }
  };

  const saveRisk = async (id: string) => {
    setBusy('risk');
    try {
      const flags = riskInput.split(',').map((s) => s.trim()).filter(Boolean);
      await api(`/api/admin/users/${id}/risk-flags`, { method: 'PATCH', body: { flags } });
      toast.push('ok', t('تم تحديث أعلام الخطر', 'Risk flags updated'));
      await openDetail(id);
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل التحديث', 'Update failed'));
    } finally {
      setBusy('');
    }
  };

  const saveRole = async (id: string) => {
    setBusy('role');
    try {
      await api(`/api/admin/users/${id}/role`, { method: 'POST', body: { role: roleDraft } });
      toast.push('ok', t('تم تغيير الدور وإلغاء الجلسات', 'Role changed and sessions revoked'));
      await openDetail(id);
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل تغيير الدور', 'Role change failed'));
    } finally {
      setBusy('');
    }
  };

  const decideKyc = async (caseId: string, decision: 'approve' | 'reject') => {
    setBusy('kyc');
    try {
      await api(`/api/admin/kyc/${caseId}/decision`, { method: 'POST', body: { decision } });
      toast.push('ok', decision === 'approve' ? t('تم قبول التوثيق', 'KYC approved') : t('تم رفض التوثيق', 'KYC rejected'));
      if (detail) await openDetail(detail.user.id);
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل القرار', 'Decision failed'));
    } finally {
      setBusy('');
    }
  };

  const allSelected = users.length > 0 && users.every((u) => selected.has(u.id));
  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(users.map((u) => u.id)));
  };
  const toggleOne = (id: string) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const tabs: Array<{ id: TabId; label: string }> = [
    { id: 'all', label: t('الكل', 'All') },
    { id: 'active', label: t('نشط', 'Active') },
    { id: 'creators', label: t('المبدعون', 'Creators') },
    { id: 'restricted', label: t('عليهم أعلام', 'Flagged') },
    { id: 'suspended', label: t('موقوف', 'Suspended') },
    { id: 'banned', label: t('محظور', 'Banned') },
  ];

  const canModerate = has('users.restrict');
  const canBan = has('users.ban');

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="users"
        title={t('المستخدمون والتوثيق', 'Users & KYC')}
        sub={t(`${total} حساب — إدارة الحسابات، الجلسات، الأدوار والتوثيق.`, `${total} accounts — manage accounts, sessions, roles and KYC.`)}
        actions={<Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      <Card className="p-3 sm:p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-2">
          <div className="relative flex-1">
            <Icon name="search" className="w-4 h-4 absolute top-1/2 -translate-y-1/2 start-3 text-slate-500" />
            <input className="input ps-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('ابحث بالاسم أو البريد أو المعرّف…', 'Search name, email or handle…')} aria-label={t('بحث', 'Search')} />
          </div>
          <select className="input md:w-44" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label={t('الدور', 'Role')}>
            <option value="">{t('كل الأدوار', 'All roles')}</option>
            {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r, lang)}</option>)}
          </select>
          <select className="input md:w-44" value={kycFilter} onChange={(e) => setKycFilter(e.target.value)} aria-label={t('التوثيق', 'KYC')}>
            <option value="">{t('كل حالات التوثيق', 'All KYC states')}</option>
            {['pending', 'approved', 'rejected', 'none'].map((k) => <option key={k} value={k}>{kycChip(k, lang).text}</option>)}
          </select>
        </div>
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
      </Card>

      {selected.size > 0 && (
        <Card className="p-3 flex flex-wrap items-center gap-2 sticky top-16 z-10">
          <span className="text-sm font-semibold text-white">{t(`تم تحديد ${selected.size}`, `${selected.size} selected`)}</span>
          <div className="flex flex-wrap gap-2 ms-auto">
            {canModerate && <Button size="sm" icon="alert" onClick={() => { setReason(''); setActionModal({ action: 'shadow_restrict' }); }}>{t('تقييد خفي', 'Shadow restrict')}</Button>}
            {canModerate && <Button size="sm" icon="ban" onClick={() => { setReason(''); setActionModal({ action: 'suspend' }); }}>{t('إيقاف', 'Suspend')}</Button>}
            {canBan && <Button size="sm" variant="danger" icon="ban" onClick={() => { setReason(''); setActionModal({ action: 'ban' }); }}>{t('حظر', 'Ban')}</Button>}
            <Button size="sm" icon="x" onClick={() => setSelected(new Set())}>{t('إلغاء التحديد', 'Clear')}</Button>
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        {loading && users.length === 0 ? (
          <div className="p-4 space-y-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : users.length === 0 ? (
          <EmptyState icon="users" title={t('لا مستخدمين', 'No users')} hint={t('جرّب تغيير البحث أو الفلاتر.', 'Try a different search or filter.')} />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th className="w-10">
                    <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label={t('تحديد الكل', 'Select all')} className="accent-brand-500 w-4 h-4" />
                  </th>
                  <th>{t('المستخدم', 'User')}</th>
                  <th>{t('الدور', 'Role')}</th>
                  <th>{t('الحالة', 'Status')}</th>
                  <th>{t('التوثيق', 'KYC')}</th>
                  <th>{t('الجلسات', 'Sessions')}</th>
                  <th>{t('المحفظة', 'Wallet')}</th>
                  <th>{t('أُنشئ', 'Joined')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const st = userStatusChip(u.status, lang);
                  const kc = kycChip(u.kycStatus, lang);
                  return (
                    <tr key={u.id} className={selected.has(u.id) ? 'bg-brand-500/[0.08]' : ''}>
                      <td>
                        <input type="checkbox" checked={selected.has(u.id)} onChange={() => toggleOne(u.id)} aria-label={u.name} className="accent-brand-500 w-4 h-4" />
                      </td>
                      <td>
                        <button type="button" onClick={() => void openDetail(u.id)} className="flex items-center gap-2.5 text-start min-w-0 tap">
                          <Avatar name={u.name} hue={u.hue} size={34} />
                          <span className="min-w-0">
                            <span className="block text-sm font-bold text-white truncate">{u.name}</span>
                            <span className="block text-xs text-slate-400 truncate" dir="ltr">{u.email}</span>
                          </span>
                        </button>
                      </td>
                      <td><span className={`chip ${roleChipClass(u.role)}`}>{roleLabel(u.role, lang)}</span></td>
                      <td>
                        <span className={`chip ${st.cls}`}>{st.text}</span>
                        {u.riskFlags.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{u.riskFlags.slice(0, 3).map((f) => <span key={f} className="chip chip-amber !text-[10px] !py-0">{f}</span>)}</div>}
                      </td>
                      <td><span className={`chip ${kc.cls}`}>{kc.text}</span></td>
                      <td className="num text-slate-300">{u.activeSessions ?? 0}</td>
                      <td className="num text-slate-200">{money(u.walletCents)}</td>
                      <td className="text-xs text-slate-400 whitespace-nowrap">{dateShort(u.createdAt, lang)}</td>
                      <td>
                        <Button size="sm" onClick={() => void openDetail(u.id)}>{t('إدارة', 'Manage')}</Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Detail drawer */}
      <Drawer
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detail ? detail.user.name : t('تفاصيل المستخدم', 'User details')}
        width="max-w-xl"
        footer={detail && detail.user.id !== me?.id ? (
          <>
            {canModerate && detail.user.status !== 'active' && (
              <Button size="sm" icon="check" loading={busy === 'react'} onClick={async () => { setBusy('react'); await runAction([detail.user.id], 'reactivate', ''); setBusy(''); }}>{t('إعادة تفعيل', 'Reactivate')}</Button>
            )}
            {canModerate && detail.user.status === 'active' && (
              <Button size="sm" icon="alert" onClick={() => { setReason(''); setActionModal({ action: 'shadow_restrict' }); }}>{t('تقييد خفي', 'Shadow restrict')}</Button>
            )}
            {canModerate && detail.user.status !== 'suspended' && detail.user.status !== 'banned' && (
              <Button size="sm" icon="ban" onClick={() => { setReason(''); setActionModal({ action: 'suspend' }); }}>{t('إيقاف', 'Suspend')}</Button>
            )}
            {canBan && detail.user.status !== 'banned' && (
              <Button size="sm" variant="danger" icon="ban" onClick={() => { setReason(''); setActionModal({ action: 'ban' }); }}>{t('حظر', 'Ban')}</Button>
            )}
          </>
        ) : undefined}
      >
        {detailLoading && <div className="space-y-3"><Skeleton className="h-16 w-full" /><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>}
        {detail && (
          <div className="space-y-5">
            <div className="flex items-center gap-3">
              <Avatar name={detail.user.name} hue={detail.user.hue} size={52} />
              <div className="min-w-0 flex-1">
                <div className="font-bold text-white truncate">{detail.user.name}</div>
                <div className="text-xs text-slate-400 truncate" dir="ltr">{detail.user.email} · @{detail.user.handle}</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <span className={`chip ${roleChipClass(detail.user.role)}`}>{roleLabel(detail.user.role, lang)}</span>
                  <span className={`chip ${userStatusChip(detail.user.status, lang).cls}`}>{userStatusChip(detail.user.status, lang).text}</span>
                  <span className={`chip ${kycChip(detail.user.kycStatus, lang).cls}`}>{kycChip(detail.user.kycStatus, lang).text}</span>
                </div>
                {detail.user.statusReason && <div className="text-xs text-amber-300 mt-1.5">{detail.user.statusReason}</div>}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3"><div className="text-[11px] text-slate-400">{t('المحفظة', 'Wallet')}</div><div className="font-extrabold text-white num">{money(detail.user.walletCents)}</div></div>
              <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3"><div className="text-[11px] text-slate-400">{t('الاشتراكات', 'Subs')}</div><div className="font-extrabold text-white num">{detail.user.subscriptions ?? 0}</div></div>
              <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3"><div className="text-[11px] text-slate-400">{t('تحويلات', 'Payouts')}</div><div className="font-extrabold text-white">{detail.user.payoutBlocked ? t('محظورة', 'Blocked') : t('سليمة', 'OK')}</div></div>
            </div>

            {has('sessions.revoke') && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-sm font-bold text-white">{t('الجلسات النشطة', 'Active sessions')}</h4>
                  <Button size="sm" icon="logout" loading={busy === 'revoke'} onClick={() => void revokeSessions(detail.user.id)}>{t('إلغاء كل الجلسات', 'Revoke all')}</Button>
                </div>
                <ul className="space-y-1.5">
                  {detail.sessions.length === 0 && <li className="text-xs text-slate-400">{t('لا جلسات', 'No sessions')}</li>}
                  {detail.sessions.map((s) => (
                    <li key={s.sid} className={`rounded-xl border p-2.5 text-xs ${s.revokedAt ? 'border-white/5 bg-white/[0.02] opacity-60' : 'border-white/8 bg-white/[0.03]'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100 truncate">{s.device}</span>
                        <span className="text-slate-400 shrink-0">{s.revokedAt ? t('ملغاة', 'Revoked') : t('نشطة', 'Active')}</span>
                      </div>
                      <div className="text-slate-400 mt-0.5" dir="ltr">{s.ip} · {timeAgo(s.lastSeenAt, lang)}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detail.kycCases.length > 0 && (
              <div>
                <h4 className="text-sm font-bold text-white mb-2">{t('طلبات التوثيق', 'KYC cases')}</h4>
                <ul className="space-y-1.5">
                  {detail.kycCases.map((k) => (
                    <li key={k.id} className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`chip ${kycChip(k.status, lang).cls}`}>{kycChip(k.status, lang).text}</span>
                        <span className="text-slate-400">{dateShort(k.submittedAt, lang)}</span>
                      </div>
                      {k.note && <div className="text-slate-400 mt-1">{k.note}</div>}
                      {k.status === 'pending' && has('kyc.review') && (
                        <div className="flex gap-2 mt-2">
                          <Button size="sm" variant="primary" loading={busy === 'kyc'} onClick={() => void decideKyc(k.id, 'approve')}>{t('قبول', 'Approve')}</Button>
                          <Button size="sm" variant="danger" loading={busy === 'kyc'} onClick={() => void decideKyc(k.id, 'reject')}>{t('رفض', 'Reject')}</Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {canModerate && (
              <div>
                <h4 className="text-sm font-bold text-white mb-2">{t('أعلام الخطر', 'Risk flags')}</h4>
                <div className="flex gap-2">
                  <input className="input" value={riskInput} onChange={(e) => setRiskInput(e.target.value)} placeholder={t('مثال: chargeback, multi-account', 'e.g. chargeback, multi-account')} aria-label={t('أعلام الخطر', 'Risk flags')} />
                  <Button size="sm" loading={busy === 'risk'} onClick={() => void saveRisk(detail.user.id)}>{t('حفظ', 'Save')}</Button>
                </div>
              </div>
            )}

            {has('users.role') && detail.user.id !== me?.id && (
              <div>
                <h4 className="text-sm font-bold text-white mb-2">{t('الدور', 'Role')}</h4>
                <div className="flex gap-2">
                  <select className="input" value={roleDraft} onChange={(e) => setRoleDraft(e.target.value)} aria-label={t('الدور', 'Role')}>
                    {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r, lang)}</option>)}
                  </select>
                  <Button size="sm" variant="gold" loading={busy === 'role'} disabled={roleDraft === detail.user.role} onClick={() => void saveRole(detail.user.id)}>{t('تغيير الدور', 'Change role')}</Button>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">{t('تغيير الدور يلغي جلسات المستخدم فوراً.', 'Changing the role revokes the user sessions at once.')}</p>
              </div>
            )}

            <div>
              <h4 className="text-sm font-bold text-white mb-2">{t('آخر المدفوعات', 'Recent payments')}</h4>
              {detail.payments.length === 0 ? (
                <div className="text-xs text-slate-400">{t('لا مدفوعات', 'No payments')}</div>
              ) : (
                <ul className="space-y-1.5">
                  {detail.payments.map((p) => (
                    <li key={p.id} className="flex items-center gap-2 rounded-xl border border-white/8 bg-white/[0.03] p-2.5 text-xs">
                      <span className="font-semibold text-white num">{money(p.amountCents)}</span>
                      <span className="text-slate-400">{p.kind} · {p.rail}</span>
                      <span className={`chip ms-auto !py-0 ${paymentStatusChip(p.status, lang).cls}`}>{paymentStatusChip(p.status, lang).text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Drawer>

      <Modal
        open={!!actionModal}
        onClose={() => setActionModal(null)}
        title={
          actionModal?.action === 'ban' ? t('حظر المستخدم', 'Ban user')
            : actionModal?.action === 'suspend' ? t('إيقاف المستخدم', 'Suspend user')
              : t('تقييد خفي', 'Shadow restrict')
        }
        footer={
          <>
            <Button onClick={() => setActionModal(null)}>{t('إلغاء', 'Cancel')}</Button>
            <Button
              variant={actionModal?.action === 'shadow_restrict' ? 'primary' : 'danger'}
              icon="ban"
              loading={busy === 'action'}
              disabled={reason.trim().length < 3}
              onClick={() => void submitAction()}
            >
              {t('تأكيد', 'Confirm')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-300 mb-3">
          {actionModal?.action === 'ban'
            ? t('سيُحظر الحساب وتُلغى جلساته فوراً. لن يستطيع تسجيل الدخول.', 'The account is banned and all sessions end at once. The user cannot sign in.')
            : actionModal?.action === 'suspend'
              ? t('سيُوقف الحساب وتُلغى جلساته فوراً حتى إعادة التفعيل.', 'The account is suspended and all sessions end at once until reactivation.')
              : t('يبقى الحساب نشطاً لكن تظهر منشوراته للآخرين فقط. مناسب للحد من السلوك المشبوه.', 'The account stays active but its posts are visible to others only. Use for suspicious behaviour.')}
        </p>
        <label className="label" htmlFor="user-action-reason">{t('السبب', 'Reason')}</label>
        <input id="user-action-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('مثال: احتيال في المدفوعات', 'e.g. Payment fraud')} />
      </Modal>
    </div>
  );
}
