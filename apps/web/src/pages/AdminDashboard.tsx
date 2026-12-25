import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { KpiSnapshot, TimeseriesPoint } from '@shohra/shared';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { compact, dateShort, money, num, percent, timeAgo } from '../lib/format';
import { auditLabel, liveStatusChip } from '../lib/labels';
import { usePolling, useSse } from '../lib/realtime';
import { AreaChart, MiniBars, Sparkline } from '../components/charts';
import { Avatar, Button, Card, ErrorNote, Icon, Modal, SectionHeader, Skeleton, Toggle, useToast, type IconName } from '../components/ui';

interface Overview {
  kpis: KpiSnapshot;
  timeseries: TimeseriesPoint[];
  liveRooms: Array<{ id: string; title: string; status: string; creatorId: string; creatorName: string; viewers: number; peakViewers: number; startedAt?: string; killReason?: string; slowModeSec: number }>;
  reviewQueue: number;
  failedWebhooks: number;
  flags: Array<{ key: string; enabled: boolean }>;
  recentAudit: Array<{ id: string; action: string; actorId?: string; actorRole?: string; targetType?: string; targetId?: string; at: string; after?: unknown }>;
  crypto: { pending: number; settled: number };
  payouts: { pending: number; held: number; released: number };
}

const RANGES = [7, 14, 30] as const;

