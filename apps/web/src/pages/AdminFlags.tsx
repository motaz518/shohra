import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { dateTime, timeAgo } from '../lib/format';
import { flagLabel } from '../lib/labels';
import { Button, Card, EmptyState, ErrorNote, Icon, Modal, SectionHeader, Skeleton, Toggle, useToast } from '../components/ui';

interface Flag {
  key: string;
  enabled: boolean;
  updatedAt: string;
  updatedBy?: string;
}
interface Override {
  id: string;
  scope: string;
  targetId: string;
  action: string;
  reason: string;
  active: boolean;
  createdAt: string;
  revokedAt?: string;
}
interface Creator {
  id: string;
  name: string;
  handle: string;
}

export function AdminFlags() {
  const { t, lang } = useI18n();
  const { has } = useAuth();
  const toast = useToast();
  const [flags, setFlags] = useState<Flag[]>([]);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [creators, setCreators] = useState<Creator[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmOff, setConfirmOff] = useState<Flag | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);

  const load = useCallback(async () => {
    try {
      const [f, c] = await Promise.all([
        api<{ flags: Flag[]; overrides: Override[] }>('/api/admin/flags'),
        api<{ creators: Creator[] }>('/api/creators'),
      ]);
      setFlags(f.flags);
      setOverrides(f.overrides.filter((o) => o.active));
      setCreators(c.creators);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل المفاتيح', 'Could not load flags'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyFlag = async (key: string, enabled: boolean) => {
    setBusy(key);
    setFlags((list) => list.map((f) => (f.key === key ? { ...f, enabled } : f)));
    try {
      await api(`/api/admin/flags/${key}`, { method: 'PATCH', body: { enabled } });
      toast.push('ok', enabled ? t('تم تفعيل الميزة', 'Feature enabled') : t('تم إيقاف الميزة (مفتاح إيقاف)', 'Feature disabled (kill switch)'));
      setConfirmOff(null);
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل التحديث', 'Update failed'));
      await load();
    } finally {
      setBusy('');
    }
  };

  const onChange = (f: Flag, next: boolean) => {
    if (!next) setConfirmOff(f);
    else void applyFlag(f.key, true);
  };

  const createOverride = async () => {
    setSavingOverride(true);
    try {
      await api('/api/admin/overrides', { method: 'POST', body: { scope: 'creator_payout', targetId, action: 'block', reason } });
      toast.push('ok', t('تم حظر تحويلات المبدع', 'Creator payouts blocked'));
      setOverrideOpen(false);
      setTargetId('');
      setReason('');
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الحظر', 'Could not block'));
    } finally {
      setSavingOverride(false);
    }
  };

  const revokeOverride = async (id: string) => {
    setBusy(id);
    try {
      await api(`/admin/overrides/${id}`.replace('/admin', '/api/admin'), { method: 'DELETE' });
      toast.push('ok', t('تم رفع حظر التحويلات', 'Payout block removed'));
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الإلغاء', 'Could not revoke'));
    } finally {
      setBusy('');
    }
  };

  const enabledCount = flags.filter((f) => f.enabled).length;

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="flag"
        title={t('مفاتيح الميزات والإيقاف', 'Feature flags & kill switches')}
        sub={t('أوقف أي ميزة فوراً لكل المستخدمين دون إعادة نشر. التغيير يُطبَّق خلال ثانية.', 'Turn any feature off for every user at once. Changes apply within a second.')}
        actions={<Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="flex flex-wrap gap-2 text-xs">
        <span className="chip chip-emerald">{t('مفعّلة', 'Enabled')}: {enabledCount}</span>
        <span className="chip chip-rose">{t('متوقفة', 'Disabled')}: {flags.length - enabledCount}</span>
      </div>

      {loading && flags.length === 0 ? (
        <div className="grid gap-3 md:grid-cols-2"><Skeleton className="h-28 w-full" /><Skeleton className="h-28 w-full" /></div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {flags.map((f) => {
            const meta = flagLabel(f.key, lang);
            return (
              <Card key={f.key} className={`p-4 flex items-start gap-3 ${!f.enabled ? 'border-rose-400/25' : ''}`}>
                <span className={`w-10 h-10 rounded-xl border grid place-items-center shrink-0 ${f.enabled ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300' : 'bg-rose-500/15 border-rose-400/25 text-rose-300'}`}>
                  <Icon name={f.enabled ? 'check' : 'ban'} className="w-5 h-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-white">{meta.name}</h3>
                    <span className={`chip ${f.enabled ? 'chip-emerald' : 'chip-rose'}`}>{f.enabled ? t('مفعّلة', 'On') : t('متوقفة', 'Off')}</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 mt-0.5">{f.key}</div>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">{meta.desc}</p>
                  <div className="text-[11px] text-slate-500 mt-2">{t('آخر تغيير', 'Last change')} {timeAgo(f.updatedAt, lang)} · {dateTime(f.updatedAt, lang)}</div>
                </div>
                <Toggle checked={f.enabled} onChange={(n) => onChange(f, n)} disabled={busy === f.key} label={`${meta.name}: ${f.enabled ? 'on' : 'off'}`} />
              </Card>
            );
          })}
        </div>
      )}

      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="font-bold text-white">{t('تجاوزات الإدارة', 'Admin overrides')}</h3>
            <p className="text-xs text-slate-400 mt-0.5">{t('حظر تحويلات مبدع محدد دون تعطيل الميزة للجميع.', 'Block a single creator from payouts without disabling the feature for everyone.')}</p>
          </div>
          {has('overrides.manage') && (
            <Button size="sm" variant="primary" icon="plus" onClick={() => { setTargetId(creators[0]?.id ?? ''); setReason(''); setOverrideOpen(true); }}>{t('حظر تحويلات مبدع', 'Block creator payouts')}</Button>
          )}
        </div>
        {overrides.length === 0 ? (
          <EmptyState icon="lock" title={t('لا تجاوزات نشطة', 'No active overrides')} hint={t('كل المبدعين يمكنهم استلام التحويلات.', 'All creators can receive payouts.')} />
        ) : (
          <ul className="space-y-2">
            {overrides.map((o) => {
              const c = creators.find((x) => x.id === o.targetId);
              return (
                <li key={o.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/8 bg-white/[0.03] p-3">
                  <span className="chip chip-rose">{t('حظر تحويلات', 'Payout block')}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-white truncate">{c?.name ?? o.targetId} <span className="text-xs font-normal text-slate-400">@{c?.handle ?? ''}</span></div>
                    <div className="text-xs text-amber-300">{o.reason}</div>
                    <div className="text-[11px] text-slate-500">{timeAgo(o.createdAt, lang)}</div>
                  </div>
                  {has('overrides.manage') && (
                    <Button size="sm" icon="x" loading={busy === o.id} onClick={() => void revokeOverride(o.id)}>{t('رفع الحظر', 'Revoke')}</Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Modal
        open={!!confirmOff}
        onClose={() => setConfirmOff(null)}
        title={t('إيقاف الميزة؟', 'Turn this feature off?')}
        footer={
          <>
            <Button onClick={() => setConfirmOff(null)}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant="danger" icon="ban" loading={busy === confirmOff?.key} onClick={() => confirmOff && void applyFlag(confirmOff.key, false)}>{t('إيقاف فوري', 'Disable now')}</Button>
          </>
        }
      >
        <p className="text-sm text-slate-300 leading-relaxed">
          {t('سيُمنع كل المستخدمين من استخدام هذه الميزة خلال ثانية. العمليات الجارية قد تفشل برسالة واضحة.', 'Every user is blocked from this feature within a second. Requests in flight may fail with a clear message.')}
        </p>
        {confirmOff && (
          <div className="mt-3 rounded-xl border border-white/8 bg-white/[0.03] p-3">
            <div className="font-bold text-white">{flagLabel(confirmOff.key, lang).name}</div>
            <div className="font-mono text-[11px] text-slate-500">{confirmOff.key}</div>
          </div>
        )}
      </Modal>

      <Modal
        open={overrideOpen}
        onClose={() => setOverrideOpen(false)}
        title={t('حظر تحويلات مبدع', 'Block creator payouts')}
        footer={
          <>
            <Button onClick={() => setOverrideOpen(false)}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant="danger" icon="lock" loading={savingOverride} disabled={!targetId || reason.trim().length < 3} onClick={() => void createOverride()}>{t('حظر', 'Block')}</Button>
          </>
        }
      >
        <label className="label" htmlFor="ov-target">{t('المبدع', 'Creator')}</label>
        <select id="ov-target" className="input mb-3" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
          {creators.map((c) => <option key={c.id} value={c.id}>{c.name} (@{c.handle})</option>)}
        </select>
        <label className="label" htmlFor="ov-reason">{t('السبب', 'Reason')}</label>
        <input id="ov-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('مثال: تحقيق في مخالفات', 'e.g. Investigation')} />
      </Modal>
    </div>
  );
}
