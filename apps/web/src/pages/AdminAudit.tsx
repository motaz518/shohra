import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { dateTime, timeAgo } from '../lib/format';
import { auditLabel } from '../lib/labels';
import { Button, Card, Drawer, EmptyState, ErrorNote, SectionHeader, Skeleton } from '../components/ui';

interface AuditEntry {
  id: string;
  actorId?: string;
  actorName?: string;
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

const ACTION_GROUPS = ['', 'auth', 'user', 'session', 'kyc', 'flag', 'override', 'media', 'live', 'ticket', 'payment', 'payout', 'export'];

export function AdminAudit() {
  const { t, lang } = useI18n();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [group, setGroup] = useState('');
  const [limit, setLimit] = useState(60);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<AuditEntry | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ entries: AuditEntry[]; total: number }>('/api/admin/audit', { query: { action: group, limit } });
      setEntries(res.entries);
      setTotal(res.total);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل سجل التدقيق', 'Could not load the audit log'));
    } finally {
      setLoading(false);
    }
  }, [group, limit, t]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="scroll"
        title={t('سجل التدقيق', 'Audit log')}
        sub={t('كل إجراء إداري يُسجَّل مع الفاعل والهدف والحالة قبل وبعد.', 'Every admin action is recorded with actor, target and before/after state.')}
        actions={<Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      <Card className="p-3 flex flex-wrap items-center gap-2">
        <select className="input !w-auto text-sm" value={group} onChange={(e) => setGroup(e.target.value)} aria-label={t('نوع الإجراء', 'Action group')}>
          {ACTION_GROUPS.map((g) => <option key={g} value={g}>{g === '' ? t('كل الإجراءات', 'All actions') : g}</option>)}
        </select>
        <span className="text-xs text-slate-400">{t('إجمالي', 'Total')}: <span className="num text-white font-bold">{total}</span></span>
      </Card>

      <Card className="overflow-hidden">
        {loading && entries.length === 0 ? (
          <div className="p-4 space-y-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : entries.length === 0 ? (
          <EmptyState icon="scroll" title={t('لا إدخالات', 'No entries')} />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th>{t('الإجراء', 'Action')}</th><th>{t('الفاعل', 'Actor')}</th><th>{t('الهدف', 'Target')}</th><th>{t('الوقت', 'Time')}</th><th>{t('IP', 'IP')}</th><th /></tr>
              </thead>
              <tbody>
                {entries.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <div className="font-semibold text-white">{auditLabel(a.action, lang)}</div>
                      <div className="font-mono text-[11px] text-slate-500">{a.action}</div>
                    </td>
                    <td>
                      <div className="text-sm text-slate-200">{a.actorName ?? a.actorId ?? 'System'}</div>
                      <div className="text-[11px] text-slate-500">{a.actorRole ?? 'SYSTEM'}</div>
                    </td>
                    <td className="text-xs text-slate-300">
                      {a.targetType ? <><span className="chip chip-slate !py-0 me-1">{a.targetType}</span><span className="font-mono">{a.targetId}</span></> : '—'}
                    </td>
                    <td className="text-xs text-slate-400 whitespace-nowrap">{timeAgo(a.at, lang)}<div className="text-slate-500">{dateTime(a.at, lang)}</div></td>
                    <td className="font-mono text-[11px] text-slate-400" dir="ltr">{a.ip ?? '—'}</td>
                    <td><Button size="sm" onClick={() => setSelected(a)}>{t('تفاصيل', 'Details')}</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {entries.length < total && (
          <div className="p-3 border-t border-white/8 text-center">
            <Button size="sm" loading={loading} onClick={() => setLimit((l) => Math.min(200, l + 60))}>{t('تحميل المزيد', 'Load more')}</Button>
          </div>
        )}
      </Card>

      <Drawer open={!!selected} onClose={() => setSelected(null)} title={selected ? auditLabel(selected.action, lang) : ''} width="max-w-lg">
        {selected && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('المعرّف', 'Entry ID')} value={selected.id} mono />
              <Field label={t('الفاعل', 'Actor')} value={`${selected.actorName ?? selected.actorId ?? 'System'} (${selected.actorRole ?? 'SYSTEM'})`} />
              <Field label={t('الهدف', 'Target')} value={selected.targetType ? `${selected.targetType}:${selected.targetId}` : '—'} mono />
              <Field label={t('الوقت', 'Time')} value={dateTime(selected.at, lang)} />
              {selected.ip && <Field label={t('IP', 'IP')} value={selected.ip} mono />}
            </div>
            {selected.userAgent && <div className="text-[11px] text-slate-500 break-all" dir="ltr">{selected.userAgent}</div>}
            <div>
              <div className="label">{t('قبل', 'Before')}</div>
              <pre className="rounded-xl bg-black/40 border border-white/8 p-3 text-[11.5px] text-slate-300 overflow-x-auto" dir="ltr">{selected.before === undefined ? '—' : JSON.stringify(selected.before, null, 2)}</pre>
            </div>
            <div>
              <div className="label">{t('بعد', 'After')}</div>
              <pre className="rounded-xl bg-black/40 border border-rose-400/10 p-3 text-[11.5px] text-slate-200 overflow-x-auto" dir="ltr">{selected.after === undefined ? '—' : JSON.stringify(selected.after, null, 2)}</pre>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-xl border border-white/8 bg-white/[0.03] p-2.5 min-w-0">
      <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-bold">{label}</div>
      <div className={`text-[12.5px] text-slate-100 break-all mt-0.5 ${mono ? 'font-mono' : ''}`} dir={mono ? 'ltr' : undefined}>{value}</div>
    </div>
  );
}
