import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { money } from '../lib/format';
import { Avatar, Button, EmptyState, ErrorNote, Icon, Modal, SectionHeader, Spinner, Tabs, useToast } from '../components/ui';

interface Creator {
  id: string;
  name: string;
  handle: string;
  bio: string;
  hue: number;
  subPriceCents: number;
  activeSubscribers: number;
  mediaCount: number;
  isLive: boolean;
  liveRoomId?: string;
  liveViewers?: number;
}

interface MediaCard {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorHandle: string;
  creatorHue: number;
  title: string;
  description: string;
  kind: string;
  access: 'free' | 'subscribers' | 'ppv';
  priceCents: number | null;
  durationSec: number;
  hue: number;
  views: number;
  entitled: boolean;
  entitlement: string;
  requires: string | null;
}

interface LiveRoom {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorHandle: string;
  creatorHue: number;
  title: string;
  access: 'free' | 'subscribers';
  status: string;
  viewers: number;
  peakViewers: number;
}

type HubTab = 'creators' | 'public' | 'members' | 'live-public' | 'live-members' | 'wallet';

const COIN_PACKS = [
  { coins: 500, cents: 500 },
  { coins: 1200, cents: 1000 },
  { coins: 2500, cents: 2000 },
  { coins: 6500, cents: 5000 },
];

const NETWORKS = [
  { id: 'BTC', ar: 'بيتكوين (BTC)', en: 'Bitcoin (BTC)' },
  { id: 'ETH', ar: 'إيثريوم (ETH)', en: 'Ethereum (ETH)' },
  { id: 'USDT_TRC20', ar: 'USDT (TRC20)', en: 'USDT (TRC20)' },
  { id: 'USDT_POLYGON', ar: 'USDT (Polygon)', en: 'USDT (Polygon)' },
];

