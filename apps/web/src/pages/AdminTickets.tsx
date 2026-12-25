import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { dateTime, timeAgo } from '../lib/format';
import { ticketPriorityChip, ticketStatusChip, ticketTypeLabel } from '../lib/labels';
import { Button, Card, EmptyState, ErrorNote, Icon, Modal, SectionHeader, Skeleton, Tabs, useToast } from '../components/ui';

interface Ticket {
  id: string;
  type: string;
  priority: string;
  subject: string;
  body: string;
  reporter: string;
  targetType?: string;
  targetId?: string;
  status: string;
  resolution?: string;
  resolvedByName?: string | null;
  resolvedAt?: string;
  createdAt: string;
}

export function AdminTickets() {
  const { t, lang } = useI18n();
  const { has } = useAuth();
  const toast = useToast();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'open' | 'resolved' | 'dismissed' | 'all'>('open');
  const [typeFilter, setTypeFilter] = useState('');
  const [target, setTarget] = useState<Ticket | null>(null);
  const [resolution, setResolution] = useState('');
  const [outcome, setOutcome] = useState<'resolved' | 'dismissed'>('resolved');
  const [takedown, setTakedown] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api<{ tickets: Ticket[]; open: number }>('/api/admin/tickets');
      setTickets(res.tickets);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل التذاكر', 'Could not load tickets'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openResolve = (tk: Ticket) => {
    setTarget(tk);
    setResolution('');
    setOutcome('resolved');
    setTakedown(false);
  };

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await api(`/api/admin/tickets/${target.id}/resolve`, { method: 'POST', body: { resolution, status: outcome, takedownTarget: takedown } });
      toast.push('ok', takedown ? t('تم حل التذكرة وحذف المحتوى', 'Ticket resolved and media removed') : t('تم حفظ القرار', 'Decision saved'));
      setTarget(null);
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الحفظ', 'Could not save'));
    } finally {
      setBusy(false);
    }
  };

  const visible = tickets.filter((tk) => (tab === 'all' || tk.status === tab) && (!typeFilter || tk.type === typeFilter));
  const count = (s: string) => tickets.filter((tk) => tk.status === s).length;
  const canTakedown = has('media.takedown');

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="ticket"
        title={t('تذاكر الحقوق والسياسات', 'Tickets: DMCA & policy')}
        sub={t('استقبل بلاغات حقوق النشر والمخالفات وحلّها مع خيار حذف المحتوى.', 'Handle copyright and policy reports with an optional media takedown.')}
        actions={<Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="flex flex-wrap items-center gap-2">
        <Tabs
          tabs={[
            { id: 'open' as const, label: t('مفتوحة', 'Open'), count: count('open') },
            { id: 'resolved' as const, label: t('محلولة', 'Resolved'), count: count('resolved') },
            { id: 'dismissed' as const, label: t('مرفوضة', 'Dismissed'), count: count('dismissed') },
            { id: 'all' as const, label: t('الكل', 'All'), count: tickets.length },
          ]}
          value={tab}
          onChange={setTab}
        />
        <select className="input !w-auto !min-h-[38px] ms-auto text-xs" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label={t('النوع', 'Type')}>
          <option value="">{t('كل الأنواع', 'All types')}</option>
          {['dmca', 'policy', 'billing', 'security', 'support'].map((ty) => <option key={ty} value={ty}>{ticketTypeLabel(ty, lang)}</option>)}
        </select>
      </div>

      {loading && tickets.length === 0 ? (
        <div className="space-y-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>
      ) : visible.length === 0 ? (
        <Card><EmptyState icon="ticket" title={t('لا تذاكر هنا', 'No tickets here')} /></Card>
      ) : (
        <div className="space-y-3">
          {visible.map((tk) => {
            const pc = ticketPriorityChip(tk.priority, lang);
            const sc = ticketStatusChip(tk.status, lang);
            return (
              <Card key={tk.id} className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`chip ${sc.cls}`}>{sc.text}</span>
                  <span className={`chip ${pc.cls}`}>{pc.text}</span>
                  <span className="chip chip-slate">{ticketTypeLabel(tk.type, lang)}</span>
                  <span className="font-mono text-[11px] text-slate-500">{tk.id}</span>
                  <span className="text-xs text-slate-400 ms-auto whitespace-nowrap">{timeAgo(tk.createdAt, lang)} · {dateTime(tk.createdAt, lang)}</span>
                </div>
                <h3 className="font-bold text-white mt-2">{tk.subject}</h3>
                <p className="text-sm text-slate-300 mt-1 leading-relaxed">{tk.body}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 mt-2">
                  <span>{t('المُبلِّغ', 'Reporter')}: {tk.reporter}</span>
                  {tk.targetType && <span>{t('الهدف', 'Target')}: {tk.targetType} <span className="font-mono text-slate-300">{tk.targetId}</span></span>}
                </div>
                {tk.status !== 'open' && (
                  <div className="mt-3 rounded-xl border border-white/8 bg-white/[0.03] p-3 text-xs text-slate-300">
                    <span className="font-semibold text-white">{t('القرار', 'Resolution')}:</span> {tk.resolution}
                    <div className="text-slate-500 mt-1">{tk.resolvedByName ?? '—'} · {dateTime(tk.resolvedAt, lang)}</div>
                  </div>
                )}
                {tk.status === 'open' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="primary" icon="check" onClick={() => openResolve(tk)}>{t('حل التذكرة', 'Resolve')}</Button>
                    <Button size="sm" icon="x" onClick={() => { openResolve(tk); setOutcome('dismissed'); }}>{t('رفض البلاغ', 'Dismiss')}</Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={!!target}
        onClose={() => setTarget(null)}
        title={outcome === 'resolved' ? t('حل التذكرة', 'Resolve ticket') : t('رفض التذكرة', 'Dismiss ticket')}
        footer={
          <>
            <Button onClick={() => setTarget(null)}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant="primary" loading={busy} disabled={resolution.trim().length < 3} onClick={() => void submit()}>{t('حفظ', 'Save')}</Button>
          </>
        }
      >
        <div className="text-sm font-bold text-white">{target?.subject}</div>
        <div className="text-xs text-slate-400 mb-3">{target?.id}</div>
        <div className="flex gap-2 mb-3" role="group" aria-label={t('القرار', 'Outcome')}>
          <button type="button" onClick={() => setOutcome('resolved')} className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold ${outcome === 'resolved' ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100' : 'border-white/10 text-slate-300'}`}>{t('محلولة', 'Resolved')}</button>
          <button type="button" onClick={() => setOutcome('dismissed')} className={`flex-1 rounded-xl border px-3 py-2 text-sm font-semibold ${outcome === 'dismissed' ? 'border-slate-400/40 bg-white/10 text-white' : 'border-white/10 text-slate-300'}`}>{t('مرفوضة', 'Dismissed')}</button>
        </div>
        {target?.targetType === 'media' && canTakedown && outcome === 'resolved' && (
          <label className="flex items-start gap-2 rounded-xl border border-rose-400/25 bg-rose-500/10 p-3 mb-3 text-sm text-rose-100 cursor-pointer">
            <input type="checkbox" checked={takedown} onChange={(e) => setTakedown(e.target.checked)} className="mt-0.5 accent-rose-500 w-4 h-4" />
            <span>{t('حذف المحتوى المستهدف وإلغاء بصماته', 'Take down the target media and revoke its traces')} <span className="font-mono text-xs">{target.targetId}</span></span>
          </label>
        )}
        <label className="label" htmlFor="tk-resolution">{t('نص القرار', 'Resolution note')}</label>
        <textarea id="tk-resolution" className="input min-h-[96px]" value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder={t('ماذا فعلت؟', 'What did you do?')} />
        <p className="text-[11px] text-slate-500 mt-2"><Icon name="shield" className="inline w-3 h-3" /> {t('يُسجَّل القرار في سجل التدقيق.', 'The decision is written to the audit log.')}</p>
      </Modal>
    </div>
  );
}
