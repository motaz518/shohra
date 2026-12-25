import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { Button, ErrorNote, Icon, SectionHeader, Skeleton, Toggle, useToast } from '../components/ui';

interface MailRoute {
  id: string;
  address: string;
  purpose: string;
  provider: string;
  enabled: boolean;
  forwardTo: string;
  updatedAt: string;
}

interface DnsRecord {
  type: string;
  host: string;
  name: string;
  value: string;
  purpose: string;
}

interface ResetLog {
  id: string;
  scope: string;
  usersAffected: number;
  mediaViewsReset: number;
  before: Record<string, number>;
  after: Record<string, number>;
  createdAt: string;
}

export function MailRoutesPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const [routes, setRoutes] = useState<MailRoute[]>([]);
  const [dns, setDns] = useState<{ domain: string; records: DnsRecord[] } | null>(null);
  const [outbox, setOutbox] = useState<Array<{ id: string; to: string; from: string; subject: string; kind: string; createdAt: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{ routes: MailRoute[]; dns: { domain: string; records: DnsRecord[] }; recentMail: typeof outbox }>('/api/admin/mail-routes');
      setRoutes(res.routes);
      setDns(res.dns);
      setOutbox(res.recentMail);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل مسارات البريد', 'Could not load mail routes'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = async (route: MailRoute, body: Partial<Pick<MailRoute, 'enabled' | 'forwardTo' | 'provider'>>) => {
    setSaving(route.id);
    try {
      const res = await api<{ route: MailRoute }>(`/api/admin/mail-routes/${route.id}`, { method: 'PATCH', body });
      setRoutes((list) => list.map((r) => (r.id === route.id ? res.route : r)));
      toast.push('ok', t('تم تحديث مسار البريد.', 'Mail route updated.'));
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('تعذّر التحديث', 'Could not update'));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-5 anim-in">
      <SectionHeader
        icon="mail"
        title={t('بريد المالك والتوجيه', 'Owner mail & routing')}
        sub={t('تحكم كامل في عناوين owner@ وbilling@ وsupport@ وsecurity@، مع قائمة تحقق SPF وDKIM وDMARC.', 'Full control over owner@, billing@, support@ and security@, with an SPF, DKIM and DMARC checklist.')}
      />
      <ErrorNote>{error}</ErrorNote>
      {loading ? <Skeleton className="h-40" /> : (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            {routes.map((r) => (
              <div key={r.id} className="card p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-white" dir="ltr">{r.address}</div>
                    <div className="text-xs text-slate-400">{t('الغرض:', 'Purpose:')} {r.purpose} · {r.provider}</div>
                  </div>
                  <Toggle checked={r.enabled} disabled={saving === r.id} onChange={(next) => void patch(r, { enabled: next })} label={`${t('تفعيل', 'Enable')} ${r.address}`} />
                </div>
                <label className="label" htmlFor={`fwd-${r.id}`}>{t('إعادة التوجيه إلى', 'Forward to')}</label>
                <div className="flex gap-2">
                  <input
                    id={`fwd-${r.id}`}
                    className="input"
                    dir="ltr"
                    defaultValue={r.forwardTo}
                    onBlur={(e) => { if (e.target.value !== r.forwardTo) void patch(r, { forwardTo: e.target.value }); }}
                  />
                </div>
              </div>
            ))}
          </div>

          {dns && (
            <div className="card p-5">
              <h3 className="font-bold text-white mb-1">{t('قائمة تحقق DNS للنطاق', 'DNS checklist for')} <span dir="ltr">{dns.domain}</span></h3>
              <p className="text-xs text-slate-400 mb-3">{t('أضف السجلات التالية في مزوّد النطاق ثم اضغط تحقق في لوحة مزوّد البريد.', 'Add these records at your domain provider, then verify in your mail provider dashboard.')}</p>
              <div className="space-y-2">
                {dns.records.map((rec) => (
                  <div key={rec.name} className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="chip chip-violet">{rec.name}</span>
                      <span className="text-xs text-slate-400" dir="ltr">{rec.type} · {rec.host}</span>
                    </div>
                    <code className="block mt-2 break-all text-xs text-gold-200 bg-black/40 rounded-lg p-2" dir="ltr">{rec.value}</code>
                    <div className="text-xs text-slate-400 mt-1">{rec.purpose}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="card p-5">
            <h3 className="font-bold text-white mb-3">{t('آخر رسائل النظام', 'Recent system mail')}</h3>
            {outbox.length === 0 ? (
              <div className="text-sm text-slate-400">{t('لا رسائل بعد.', 'No messages yet.')}</div>
            ) : (
              <div className="space-y-2">
                {outbox.map((m) => (
                  <div key={m.id} className="flex flex-wrap items-center gap-2 text-sm rounded-xl border border-white/8 bg-white/[0.02] px-3 py-2">
                    <Icon name="mail" className="w-4 h-4 text-brand-300" />
                    <span className="font-semibold text-slate-100 truncate">{m.subject}</span>
                    <span className="text-xs text-slate-400" dir="ltr">{m.from} → {m.to}</span>
                    <span className="ms-auto text-[11px] text-slate-500">{new Date(m.createdAt).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function CounterResetPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [logs, setLogs] = useState<ResetLog[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await api<{ logs: ResetLog[] }>('/api/admin/counters/reset-logs');
      setLogs(res.logs);
    } catch {
      /* the logs list is optional */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api<{ log: ResetLog }>('/api/admin/counters/reset', { method: 'POST', body: { confirm, password } });
      toast.push('ok', t('تم تصفير العدادات غير المالية.', 'Non-financial counters were reset.'));
      setLogs((l) => [res.log, ...l]);
      setConfirm('');
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('تعذّر التصفير', 'Could not reset'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5 anim-in max-w-2xl">
      <SectionHeader
        icon="refresh"
        title={t('بداية نظيفة — تصفير العدادات', 'Clean slate — counter reset')}
        sub={t('يصفر عدادات المشاهدات والسلاسل والشارات والقيم التجريبية فقط. السجلات المالية والدفاتر تبقى غير قابلة للتغيير.', 'Resets views, streaks, badges and test metrics only. Financial records and the double-entry ledger stay untouched.')}
      />
      <form onSubmit={submit} className="card p-5 space-y-4">
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-100 flex gap-2">
          <Icon name="alert" className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{t('هذا الإجراء لا يمكن التراجع عنه. أدخل العبارة وكلمة مرور المالك للتأكيد المزدوج.', 'This action cannot be undone. Enter the phrase and the owner password to double-confirm.')}</span>
        </div>
        <div>
          <label className="label" htmlFor="reset-confirm">{t('اكتب RESET-COUNTERS', 'Type RESET-COUNTERS')}</label>
          <input id="reset-confirm" className="input" dir="ltr" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="RESET-COUNTERS" autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="reset-pass">{t('كلمة مرور المالك', 'Owner password')}</label>
          <input id="reset-pass" className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </div>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" variant="danger" icon="refresh" loading={busy} disabled={confirm !== 'RESET-COUNTERS' || password.length < 4}>
          {t('تصفير العدادات', 'Reset counters')}
        </Button>
      </form>

      <div className="card p-5">
        <h3 className="font-bold text-white mb-3">{t('سجل عمليات التصفير', 'Reset log')}</h3>
        {logs.length === 0 ? (
          <div className="text-sm text-slate-400">{t('لا عمليات سابقة.', 'No resets yet.')}</div>
        ) : (
          <div className="space-y-2">
            {logs.map((l) => (
              <div key={l.id} className="rounded-xl border border-white/8 bg-white/[0.02] p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="chip chip-violet">{l.scope}</span>
                  <span className="text-slate-200">{l.usersAffected} {t('مستخدم', 'users')} · {l.mediaViewsReset.toLocaleString('en-US')} {t('مشاهدة', 'views')}</span>
                  <span className="ms-auto text-[11px] text-slate-500">{new Date(l.createdAt).toLocaleString()}</span>
                </div>
                <div className="text-xs text-slate-400 mt-1">
                  {t('قبل:', 'Before:')} {Object.entries(l.before).filter(([k]) => k !== 'mediaViews').map(([k, v]) => `${k}=${v}`).join(', ')}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