export function Hub() {
  const { t, lang } = useI18n();
  const { user, has } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<HubTab>('creators');
  const [creators, setCreators] = useState<Creator[]>([]);
  const [media, setMedia] = useState<MediaCard[]>([]);
  const [rooms, setRooms] = useState<LiveRoom[]>([]);
  const [balance, setBalance] = useState(user?.walletCents ?? 0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const [unlock, setUnlock] = useState<MediaCard | null>(null);
  const [subscribe, setSubscribe] = useState<Creator | null>(null);
  const [payRail, setPayRail] = useState<'wallet' | 'card'>('wallet');
  const [cryptoNetwork, setCryptoNetwork] = useState('BTC');
  const [invoice, setInvoice] = useState<{ id: string; network: string; address: string; amountCrypto: number; amountCents: number; status: string; expiresAt: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, m, l, w] = await Promise.all([
        api<{ creators: Creator[] }>('/api/creators'),
        api<{ media: MediaCard[] }>('/api/media'),
        api<{ rooms: LiveRoom[] }>('/api/live'),
        api<{ balanceCents: number }>('/api/me/wallet'),
      ]);
      setCreators(c.creators);
      setMedia(m.media);
      setRooms(l.rooms);
      setBalance(w.balanceCents);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل المركز', 'Could not load the hub'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const publicVideos = useMemo(() => media.filter((m) => m.access === 'free'), [media]);
  const memberVideos = useMemo(() => media.filter((m) => m.access !== 'free'), [media]);
  const publicLive = useMemo(() => rooms.filter((r) => r.access === 'free' && r.status === 'live'), [rooms]);
  const memberLive = useMemo(() => rooms.filter((r) => r.access !== 'free' && (r.status === 'live' || r.status === 'ended')), [rooms]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('حدث خطأ', 'Something went wrong'));
    } finally {
      setBusy(null);
    }
  };

  const topup = (cents: number, key: string) =>
    run(key, async () => {
      await api('/api/checkout/wallet/topup', { method: 'POST', body: { amountCents: cents } });
      toast.push('ok', t('تمت إضافة العملات إلى محفظتك.', 'Coins added to your wallet.'));
      await load();
    });

  const cryptoTopup = (cents: number) =>
    run('crypto', async () => {
      const res = await api<{ invoice: typeof invoice }>('/api/crypto/invoices', {
        method: 'POST',
        body: { purpose: 'wallet_topup', amountCents: cents, network: cryptoNetwork },
      });
      setInvoice(res.invoice);
    });

  const confirmUnlock = () =>
    run('unlock', async () => {
      if (!unlock) return;
      if (payRail === 'wallet') {
        await api(`/api/checkout/ppv/${unlock.id}`, { method: 'POST', body: { rail: 'wallet' } });
        toast.push('ok', t('تم فتح المحتوى بعملاتك.', 'Content unlocked with your coins.'));
      } else {
        const res = await api<{ invoice: typeof invoice }>('/api/crypto/invoices', {
          method: 'POST',
          body: { purpose: 'ppv', mediaId: unlock.id, network: cryptoNetwork },
        });
        setInvoice(res.invoice);
        return;
      }
      setUnlock(null);
      await load();
    });

  const confirmSubscribe = () =>
    run('subscribe', async () => {
      if (!subscribe) return;
      if (payRail === 'wallet') {
        await api('/api/checkout/subscription', { method: 'POST', body: { creatorId: subscribe.id, rail: 'wallet' } });
        toast.push('ok', t('تم تفعيل الاشتراك.', 'Subscription is active.'));
      } else {
        const res = await api<{ invoice: typeof invoice }>('/api/crypto/invoices', {
          method: 'POST',
          body: { purpose: 'subscription', creatorId: subscribe.id, network: cryptoNetwork },
        });
        setInvoice(res.invoice);
        return;
      }
      setSubscribe(null);
      await load();
    });

  const tabs: Array<{ id: HubTab; label: string; count?: number }> = [
    { id: 'creators', label: t('المبدعون', 'Creators'), count: creators.length },
    { id: 'public', label: t('فيديو عام', 'Public video'), count: publicVideos.length },
    { id: 'members', label: t('فيديو للمشتركين', 'Member video'), count: memberVideos.length },
    { id: 'live-public', label: t('بث عام', 'Public live'), count: publicLive.length },
    { id: 'live-members', label: t('بث للمشتركين', 'Member live'), count: memberLive.length },
    { id: 'wallet', label: t('العملات والدفع', 'Coins & pay') },
  ];

  const videoCard = (m: MediaCard) => (
    <article key={m.id} className="card card-hover overflow-hidden flex flex-col">
      <Link to={m.entitled ? `/watch/${m.id}` : '#'} onClick={(e) => { if (!m.entitled) { e.preventDefault(); setUnlock(m); } }} className="relative block aspect-video" style={{ background: `linear-gradient(135deg, hsl(${m.hue} 65% 28%), hsl(${(m.hue + 50) % 360} 55% 16%))` }} aria-label={m.title}>
        <span className="absolute inset-0 grid place-items-center text-white/85">
          <Icon name={m.entitled ? 'play' : 'lock'} className="w-9 h-9" />
        </span>
        <span className="absolute top-2 start-2 chip !py-0.5 !text-[10.5px] !bg-black/50 text-white border-white/15">
          {m.access === 'free' ? t('عام', 'Public') : m.access === 'ppv' ? t('فتح بالعملات', 'Coin unlock') : t('للمشتركين', 'Members')}
        </span>
        <span className="absolute bottom-2 end-2 text-[11px] font-semibold text-white/90 bg-black/50 rounded-md px-1.5 py-0.5 num">{Math.max(1, Math.round(m.durationSec / 60))} min</span>
      </Link>
      <div className="p-4 flex flex-col gap-2 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <Avatar name={m.creatorName} hue={m.creatorHue} size={28} />
          <span className="text-xs text-slate-400 truncate">@{m.creatorHandle}</span>
        </div>
        <h3 className="font-bold text-white leading-snug line-clamp-1">{m.title}</h3>
        <p className="text-xs text-slate-400 line-clamp-2 min-h-[2.4em]">{m.description}</p>
        <div className="mt-auto pt-2 flex items-center justify-between gap-2">
          {m.access === 'ppv' && m.priceCents ? (
            <span className="text-sm font-bold text-gold-400 num">{money(m.priceCents)}</span>
          ) : (
            <span className="text-xs text-slate-500">{m.access === 'free' ? t('مجاني', 'Free') : t('ضمن الاشتراك', 'Included')}</span>
          )}
          {m.entitled ? (
            <Link to={`/watch/${m.id}`} className="btn btn-primary btn-sm tap"><Icon name="play" className="w-3.5 h-3.5" />{t('شاهد', 'Watch')}</Link>
          ) : (
            <Button size="sm" variant="gold" icon={m.access === 'ppv' ? 'coins' : 'lock'} onClick={() => setUnlock(m)}>
              {m.access === 'ppv' ? t('افتح', 'Unlock') : t('اشترك', 'Subscribe')}
            </Button>
          )}
        </div>
      </div>
    </article>
  );

  const liveCard = (r: LiveRoom) => (
    <article key={r.id} className="card card-hover p-4 flex items-center gap-3">
      <Avatar name={r.creatorName} hue={r.creatorHue} size={44} />
      <div className="min-w-0 flex-1">
        <div className="font-bold text-white truncate">{r.title}</div>
        <div className="text-xs text-slate-400 truncate">@{r.creatorHandle} · {r.access === 'free' ? t('بث عام', 'Public live') : t('بث للمشتركين', 'Members live')}</div>
      </div>
      {r.status === 'live' ? (
        <span className="chip chip-rose !py-1 !text-[11px]"><span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />{r.viewers}</span>
      ) : (
        <span className="chip !py-1 !text-[11px]">{t('انتهى', 'Ended')}</span>
      )}
      <Link to={`/live/${r.id}`} className="btn btn-primary btn-sm tap">{t('ادخل', 'Join')}</Link>
    </article>
  );

  return (
    <div className="anim-in space-y-5">
      <SectionHeader
        icon="live"
        title={t('المركز', 'Hub')}
        sub={t('اكتشف المبدعين، شاهد الفيديو العام أو محتوى المشتركين، وادخل غرف البث المباشر.', 'Discover creators, watch public or member video, and join live rooms.')}
        actions={
          <>
            <span className="chip chip-gold"><Icon name="coins" className="w-3.5 h-3.5" /><span className="num">{balance.toLocaleString('en-US')}</span> {t('عملة', 'coins')}</span>
            <button type="button" onClick={() => void load()} className="icon-btn" aria-label={t('تحديث', 'Refresh')}><Icon name="refresh" className="w-4 h-4" /></button>
          </>
        }
      />

      {user && user.emailVerified === false && (
        <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100 flex flex-wrap items-center gap-2 justify-between">
          <span>{t('أكد بريدك الإلكتروني لتتمكن من الشراء والاشتراك.', 'Verify your email to buy coins or subscribe.')}</span>
          <Link to="/login?verify=1" className="btn btn-ghost btn-sm">{t('تأكيد البريد', 'Verify email')}</Link>
        </div>
      )}

      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <ErrorNote>{error}</ErrorNote>

      {loading ? (
        <div className="grid place-items-center py-16"><Spinner className="w-8 h-8" /></div>
      ) : (
        <>
          {tab === 'creators' && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {creators.length === 0 && <EmptyState icon="users" title={t('لا مبدعين بعد', 'No creators yet')} />}
              {creators.map((c) => (
                <article key={c.id} className="card card-hover p-5 flex flex-col gap-3">
                  <div className="flex items-center gap-3">
                    <Avatar name={c.name} hue={c.hue} size={48} />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-white truncate">{c.name}</div>
                      <div className="text-xs text-slate-400 truncate">@{c.handle}</div>
                    </div>
                    {c.isLive && <span className="chip chip-rose !py-1 !text-[11px]"><span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />{t('مباشر', 'LIVE')}</span>}
                  </div>
                  <p className="text-sm text-slate-400 leading-relaxed line-clamp-2 min-h-[2.4em]">{c.bio || t('مبدع على شهرة', 'Creator on Shohra')}</p>
                  <div className="flex items-center justify-between gap-2 mt-auto">
                    <span className="text-xs text-slate-400">{c.activeSubscribers} {t('مشترك', 'subs')} · {c.mediaCount} {t('محتوى', 'media')}</span>
                    <span className="text-sm font-bold text-gold-400 num">{money(c.subPriceCents)}/{t('شهر', 'mo')}</span>
                  </div>
                  <Button variant="primary" size="sm" className="w-full" icon="heart" onClick={() => { setPayRail('wallet'); setSubscribe(c); }}>
                    {t('اشترك الآن', 'Subscribe')}
                  </Button>
                </article>
              ))}
            </div>
          )}

          {tab === 'public' && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {publicVideos.length === 0 && <EmptyState icon="film" title={t('لا فيديو عام بعد', 'No public video yet')} />}
              {publicVideos.map(videoCard)}
            </div>
          )}

          {tab === 'members' && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {memberVideos.length === 0 && <EmptyState icon="lock" title={t('لا محتوى للمشتركين بعد', 'No member content yet')} />}
              {memberVideos.map(videoCard)}
            </div>
          )}

          {tab === 'live-public' && (
            <div className="grid gap-3 lg:grid-cols-2">
              {publicLive.length === 0 && <EmptyState icon="live" title={t('لا بث عام مباشر الآن', 'No public live now')} hint={t('افتح تبويب بث المشتركين لمشاهدة الغرف المخصصة.', 'Open the member live tab to see subscriber rooms.')} />}
              {publicLive.map(liveCard)}
            </div>
          )}

          {tab === 'live-members' && (
            <div className="grid gap-3 lg:grid-cols-2">
              {memberLive.length === 0 && <EmptyState icon="tv" title={t('لا غرف بث للمشتركين', 'No member live rooms')} />}
              {memberLive.map(liveCard)}
            </div>
          )}

          {tab === 'wallet' && (
            <div className="space-y-4">
              <div className="card p-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-400">{t('رصيد العملات', 'Coin balance')}</div>
                  <div className="text-3xl font-extrabold text-gold-300 num">{balance.toLocaleString('en-US')}</div>
                  <div className="text-xs text-slate-500 mt-1">{t('100 عملة = 1 دولار. استخدمها لفتح المحتوى والاشتراك.', '100 coins = $1. Use them to unlock content and subscribe.')}</div>
                </div>
                <Icon name="coins" className="w-10 h-10 text-gold-400/70" />
              </div>

              <div className="card p-5">
                <h3 className="font-bold text-white mb-3">{t('حزم العملات — دفع بالبطاقة (Visa / Mastercard)', 'Coin packs — card payment (Visa / Mastercard)')}</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {COIN_PACKS.map((p) => (
                    <button key={p.coins} type="button" disabled={busy !== null} onClick={() => void topup(p.cents, `pack-${p.coins}`)} className="card card-hover p-4 text-center disabled:opacity-60">
                      <div className="text-2xl font-extrabold text-gold-300 num">{p.coins.toLocaleString('en-US')}</div>
                      <div className="text-xs text-slate-400 mb-2">{t('عملة', 'coins')}</div>
                      <div className="btn btn-primary btn-sm w-full">{busy === `pack-${p.coins}` ? <Spinner className="w-4 h-4" /> : money(p.cents)}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="card p-5 space-y-3">
                <h3 className="font-bold text-white">{t('شراء العملات بالبيتكوين أو العملات الرقمية', 'Buy coins with Bitcoin or crypto')}</h3>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="label">{t('الشبكة', 'Network')}</label>
                    <select className="input" value={cryptoNetwork} onChange={(e) => setCryptoNetwork(e.target.value)}>
                      {NETWORKS.map((n) => <option key={n.id} value={n.id}>{lang === 'ar' ? n.ar : n.en}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">{t('الحزمة', 'Pack')}</label>
                    <select className="input" defaultValue={1000} id="crypto-pack">
                      {COIN_PACKS.map((p) => <option key={p.coins} value={p.cents}>{p.coins} {t('عملة', 'coins')} — {money(p.cents)}</option>)}
                    </select>
                  </div>
                </div>
                <Button
                  variant="gold"
                  icon="coins"
                  loading={busy === 'crypto'}
                  onClick={() => {
                    const el = document.getElementById('crypto-pack') as HTMLSelectElement | null;
                    void cryptoTopup(Number(el?.value ?? 1000));
                  }}
                >
                  {t('إنشاء فاتورة دفع', 'Create payment invoice')}
                </Button>
                {invoice && (
                  <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 space-y-1.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{t('فاتورة', 'Invoice')} <span dir="ltr">{invoice.id}</span></span>
                      <span className="chip chip-violet">{invoice.status}</span>
                    </div>
                    <div className="text-slate-300">{t('أرسل', 'Send')} <b className="num" dir="ltr">{invoice.amountCrypto} {invoice.network}</b> ({money(invoice.amountCents)})</div>
                    <div className="text-slate-300">{t('إلى العنوان', 'to address')}</div>
                    <code className="block break-all rounded-lg bg-black/40 p-2 text-xs text-gold-200" dir="ltr">{invoice.address}</code>
                    <div className="text-xs text-slate-500">{t('تُضاف العملات بعد تأكيدات الشبكة المطلوبة. تنتهي الفاتورة تلقائياً عند انتهاء وقتها.', 'Coins are added after the required network confirmations. The invoice expires automatically.')}</div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Unlock / subscribe drawer-style modal */}
      <Modal
        open={!!unlock || !!subscribe}
        onClose={() => { setUnlock(null); setSubscribe(null); }}
        title={unlock ? t('فتح المحتوى', 'Unlock content') : t('الاشتراك في المبدع', 'Subscribe to creator')}
        footer={
          <>
            <Button onClick={() => { setUnlock(null); setSubscribe(null); }}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant="primary" loading={busy === 'unlock' || busy === 'subscribe'} icon={payRail === 'wallet' ? 'coins' : 'card'} onClick={() => void (unlock ? confirmUnlock() : confirmSubscribe())}>
              {payRail === 'wallet' ? t('دفع من المحفظة', 'Pay from wallet') : t('إنشاء فاتورة عملات رقمية', 'Create crypto invoice')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {unlock && (
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
              <div className="font-bold text-white">{unlock.title}</div>
              <div className="text-xs text-slate-400">@{unlock.creatorHandle}</div>
              {unlock.priceCents && <div className="text-sm font-bold text-gold-400 mt-1 num">{money(unlock.priceCents)} · {unlock.priceCents} {t('عملة', 'coins')}</div>}
            </div>
          )}
          {subscribe && (
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 flex items-center gap-3">
              <Avatar name={subscribe.name} hue={subscribe.hue} size={40} />
              <div>
                <div className="font-bold text-white">{subscribe.name}</div>
                <div className="text-xs text-slate-400 num">{money(subscribe.subPriceCents)}/{t('شهر', 'mo')}</div>
              </div>
            </div>
          )}
          <div>
            <span className="label">{t('طريقة الدفع', 'Payment method')}</span>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setPayRail('wallet')} className={`h-11 rounded-xl border text-sm font-bold ${payRail === 'wallet' ? 'border-gold-400/60 bg-gold-500/15 text-white' : 'border-white/10 bg-white/[0.03] text-slate-300'}`}>
                {t('محفظة العملات', 'Coin wallet')}
              </button>
              <button type="button" onClick={() => setPayRail('card')} className={`h-11 rounded-xl border text-sm font-bold ${payRail === 'card' ? 'border-brand-400/60 bg-brand-500/20 text-white' : 'border-white/10 bg-white/[0.03] text-slate-300'}`}>
                {t('عملات رقمية (BTC)', 'Crypto (BTC)')}
              </button>
            </div>
            {payRail === 'wallet' && <p className="text-xs text-slate-400 mt-2">{t('رصيدك:', 'Your balance:')} <b className="num">{balance.toLocaleString('en-US')}</b> {t('عملة', 'coins')}. {t('إن لم يكن كافياً، اعبئ المحفظة من تبويب العملات.', 'If it is not enough, top up from the Coins tab.')}</p>}
            {payRail === 'card' && (
              <div className="mt-2">
                <label className="label">{t('الشبكة', 'Network')}</label>
                <select className="input" value={cryptoNetwork} onChange={(e) => setCryptoNetwork(e.target.value)}>
                  {NETWORKS.map((n) => <option key={n.id} value={n.id}>{lang === 'ar' ? n.ar : n.en}</option>)}
                </select>
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
