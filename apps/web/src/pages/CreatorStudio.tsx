import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { dateShort, dateTime, duration, hueGradient, money, num, timeAgo } from '../lib/format';
import { accessLabel, kycChip, mediaStatusChip, payoutStatusChip } from '../lib/labels';
import { usePolling, useSse } from '../lib/realtime';
import { Avatar, Button, Card, EmptyState, ErrorNote, Icon, Modal, SectionHeader, Skeleton, Tabs, useToast, type IconName } from '../components/ui';

interface Overview {
  creatorId: string;
  mrrCents: number;
  arrCents: number;
  activeSubscribers: number;
  totalSubscribers: number;
  canceled: number;
  grossEarnings30dCents: number;
  availableBalanceCents: number;
  pendingPayoutsCents: number;
  heldPayoutsCents: number;
  paidOutCents: number;
  mediaCount: number;
  totalViews: number;
  liveRooms: number;
  liveViewers: number;
  platformBalanced: boolean;
  at: string;
}
interface MediaItem {
  id: string;
  title: string;
  description: string;
  kind: string;
  access: string;
  priceCents: number | null;
  status: string;
  durationSec: number;
  hue: number;
  views: number;
  inVault: boolean;
  moderationNote?: string | null;
  createdAt: string;
}
interface Payout {
  id: string;
  amountCents: number;
  status: string;
  holdReason?: string;
  rail: string;
  createdAt: string;
  paidAt?: string;
}
interface LiveRoomItem {
  id: string;
  createdAt?: string;
  title: string;
  access: string;
  status: string;
  viewers: number;
  peakViewers: number;
  startedAt?: string;
  killReason?: string;
  recordingMediaId?: string;
}
interface Ingest {
  whipUrl: string;
  streamKey: string;
  hlsUrl: string;
}

type Tab = 'overview' | 'media' | 'live' | 'payouts';

