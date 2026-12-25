import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { bytes, dateTime, money, timeAgo } from '../lib/format';
import { usePolling } from '../lib/realtime';
import { Button, Card, EmptyState, ErrorNote, Icon, SectionHeader, Skeleton, Tabs, useToast } from '../components/ui';

interface SystemHealth {
  api: { p50Ms: number; p95Ms: number; p99Ms: number; avgMs: number; requests: number; samples: number; rateLimitHits: number; uptimeSec: number };
  queue: { driver: string; status: string; depth: number; workers: number; delayed: number };
  storage: { provider: string; usedBytes: number; quotaBytes: number; cdnEgressBytes: number; assets: number };
  webhooks: { failed: number; processed: number; retries: Array<{ id: string; provider: string; eventId: string; attempt: number; status: string; at: string }>; events: WebhookEvent[] };
  ledger: { balanced: boolean; totalDebitCents: number; totalCreditCents: number };
  process: { rssMb: number; heapUsedMb: number; node: string };
  at: string;
}
interface WebhookEvent {
  provider: string;
  eventId: string;
  eventType: string;
  status: string;
  attempts: number;
  receivedAt: string;
  processedAt?: string;
  lastError?: string;
}

function fmtUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${sec % 60}s`;
}

export function AdminSystem() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [tab, setTab] = useState<'health' | 'webhooks'>('health');
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [events, setEvents] = useState<WebhookEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const [h, w] = await Promise.all([
        api<SystemHealth>('/api/admin/system'),
        api<{ events: WebhookEvent[] }>('/api/admin/webhooks'),
      ]);
      setHealth(h);
      setEvents(w.events);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل صحة النظام', 'Could not load system health'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);
  usePolling(load, 10000);

  const retry = async (ev: WebhookEvent) => {
    const key = `${ev.provider}:${ev.eventId}`;
    setBusy(key);
    try {
      await api(`/api/admin/webhooks/${encodeURIComponent(ev.provider)}/${encodeURIComponent(ev.eventId)}/retry`, { method: 'POST' });
      toast.push('ok', t('تمت إعادة معالجة الحدث', 'Event reprocessed'));
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشلت الإعادة', 'Retry failed'));
    } finally {
      setBusy('');
    }
  };

  const failed = events.filter((e) => e.status === 'failed');

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="activity"
        title={t('صحة النظام والويب هوك', 'System health & webhooks')}
        sub={t('زمن الاستجابة، قائمة الانتظار، التخزين، أحداث المعالجين والعمليات الفاشلة.', 'Latency, queue, storage, processor events and failed deliveries.')}
        actions={<Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      <Tabs
        tabs={[
          { id: 'health' as const, label: t('الصحة', 'Health'), icon: 'activity' },
          { id: 'webhooks' as const, label: t('الويب هوك', 'Webhooks'), count: failed.length, icon: 'refresh' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {loading && !health ? (
        <div className="space-y-3"><Skeleton className="h-28 w-full" /><Skeleton className="h-40 w-full" /></div>
      ) : tab === 'health' && health ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label={t('زمن الاستجابة p95', 'Latency p95')} value={`${health.api.p95Ms} ms`} sub={`p50 ${health.api.p50Ms} · p99 ${health.api.p99Ms}`} icon="activity" tone="text-brand-300" />
            <Stat label={t('الطلبات', 'Requests')} value={health.api.requests.toLocaleString('en-US')} sub={`${t('حدود المعدل', 'rate-limit hits')} ${health.api.rateLimitHits} · ${t('تشغيل', 'uptime')} ${fmtUptime(health.api.uptimeSec)}`} icon="globe" tone="text-sky-300" />
            <Stat label={t('قائمة الانتظار', 'Queue')} value={`${health.queue.depth}`} sub={`${health.queue.driver} · ${health.queue.workers} ${t('عامل', 'workers')} · ${health.queue.delayed} ${t('مؤجل', 'delayed')}`} icon="coins" tone="text-emerald-300" />
            <Stat label={t('التخزين', 'Storage')} value={bytes(health.storage.usedBytes)} sub={`${bytes(health.storage.cdnEgressBytes)} CDN · ${health.storage.assets} ${t('ملف', 'assets')}`} icon="film" tone="text-gold-400" />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h3 className="font-bold text-white mb-3">{t('التخزين السحابي', 'Object storage')}</h3>
              <div className="flex items-center justify-between text-sm mb-1"><span className="text-slate-400">{health.storage.provider}</span><span className="num text-white">{Math.round((health.storage.usedBytes / health.storage.quotaBytes) * 100)}%</span></div>
              <div className="h-2.5 rounded-full bg-white/10 overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-gold-400" style={{ width: `${Math.min(100, Math.max(2, (health.storage.usedBytes / health.storage.quotaBytes) * 100))}%` }} /></div>
              <div className="text-[11px] text-slate-500 mt-2 num">{bytes(health.storage.usedBytes)} / {bytes(health.storage.quotaBytes)}</div>
            </Card>
            <Card className="p-4">
              <h3 className="font-bold text-white mb-3">{t('الدفتر والعمليات', 'Ledger & process')}</h3>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between"><span className="text-slate-400">{t('الدفتر', 'Ledger')}</span><span className={health.ledger.balanced ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'}>{health.ledger.balanced ? t('متوازن', 'Balanced') : t('غير متوازن', 'Unbalanced')}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">{t('مدين / دائن', 'Debit / credit')}</span><span className="num text-slate-200">{money(health.ledger.totalDebitCents)} / {money(health.ledger.totalCreditCents)}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">{t('الذاكرة', 'Memory')}</span><span className="num text-slate-200">RSS {health.process.rssMb} MB · Heap {health.process.heapUsedMb} MB</span></div>
                <div className="flex justify-between"><span className="text-slate-400">{t('وقت التشغيل', 'Node')}</span><span className="num text-slate-200">{health.process.node}</span></div>
              </div>
            </Card>
          </div>

          <Card className="p-4">
            <h3 className="font-bold text-white mb-3">{t('أحدث أحداث الويب هوك', 'Latest webhook events')}</h3>
            {health.webhooks.events.length === 0 ? <EmptyState icon="refresh" title={t('لا أحداث', 'No events')} /> : (
              <ul className="space-y-2">
                {health.webhooks.events.slice(0, 8).map((ev) => (
                  <li key={`${ev.provider}:${ev.eventId}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/8 bg-white/[0.03] p-2.5 text-xs">
                    <span className="chip chip-slate">{ev.provider}</span>
                    <span className="font-mono text-slate-300">{ev.eventType}</span>
                    <span className={`chip ${ev.status === 'failed' ? 'chip-rose' : 'chip-emerald'}`}>{ev.status}</span>
                    <span className="text-slate-500 ms-auto">{timeAgo(ev.receivedAt, lang)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      ) : tab === 'webhooks' ? (
        <div className="space-y-4">
          {failed.length > 0 && <ErrorNote>{t(`${failed.length} حدث فاشل يحتاج إعادة محاولة.`, `${failed.length} failed event(s) need a retry.`)}</ErrorNote>}
          <Card className="overflow-hidden">
            {events.length === 0 ? <EmptyState icon="refresh" title={t('لا أحداث ويب هوك', 'No webhook events')} /> : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr><th>{t('المعالج', 'Provider')}</th><th>{t('الحدث', 'Event')}</th><th>{t('المعرّف', 'Event ID')}</th><th>{t('الحالة', 'Status')}</th><th>{t('المحاولات', 'Attempts')}</th><th>{t('استُلم', 'Received')}</th><th>{t('الخطأ', 'Error')}</th><th /></tr>
                  </thead>
                  <tbody>
                    {events.map((ev) => (
                      <tr key={`${ev.provider}:${ev.eventId}`}>
                        <td><span className="chip chip-slate">{ev.provider}</span></td>
                        <td className="font-mono text-xs text-slate-200">{ev.eventType}</td>
                        <td className="font-mono text-[11px] text-slate-400" dir="ltr">{ev.eventId}</td>
                        <td><span className={`chip ${ev.status === 'failed' ? 'chip-rose' : 'chip-emerald'}`}>{ev.status}</span></td>
                        <td className="num text-slate-300">{ev.attempts}</td>
                        <td className="text-xs text-slate-400 whitespace-nowrap">{dateTime(ev.receivedAt, lang)}</td>
                        <td className="text-xs text-rose-300 max-w-[200px] truncate" title={ev.lastError}>{ev.lastError ?? '—'}</td>
                        <td>
                          {ev.status === 'failed' && (
                            <Button size="sm" icon="refresh" loading={busy === `${ev.provider}:${ev.eventId}`} onClick={() => void retry(ev)}>{t('إعادة', 'Retry')}</Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Icon name="shield" className="w-3.5 h-3.5" /> {t('التوقيعات تُتحقق بـ HMAC وتُرفض الأحداث المكررة (إعادة التشغيل).', 'Signatures are HMAC-verified and duplicate events (replays) are rejected.')}</p>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ label, value, sub, icon, tone }: { label: string; value: string; sub: string; icon: string; tone: string }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-300">{label}</span>
        <Icon name={icon} className={`w-4 h-4 ${tone}`} />
      </div>
      <div className="text-2xl font-extrabold text-white num mt-1">{value}</div>
      <div className="text-[11px] text-slate-400 mt-1 truncate">{sub}</div>
    </Card>
  );
}