export function AdminDashboard() {
  const { t, lang } = useI18n();
  const { user, token, has } = useAuth();
  const toast = useToast();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [kpis, setKpis] = useState<KpiSnapshot | null>(null);
  const [series, setSeries] = useState<TimeseriesPoint[]>([]);
  const [range, setRange] = useState<(typeof RANGES)[number]>(14);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<number>(Date.now());
  const [killTarget, setKillTarget] = useState<Overview['liveRooms'][number] | null>(null);
  const [killReason, setKillReason] = useState('');
  const [killing, setKilling] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api<Overview>('/api/admin/overview');
      setOverview(res);
      setKpis(res.kpis);
      setUpdatedAt(Date.now());
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل البيانات', 'Could not load the dashboard'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  const loadSeries = useCallback(async (days: number) => {
    try {
      const res = await api<{ series: TimeseriesPoint[] }>('/api/admin/timeseries', { query: { days } });
      setSeries(res.series);
    } catch {
      /* keep previous series */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadSeries(range);
  }, [range, loadSeries]);

  const connected = useSse(token, {
    kpi: (data) => {
      setKpis(data as KpiSnapshot);
      setUpdatedAt(Date.now());
    },
    'live.kill': () => void load(),
    'live.start': () => void load(),
    'media.upload': () => void load(),
    'flag.toggle': () => void load(),
  });

  usePolling(load, 12000, !connected || true);

  const seriesView = useMemo(
    () =>
      series.map((p) => ({
        label: dateShort(p.date, 'en'),
        value: p.grossCents / 100,
        secondary: p.netCents / 100,
      })),
    [series],
  );

  const k = kpis ?? overview?.kpis;

  const cards: Array<{ key: string; label: string; value: string; sub: string; icon: IconName; tone: string; spark?: number[]; to?: string; live?: boolean }> = k
    ? [
        {
          key: 'mrr',
          label: t('الإيراد الشهري المتكرر', 'MRR'),
          value: money(k.mrrCents),
          sub: `${t('سنوياً', 'ARR')} ${money(k.arrCents)}`,
          icon: 'coins',
          tone: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/25',
          spark: series.slice(-10).map((s) => s.grossCents),
        },
        {
          key: 'gross',
          label: t('إجمالي المبيعات (30 يوماً)', 'Gross volume (30d)'),
          value: money(k.grossVolume30dCents),
          sub: t('كل القنوات', 'All rails'),
          icon: 'banknote',
          tone: 'text-brand-300 bg-brand-500/15 border-brand-400/25',
          spark: series.slice(-10).map((s) => s.grossCents),
        },
        {
          key: 'net',
          label: t('صافي دخل المنصة (30 يوماً)', 'Net platform take (30d)'),
          value: money(k.netTake30dCents),
          sub: k.grossVolume30dCents > 0 ? `${percent(k.netTake30dCents / k.grossVolume30dCents)} ${t('من المبيعات', 'of volume')}` : '—',
          icon: 'sparkles',
          tone: 'text-gold-400 bg-gold-500/15 border-gold-400/25',
          spark: series.slice(-10).map((s) => s.netCents),
        },
        {
          key: 'subs',
          label: t('المشتركون النشطون', 'Active subscribers'),
          value: num(k.activeSubscribers, lang),
          sub: `${t('معدل التسرب', 'Churn')} ${percent(k.churnRate)}`,
          icon: 'users',
          tone: 'text-sky-300 bg-sky-500/15 border-sky-400/25',
          spark: series.slice(-10).map((s) => s.subs),
        },
        {
          key: 'live',
          label: t('مشاهدو البث الآن', 'Live viewers now'),
          value: num(k.liveViewers, lang),
          sub: `${num(k.liveRooms, lang)} ${t('غرفة مباشرة', 'live rooms')}`,
          icon: 'live',
          tone: 'text-rose-300 bg-rose-500/15 border-rose-400/25',
          live: k.liveRooms > 0,
          to: '/admin/live',
        },
        {
          key: 'webhooks',
          label: t('ويب هوك فاشلة', 'Failed webhooks'),
          value: num(k.failedWebhooks, lang),
          sub: t('تحتاج إعادة محاولة', 'Need a retry'),
          icon: 'alert',
          tone: 'text-amber-300 bg-amber-500/15 border-amber-400/25',
          to: '/admin/system',
        },
        {
          key: 'chargeback',
          label: t('نسبة النزاعات', 'Chargeback ratio'),
          value: percent(k.chargebackRatio, 2),
          sub: t('نزاعات / مبيعات', 'Disputes / sales'),
          icon: 'shield',
          tone: 'text-fuchsia-300 bg-fuchsia-500/15 border-fuchsia-400/25',
        },
        {
          key: 'queue',
          label: t('قوائم الانتظار', 'Open queues'),
          value: num(k.pendingReview + k.openTickets, lang),
          sub: `${num(k.pendingReview, lang)} ${t('مراجعة', 'review')} · ${num(k.openTickets, lang)} ${t('تذكرة', 'tickets')}`,
          icon: 'ticket',
          tone: 'text-slate-200 bg-white/10 border-white/15',
          to: '/admin/review',
        },
      ]
    : [];

  const submitKill = async () => {
    if (!killTarget) return;
    setKilling(true);
    try {
      await api(`/api/admin/live/${killTarget.id}/kill`, { method: 'POST', body: { reason: killReason } });
      toast.push('ok', t('تم قطع البث فوراً', 'Live stream cut immediately'));
      setKillTarget(null);
      setKillReason('');
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل قطع البث', 'Could not cut the stream'));
    } finally {
      setKilling(false);
    }
  };

  return (
    <div className="space-y-5 anim-in">
      <SectionHeader
        icon="dashboard"
        title={t(`مرحباً ${user?.name?.split(' ')[0] ?? ''}`, `Welcome, ${user?.name?.split(' ')[0] ?? ''}`)}
        sub={t('نظرة حيّة على الإيرادات، الاشتراكات، البث المباشر وصحة المنصة.', 'A live view of revenue, subscriptions, live streams and platform health.')}
        actions={
          <>
            <span className={`chip ${connected ? 'chip-emerald' : 'chip-slate'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-400 live-dot' : 'bg-slate-400'}`} />
              {connected ? t('بث حي', 'Live stream') : t('تحديث دوري', 'Auto refresh')}
            </span>
            <span className="hidden sm:inline text-xs text-slate-500">{t('آخر تحديث', 'Updated')} {timeAgo(new Date(updatedAt).toISOString(), lang)}</span>
            <Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>
          </>
        }
      />

      {error && <ErrorNote>{error}</ErrorNote>}

      {loading && !k ? (
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
          {Array.from({ length: 8 }).map((_, i) => (
            <Card key={i} className="p-4 space-y-3">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-8 w-32" />
              <Skeleton className="h-3 w-20" />
            </Card>
          ))}
        </div>
      ) : (
        <>
          {/* KPI cards */}
          <div className="grid gap-3 sm:gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 216px), 1fr))' }}>
            {cards.map((c) => {
              const inner = (
                <Card hover={!!c.to} className="p-4 h-full flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-slate-300 leading-tight">{c.label}</span>
                    <span className={`w-8 h-8 rounded-lg border grid place-items-center shrink-0 ${c.tone}`}>
                      <Icon name={c.icon} className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <span className="text-[26px] leading-none font-extrabold text-white num tracking-tight">{c.value}</span>
                    {c.spark && c.spark.length > 1 && <Sparkline data={c.spark} width={72} height={26} color={c.key === 'net' ? '#fbbf24' : c.key === 'mrr' ? '#34d399' : '#a78bfa'} />}
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    {c.live && <span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />}
                    <span className="truncate">{c.sub}</span>
                  </div>
                </Card>
              );
              return c.to ? (
                <Link key={c.key} to={c.to} className="block h-full tap">
                  {inner}
                </Link>
              ) : (
                <div key={c.key} className="h-full">{inner}</div>
              );
            })}
          </div>

          {/* Charts row */}
          <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
            <Card className="p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div>
                  <h3 className="font-bold text-white">{t('المبيعات وصافي الدخل', 'Volume vs net take')}</h3>
                  <p className="text-xs text-slate-400">{t('بالدولار الأمريكي حسب اليوم', 'USD per day')}</p>
                </div>
                <div className="flex gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/10" role="group" aria-label={t('الفترة', 'Range')}>
                  {RANGES.map((r) => (
                    <button key={r} onClick={() => setRange(r)} className={`px-3 h-8 rounded-lg text-xs font-bold transition ${range === r ? 'bg-brand-500 text-white' : 'text-slate-300 hover:bg-white/5'}`}>
                      {r} {t('يوم', 'd')}
                    </button>
                  ))}
                </div>
              </div>
              <AreaChart data={seriesView} height={220} format={(v) => `$${Math.round(v).toLocaleString('en-US')}`} primaryLabel={t('إجمالي المبيعات', 'Gross volume')} secondaryLabel={t('صافي الدخل', 'Net take')} />
            </Card>
            <Card className="p-4 sm:p-5 flex flex-col gap-4">
              <div>
                <h3 className="font-bold text-white">{t('مشتركون جدد يومياً', 'New subscribers per day')}</h3>
                <p className="text-xs text-slate-400">{t('آخر', 'Last')} {range} {t('يوماً', 'days')}</p>
              </div>
              <MiniBars data={series.map((s) => s.subs)} height={86} color="#f0abfc" />
              <div className="hairline" />
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3">
                  <div className="text-[11px] text-slate-400">{t('مراجعة', 'Review')}</div>
                  <div className="text-xl font-extrabold text-amber-300 num mt-1">{overview?.reviewQueue ?? 0}</div>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3">
                  <div className="text-[11px] text-slate-400">{t('عملات معلّقة', 'Crypto open')}</div>
                  <div className="text-xl font-extrabold text-sky-300 num mt-1">{overview?.crypto.pending ?? 0}</div>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3">
                  <div className="text-[11px] text-slate-400">{t('تحويلات معلّقة', 'Payouts open')}</div>
                  <div className="text-xl font-extrabold text-emerald-300 num mt-1">{(overview?.payouts.pending ?? 0) + (overview?.payouts.held ?? 0)}</div>
                </div>
              </div>
            </Card>
          </div>

          {/* Live ops + audit */}
          <div className="grid gap-4 xl:grid-cols-[1.25fr_1fr]">
            <Card className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-rose-400 live-dot" />
                  <h3 className="font-bold text-white">{t('عمليات البث المباشر', 'Live operations')}</h3>
                </div>
                <Link to="/admin/live" className="text-xs font-semibold text-brand-300 hover:text-brand-200 inline-flex items-center gap-1">
                  {t('كل الغرف', 'All rooms')} <Icon name="chevron" className="w-3.5 h-3.5 rtl:rotate-180" />
                </Link>
              </div>
              {!overview || overview.liveRooms.length === 0 ? (
                <p className="text-sm text-slate-400 py-6 text-center">{t('لا يوجد بث نشط حالياً', 'No live rooms right now')}</p>
              ) : (
                <ul className="space-y-2">
                  {overview.liveRooms.map((r) => {
                    const chip = liveStatusChip(r.status, lang);
                    return (
                      <li key={r.id} className="flex items-center gap-3 rounded-xl border border-white/8 bg-white/[0.03] p-3">
                        <Avatar name={r.creatorName} hue={270} size={36} />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-white truncate">{r.title}</div>
                          <div className="text-xs text-slate-400 truncate">
                            {r.creatorName}
                            {r.status === 'live' && <> · {num(r.viewers, lang)} {t('مشاهد', 'viewers')}</>}
                            {r.killReason && <> · {r.killReason}</>}
                          </div>
                        </div>
                        <span className={`chip ${chip.cls}`}>{chip.text}</span>
                        {r.status === 'live' && has('live.kill') && (
                          <Button size="sm" variant="danger" icon="ban" onClick={() => { setKillTarget(r); setKillReason(''); }}>
                            {t('قطع', 'Kill')}
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <Card className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="font-bold text-white">{t('آخر الإجراءات الإدارية', 'Recent admin actions')}</h3>
                <Link to="/admin/audit" className="text-xs font-semibold text-brand-300 hover:text-brand-200 inline-flex items-center gap-1">
                  {t('السجل', 'Audit log')} <Icon name="chevron" className="w-3.5 h-3.5 rtl:rotate-180" />
                </Link>
              </div>
              <ul className="space-y-2.5">
                {(overview?.recentAudit ?? []).map((a) => (
                  <li key={a.id} className="flex items-start gap-3">
                    <span className="mt-1 w-7 h-7 rounded-lg bg-brand-500/15 border border-brand-400/20 grid place-items-center text-brand-300 shrink-0">
                      <Icon name="scroll" className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-slate-100">{auditLabel(a.action, lang)}</div>
                      <div className="text-[11.5px] text-slate-400 truncate">{a.actorRole ?? 'SYSTEM'} · {a.targetType}:{a.targetId} · {timeAgo(a.at, lang)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          {/* Kill switch quick access */}
          {has('flags.manage') && overview && (
            <Card className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="font-bold text-white">{t('مفاتيح الإيقاف السريع', 'Quick kill switches')}</h3>
                <Link to="/admin/flags" className="text-xs font-semibold text-brand-300 hover:text-brand-200 inline-flex items-center gap-1">
                  {t('كل الميزات', 'All flags')} <Icon name="chevron" className="w-3.5 h-3.5 rtl:rotate-180" />
                </Link>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {overview.flags.map((f) => (
                  <QuickFlag key={f.key} flagKey={f.key} enabled={f.enabled} onDone={() => void load()} />
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      <Modal
        open={!!killTarget}
        onClose={() => setKillTarget(null)}
        title={t('قطع البث المباشر', 'Cut live stream')}
        footer={
          <>
            <Button onClick={() => setKillTarget(null)}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant="danger" icon="ban" loading={killing} disabled={killReason.trim().length < 3} onClick={() => void submitKill()}>
              {t('قطع الآن', 'Cut now')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-300 mb-3">
          {t('سيُقطع البث فوراً ويتوقف المشغلون والمشاهدون عن الوصول. اكتب سبباً للتوثيق.', 'The stream stops instantly for every viewer. Write a reason for the audit log.')}
        </p>
        <div className="text-sm font-semibold text-white mb-3">{killTarget?.title}</div>
        <label className="label" htmlFor="kill-reason">{t('السبب', 'Reason')}</label>
        <input id="kill-reason" className="input" value={killReason} onChange={(e) => setKillReason(e.target.value)} placeholder={t('مثال: مخالفة سياسة المحتوى', 'e.g. Policy violation')} />
      </Modal>
    </div>
  );
}

function QuickFlag({ flagKey, enabled, onDone }: { flagKey: string; enabled: boolean; onDone: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);
  useEffect(() => setOn(enabled), [enabled]);
  const toggle = async (next: boolean) => {
    setBusy(true);
    setOn(next);
    try {
      await api(`/api/admin/flags/${flagKey}`, { method: 'PATCH', body: { enabled: next } });
      toast.push('ok', t('تم تحديث الميزة فوراً', 'Flag updated in real time'));
      onDone();
    } catch (e) {
      setOn(!next);
      toast.push('err', e instanceof ApiError ? e.message : t('فشل التحديث', 'Update failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-3">
      <div className="min-w-0">
        <div className="text-[13px] font-bold text-white truncate">{t(quickName(flagKey).ar, quickName(flagKey).en)}</div>
        <div className={`text-[11px] font-semibold ${on ? 'text-emerald-300' : 'text-rose-300'}`}>{on ? t('مفعّل', 'Enabled') : t('متوقف', 'Disabled')}</div>
      </div>
      <Toggle checked={on} onChange={(n) => void toggle(n)} disabled={busy} label={`${flagKey}: ${on ? 'enabled' : 'disabled'}`} />
    </div>
  );
}

function quickName(key: string): { ar: string; en: string } {
  return (
    {
      card_checkout: { ar: 'الدفع بالبطاقة', en: 'Card checkout' },
      crypto_payments: { ar: 'المدفوعات الرقمية', en: 'Crypto payments' },
      ppv_unlocks: { ar: 'فتح المحتوى المدفوع', en: 'PPV unlocks' },
      creator_payouts: { ar: 'تحويلات المبدعين', en: 'Creator payouts' },
      dms: { ar: 'الرسائل المباشرة', en: 'Direct messages' },
      live_streaming: { ar: 'البث المباشر', en: 'Live streaming' },
      signups: { ar: 'التسجيل الجديد', en: 'New signups' },
    }[key] ?? { ar: key, en: key }
  );
}

export { compact };