export function CreatorStudio() {
  const { t, lang } = useI18n();
  const { user, token, has } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [rooms, setRooms] = useState<LiveRoomItem[]>([]);
  const [payoutBlocked, setPayoutBlocked] = useState(false);
  const [kycStatus, setKycStatus] = useState('none');
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Upload form
  const [uploadOpen, setUploadOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [access, setAccess] = useState('subscribers');
  const [kind, setKind] = useState('video');
  const [durationSec, setDurationSec] = useState('480');
  const [price, setPrice] = useState('4.99');
  const [uploadBusy, setUploadBusy] = useState(false);

  // Live form
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveTitle, setLiveTitle] = useState('');
  const [liveAccess, setLiveAccess] = useState('subscribers');
  const [slowMode, setSlowMode] = useState('0');
  const [liveBusy, setLiveBusy] = useState(false);
  const [ingest, setIngest] = useState<{ roomTitle: string; info: Ingest } | null>(null);

  const load = useCallback(async () => {
    try {
      const [ov, md, py, lv] = await Promise.all([
        api<{ overview: Overview; payoutBlocked: boolean; kycStatus: string; flags: Record<string, boolean> }>('/api/creator/overview'),
        api<{ media: MediaItem[] }>('/api/creator/media'),
        api<{ payouts: Payout[]; blocked: boolean; kycStatus: string }>('/api/creator/payouts'),
        api<{ rooms: LiveRoomItem[]; kycStatus: string; flagEnabled: boolean }>('/api/creator/live'),
      ]);
      setOverview(ov.overview);
      setPayoutBlocked(ov.payoutBlocked);
      setKycStatus(ov.kycStatus);
      setFlags(ov.flags);
      setMedia(md.media);
      setPayouts(py.payouts);
      setRooms(lv.rooms);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل الاستوديو', 'Could not load the studio'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  useSse(token, {
    'live.start': () => void load(),
    'live.kill': () => void load(),
    'media.moderate': () => void load(),
    'payout.release': () => void load(),
    'payout.held': () => void load(),
  });
  usePolling(load, 10000);

  const submitUpload = async () => {
    setUploadBusy(true);
    try {
      await api('/api/creator/media', {
        method: 'POST',
        body: {
          title,
          description,
          access,
          kind,
          durationSec: Number(durationSec) || 480,
          ...(access === 'ppv' ? { priceCents: Math.round(Number(price) * 100) } : {}),
        },
      });
      toast.push('ok', t('تم رفع المحتوى وهو بانتظار المراجعة.', 'Upload received and queued for review.'));
      setUploadOpen(false);
      setTitle('');
      setDescription('');
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الرفع', 'Upload failed'));
    } finally {
      setUploadBusy(false);
    }
  };

  const startLive = async () => {
    setLiveBusy(true);
    try {
      const res = await api<{ room: LiveRoomItem; ingest: Ingest }>('/api/creator/live', {
        method: 'POST',
        body: { title: liveTitle, access: liveAccess, slowModeSec: Number(slowMode) || 0 },
      });
      setIngest({ roomTitle: res.room.title, info: res.ingest });
      setLiveOpen(false);
      setLiveTitle('');
      toast.push('ok', t('البث المباشر بدأ الآن!', 'You are live now!'));
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل بدء البث', 'Could not start the stream'));
    } finally {
      setLiveBusy(false);
    }
  };

  const rotateIngest = async (room: LiveRoomItem) => {
    try {
      const res = await api<Ingest>(`/api/creator/live/${room.id}/ingest`, { method: 'POST' });
      setIngest({ roomTitle: room.title, info: res });
      toast.push('info', t('تم تدوير مفتاح البث. استخدم القيم الجديدة.', 'Stream key rotated. Use the new values.'));
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل تدوير المفتاح', 'Rotation failed'));
    }
  };

  const endLive = async (room: LiveRoomItem) => {
    try {
      await api(`/api/creator/live/${room.id}/end`, { method: 'POST' });
      toast.push('ok', t('انتهى البث وحُفظ التسجيل.', 'Stream ended and the recording was saved.'));
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل إنهاء البث', 'Could not end the stream'));
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.push('ok', t('تم النسخ', 'Copied'));
    } catch {
      toast.push('err', t('تعذّر النسخ', 'Copy failed'));
    }
  };

  const liveEnabled = flags.live_streaming !== false;
  const ppvEnabled = flags.ppv_unlocks !== false;
  const kyc = kycChip(kycStatus, lang);
  const activeLive = rooms.filter((r) => r.status === 'live');

  const cards: Array<{ label: string; value: string; sub: string; icon: IconName; tone: string }> = overview ? [
    { label: t('الإيراد الشهري المتكرر', 'MRR'), value: money(overview.mrrCents), sub: `${overview.activeSubscribers} ${t('مشترك نشط', 'active subs')}`, icon: 'coins', tone: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/25' },
    { label: t('أرباح 30 يوماً', 'Earnings 30d'), value: money(overview.grossEarnings30dCents), sub: `${t('إجمالي المبيعات', 'gross sales')}`, icon: 'banknote', tone: 'text-brand-300 bg-brand-500/15 border-brand-400/25' },
    { label: t('الرصيد المتاح', 'Available balance'), value: money(overview.availableBalanceCents), sub: `${t('معلّق', 'Pending')} ${money(overview.pendingPayoutsCents)}${overview.heldPayoutsCents > 0 ? ` · ${t('موقوف', 'Held')} ${money(overview.heldPayoutsCents)}` : ''}`, icon: 'wallet', tone: 'text-gold-400 bg-gold-500/15 border-gold-400/25' },
    { label: t('مشاهدات المحتوى', 'Total views'), value: num(overview.totalViews, lang), sub: `${overview.mediaCount} ${t('محتوى', 'media')} · ${overview.canceled} ${t('إلغاء', 'canceled')}`, icon: 'eye', tone: 'text-sky-300 bg-sky-500/15 border-sky-400/25' },
  ] : [];

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="film"
        title={t(`استوديو ${user?.name?.split(' ')[0] ?? ''}`, `${user?.name?.split(' ')[0] ?? ''}'s studio`)}
        sub={t('أدر محتواك، بثك المباشر وأرباحك.', 'Manage your content, live streams and earnings.')}
        actions={
          <>
            <span className={`chip ${kyc.cls}`}>{t('التوثيق', 'KYC')}: {kyc.text}</span>
            <Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>
          </>
        }
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      {payoutBlocked && <ErrorNote>{t('تحويلات حسابك موقوفة من الإدارة. تواصل مع الدعم.', 'An administrator has blocked payouts on your account. Contact support.')}</ErrorNote>}
      {kycStatus !== 'approved' && (
        <Card className="p-4 flex flex-wrap items-center gap-3 border-amber-400/25">
          <Icon name="alert" className="w-5 h-5 text-amber-300 shrink-0" />
          <div className="text-sm text-amber-100 flex-1 min-w-[200px]">
            {kycStatus === 'pending'
              ? t('طلب التوثيق قيد المراجعة. يمكنك رفع المحتوى لكن البث المباشر والتحويلات تنتظر الموافقة.', 'Your KYC is under review. You can upload media, but live streaming and payouts wait for approval.')
              : kycStatus === 'rejected'
                ? t('رُفض طلب التوثيق. تواصل مع الدعم قبل المتابعة.', 'Your KYC was rejected. Contact support before you continue.')
                : t('وثّق هويتك لتفعيل البث المباشر والتحويلات.', 'Verify your identity to enable live streaming and payouts.')}
          </div>
        </Card>
      )}

      <Tabs
        tabs={[
          { id: 'overview' as Tab, label: t('نظرة عامة', 'Overview'), icon: 'dashboard' },
          { id: 'media' as Tab, label: t('محتواي', 'My media'), count: media.length, icon: 'film' },
          { id: 'live' as Tab, label: t('البث المباشر', 'Live studio'), count: activeLive.length, icon: 'tv' },
          { id: 'payouts' as Tab, label: t('التحويلات', 'Payouts'), count: payouts.length, icon: 'banknote' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {loading && !overview ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 w-full" />)}</div>
      ) : tab === 'overview' && overview ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map((c) => (
              <Card key={c.label} className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-300">{c.label}</span>
                  <span className={`w-8 h-8 rounded-lg border grid place-items-center ${c.tone}`}><Icon name={c.icon} className="w-4 h-4" /></span>
                </div>
                <div className="text-2xl font-extrabold text-white num mt-2">{c.value}</div>
                <div className="text-[11px] text-slate-400 mt-1 truncate">{c.sub}</div>
              </Card>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h3 className="font-bold text-white mb-3">{t('حالة البث الآن', 'Live status now')}</h3>
              {activeLive.length === 0 ? (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-slate-400 flex-1">{t('لا بث نشط. ابدأ بثاً ليظهر لمشتركيك فوراً.', 'No active stream. Go live to reach your subscribers at once.')}</p>
                  <Button size="sm" variant="primary" icon="live" disabled={!liveEnabled || kycStatus !== 'approved'} onClick={() => { setLiveOpen(true); setLiveTitle(''); setSlowMode('0'); }}>{t('ابدأ بثاً', 'Go live')}</Button>
                </div>
              ) : (
                <ul className="space-y-2">
                  {activeLive.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-400/25 bg-rose-500/[0.06] p-3">
                      <span className="w-2 h-2 rounded-full bg-rose-400 live-dot" />
                      <span className="font-bold text-white text-sm truncate flex-1">{r.title}</span>
                      <span className="chip chip-rose num">{r.viewers} {t('مشاهد', 'viewers')}</span>
                      <Link to={`/live/${r.id}`} className="btn btn-ghost btn-sm">{t('افتح', 'Open')}</Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card className="p-4">
              <h3 className="font-bold text-white mb-3">{t('آخر المحتوى', 'Recent media')}</h3>
              {media.length === 0 ? <EmptyState icon="film" title={t('لا محتوى بعد', 'No media yet')} /> : (
                <ul className="space-y-2">
                  {media.slice(0, 4).map((m) => {
                    const st = mediaStatusChip(m.status, lang);
                    return (
                      <li key={m.id} className="flex items-center gap-3 text-sm">
                        <span className="w-12 h-8 rounded-lg shrink-0" style={{ background: hueGradient(m.hue) }} />
                        <span className="truncate flex-1 text-slate-100 font-semibold">{m.title}</span>
                        <span className={`chip ${st.cls}`}>{st.text}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>
        </div>
      ) : tab === 'media' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-400">{t('كل محتوى جديد يمر بالمراجعة قبل النشر. المحتوى المدفوع يخضع لمفتاح الميزة.', 'New uploads go through review before publishing. Paid content depends on the PPV flag.')}</p>
            <Button size="sm" variant="primary" icon="upload" onClick={() => { setUploadOpen(true); setTitle(''); setDescription(''); setAccess('subscribers'); setKind('video'); setDurationSec('480'); setPrice('4.99'); }}>{t('رفع محتوى', 'Upload media')}</Button>
          </div>
          {media.length === 0 ? (
            <Card><EmptyState icon="film" title={t('ارفع أول فيديو لك', 'Upload your first video')} hint={t('سيظهر للمشتركين بعد موافقة المراجعة.', 'It appears to subscribers after review approval.')} /></Card>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {media.map((m) => {
                const st = mediaStatusChip(m.status, lang);
                return (
                  <Card key={m.id} className="overflow-hidden flex flex-col">
                    <div className="relative aspect-video" style={{ background: hueGradient(m.hue) }}>
                      <span className={`chip absolute top-3 start-3 ${st.cls}`}>{st.text}</span>
                      <span className="chip absolute top-3 end-3 !bg-black/45 backdrop-blur text-white border-white/15">{accessLabel(m.access, lang)}</span>
                      <span className="absolute bottom-3 end-3 text-[11px] text-white/90 bg-black/50 rounded-md px-1.5 py-0.5 num">{duration(m.durationSec)}</span>
                    </div>
                    <div className="p-3.5 space-y-1.5">
                      <h3 className="font-bold text-white text-sm line-clamp-1">{m.title}</h3>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <span className="inline-flex items-center gap-1"><Icon name="eye" className="w-3.5 h-3.5" />{num(m.views, lang)}</span>
                        {m.access === 'ppv' && m.priceCents !== null && <span className="num font-semibold text-gold-400">{money(m.priceCents)}</span>}
                        <span>{m.inVault ? t('في الخزنة المشفّرة', 'In encrypted vault') : t('قيد المعالجة', 'Processing')}</span>
                        <span className="ms-auto">{dateShort(m.createdAt, lang)}</span>
                      </div>
                      {m.moderationNote && <div className="text-[11px] text-amber-300">{t('ملاحظة المراجعة:', 'Review note:')} {m.moderationNote}</div>}
                      {m.status === 'approved' && <Link to={`/watch/${m.id}`} className="btn btn-ghost btn-sm w-full mt-1">{t('معاينة', 'Preview')}</Link>}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : tab === 'live' ? (
        <div className="space-y-4">
          {ingest && (
            <Card className="p-4 border-brand-400/30 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-white flex items-center gap-2"><Icon name="live" className="w-4 h-4 text-rose-300" />{t('إعداد البث (WHIP)', 'Ingest settings (WHIP)')} — {ingest.roomTitle}</h3>
                <Button size="sm" icon="x" onClick={() => setIngest(null)}>{t('إخفاء', 'Hide')}</Button>
              </div>
              <p className="text-xs text-slate-400">{t('ألصق هذه القيم في برنامج البث (OBS). لا تشارك مفتاح البث مع أحد.', 'Paste these values into your streaming app (OBS). Never share your stream key.')}</p>
              {(['whipUrl', 'streamKey', 'hlsUrl'] as const).map((k) => (
                <div key={k} className="flex items-center gap-2 rounded-xl bg-black/40 border border-white/8 p-2.5">
                  <span className="text-[11px] font-bold text-slate-400 w-20 shrink-0">{k === 'whipUrl' ? 'WHIP URL' : k === 'streamKey' ? 'Stream key' : 'HLS URL'}</span>
                  <span className="font-mono text-[11.5px] text-slate-100 flex-1 break-all" dir="ltr">{ingest.info[k]}</span>
                  <button type="button" className="icon-btn !w-8 !h-8" aria-label={t('نسخ', 'Copy')} onClick={() => void copy(ingest.info[k])}><Icon name="copy" className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </Card>
          )}

          <Card className="p-4 flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[220px]">
              <h3 className="font-bold text-white">{t('ابدأ بثاً مباشراً', 'Start a live stream')}</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {!liveEnabled ? t('ميزة البث متوقفة بمفتاح الميزات.', 'Live streaming is disabled by a feature flag.')
                  : kycStatus !== 'approved' ? t('يجب قبول التوثيق أولاً.', 'KYC must be approved first.')
                    : t('سيظهر البث لمشتركيك فوراً ويمكنك مراقبة الدردشة.', 'The stream appears to your subscribers at once and you can moderate chat.')}
              </p>
            </div>
            <Button variant="primary" icon="live" disabled={!liveEnabled || kycStatus !== 'approved'} onClick={() => { setLiveOpen(true); setLiveTitle(''); setSlowMode('0'); setLiveAccess('subscribers'); }}>{t('ابدأ البث', 'Go live')}</Button>
          </Card>

          {rooms.length === 0 ? (
            <Card><EmptyState icon="tv" title={t('لا بث سابق', 'No streams yet')} /></Card>
          ) : (
            <div className="space-y-3">
              {rooms.map((r) => (
                <Card key={r.id} className="p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-bold text-white">{r.title}</h4>
                    <span className={`chip ${r.status === 'live' ? 'chip-rose' : r.status === 'killed' ? 'chip-amber' : 'chip-slate'}`}>
                      {r.status === 'live' && <span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />}
                      {r.status}
                    </span>
                    <span className="chip chip-slate">{r.access === 'free' ? t('مجاني', 'Free') : t('للمشتركين', 'Subscribers')}</span>
                    <span className="text-xs text-slate-400 ms-auto whitespace-nowrap">{dateTime(r.createdAt ?? r.startedAt, lang)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 mt-2">
                    {r.status === 'live' && <span className="num text-rose-300 font-bold">{r.viewers} {t('مشاهد الآن', 'viewers now')}</span>}
                    <span>{t('الذروة', 'Peak')} {r.peakViewers}</span>
                    {r.startedAt && <span>{t('بدأ', 'Started')} {timeAgo(r.startedAt, lang)}</span>}
                    {r.killReason && <span className="text-amber-300">{t('قُطع:', 'Cut:')} {r.killReason}</span>}
                  </div>
                  <div className="flex flex-wrap gap-2 mt-3">
                    {r.status === 'live' && (
                      <>
                        <Link to={`/live/${r.id}`} className="btn btn-ghost btn-sm">{t('غرفة البث', 'Live room')}</Link>
                        <Button size="sm" icon="copy" onClick={() => void rotateIngest(r)}>{t('تدوير المفتاح', 'Rotate key')}</Button>
                        <Button size="sm" variant="danger" icon="ban" onClick={() => void endLive(r)}>{t('إنهاء البث', 'End stream')}</Button>
                      </>
                    )}
                    {r.recordingMediaId && <Link to={`/watch/${r.recordingMediaId}`} className="btn btn-ghost btn-sm"><Icon name="play" className="w-3.5 h-3.5" />{t('التسجيل', 'Recording')}</Link>}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'payouts' ? (
        <div className="space-y-4">
          {overview && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Card className="p-4"><div className="text-xs text-slate-400">{t('متاح للسحب', 'Available')}</div><div className="text-2xl font-extrabold text-emerald-300 num mt-1">{money(overview.availableBalanceCents)}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-400">{t('قيد الانتظار', 'Pending payouts')}</div><div className="text-2xl font-extrabold text-white num mt-1">{money(overview.pendingPayoutsCents)}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-400">{t('مدفوع لك', 'Paid out')}</div><div className="text-2xl font-extrabold text-gold-400 num mt-1">{money(overview.paidOutCents)}</div></Card>
            </div>
          )}
          <Card className="p-4 text-xs text-slate-400 leading-relaxed">
            {t('تُنشئ الإدارة دفعات التحويل بعد أن يصبح التوثيق مقبولاً ولا حظر على حسابك. تظهر حالة كل طلب هنا.', 'Finance creates payout batches after KYC approval and once no block applies to your account. Each request status appears here.')}
          </Card>
          <Card className="overflow-hidden">
            {payouts.length === 0 ? <EmptyState icon="banknote" title={t('لا تحويلات بعد', 'No payouts yet')} /> : (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>{t('المعرّف', 'ID')}</th><th>{t('المبلغ', 'Amount')}</th><th>{t('الحالة', 'Status')}</th><th>{t('القناة', 'Rail')}</th><th>{t('أُنشئ', 'Created')}</th><th>{t('دُفع', 'Paid')}</th></tr></thead>
                  <tbody>
                    {payouts.map((p) => {
                      const st = payoutStatusChip(p.status, lang);
                      return (
                        <tr key={p.id}>
                          <td className="font-mono text-[11.5px] text-brand-300">{p.id}</td>
                          <td className="num font-bold text-white">{money(p.amountCents)}</td>
                          <td>
                            <span className={`chip ${st.cls}`}>{st.text}</span>
                            {p.holdReason && <div className="text-[11px] text-amber-300 mt-1">{p.holdReason}</div>}
                          </td>
                          <td className="text-xs text-slate-400">{p.rail}</td>
                          <td className="text-xs text-slate-400 whitespace-nowrap">{dateShort(p.createdAt, lang)}</td>
                          <td className="text-xs text-slate-400 whitespace-nowrap">{p.paidAt ? dateTime(p.paidAt, lang) : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* Upload modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title={t('رفع محتوى جديد', 'Upload new media')}
        size="lg"
        footer={
          <>
            <Button onClick={() => setUploadOpen(false)}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant="primary" icon="upload" loading={uploadBusy} disabled={title.trim().length < 3} onClick={() => void submitUpload()}>{t('رفع للمراجعة', 'Upload for review')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor="up-title">{t('العنوان', 'Title')}</label>
            <input id="up-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder={t('عنوان الفيديو', 'Video title')} />
          </div>
          <div>
            <label className="label" htmlFor="up-desc">{t('الوصف', 'Description')}</label>
            <textarea id="up-desc" className="input min-h-[84px]" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} placeholder={t('وصف قصير', 'Short description')} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="up-kind">{t('النوع', 'Kind')}</label>
              <select id="up-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
                {['video', 'clip', 'photo', 'live_recording'].map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="up-duration">{t('المدة بالثواني', 'Duration (seconds)')}</label>
              <input id="up-duration" className="input" inputMode="numeric" value={durationSec} onChange={(e) => setDurationSec(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="up-access">{t('نوع الوصول', 'Access')}</label>
            <select id="up-access" className="input" value={access} onChange={(e) => setAccess(e.target.value)}>
              <option value="free">{t('مجاني للجميع', 'Free for everyone')}</option>
              <option value="subscribers">{t('للمشتركين فقط', 'Subscribers only')}</option>
              <option value="ppv" disabled={!ppvEnabled}>{t('دفع لكل مشاهدة', 'Pay-per-view')}{!ppvEnabled ? ` — ${t('متوقف', 'disabled')}` : ''}</option>
            </select>
          </div>
          {access === 'ppv' && (
            <div>
              <label className="label" htmlFor="up-price">{t('السعر بالدولار', 'Price (USD)')}</label>
              <input id="up-price" className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
          )}
          <p className="text-[11px] text-slate-500">{t('يرفع الملف إلى خزنة خاصة مشفّرة. لا يظهر الرابط الخاص لأي مشاهد.', 'The file goes to a private encrypted vault. No viewer ever sees the origin URL.')}</p>
        </div>
      </Modal>

      {/* Go live modal */}
      <Modal
        open={liveOpen}
        onClose={() => setLiveOpen(false)}
        title={t('بدء بث مباشر', 'Go live')}
        footer={
          <>
            <Button onClick={() => setLiveOpen(false)}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant="primary" icon="live" loading={liveBusy} disabled={liveTitle.trim().length < 3} onClick={() => void startLive()}>{t('ابدأ الآن', 'Start now')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor="lv-title">{t('عنوان البث', 'Stream title')}</label>
            <input id="lv-title" className="input" value={liveTitle} onChange={(e) => setLiveTitle(e.target.value)} maxLength={120} placeholder={t('مثال: جلسة أسئلة وأجوبة', 'e.g. Live Q&A')} />
          </div>
          <div>
            <label className="label" htmlFor="lv-access">{t('من يمكنه المشاهدة؟', 'Who can watch?')}</label>
            <select id="lv-access" className="input" value={liveAccess} onChange={(e) => setLiveAccess(e.target.value)}>
              <option value="subscribers">{t('المشتركون فقط', 'Subscribers only')}</option>
              <option value="free">{t('مجاني للجميع', 'Free for everyone')}</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="lv-slow">{t('وضع الدردشة البطيء (ثوانٍ)', 'Chat slow mode (seconds)')}</label>
            <input id="lv-slow" className="input" inputMode="numeric" value={slowMode} onChange={(e) => setSlowMode(e.target.value)} />
            <p className="text-[11px] text-slate-500 mt-1">{t('0 يعني بدون تأخير.', '0 means no delay.')}</p>
          </div>
        </div>
      </Modal>
    </div>
  );
}
