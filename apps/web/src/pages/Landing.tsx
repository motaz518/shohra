import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { money } from '../lib/format';
import { usePageMeta } from '../lib/seo';
import { SUPPORT_EMAIL, SUPPORT_WHATSAPP } from '../lib/support';
import { Avatar, Icon, type IconName } from '../components/ui';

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

interface LiveRoom {
  id: string;
  creatorName: string;
  creatorHandle: string;
  creatorHue: number;
  title: string;
  status: string;
  viewers: number;
  access: string;
}

const FEATURES: Array<{ icon: IconName; ar: string; en: string; arBody: string; enBody: string }> = [
  { icon: 'heart', ar: 'اشتراكات شهرية مباشرة', en: 'Monthly subscriptions', arBody: 'اشترك في مبدعك المفضل وافتح كل محتواه الحصري فوراً.', enBody: 'Subscribe to your favourite creator and unlock all exclusive content instantly.' },
  { icon: 'lock', ar: 'محتوى مشفّر بعلامة مائية', en: 'Encrypted, watermarked media', arBody: 'روابط موقّعة قصيرة العمر وعلامة مائية لكل مشاهدة تحمي حقوق المبدعين.', enBody: 'Short-lived signed URLs and a per-view watermark protect creators’ rights.' },
  { icon: 'live', ar: 'بث مباشر بجودة عالية', en: 'High-quality live streaming', arBody: 'غرف بث مع دردشة مباشرة ووضع بطيء وقطع تلقائي عند المخالفات.', enBody: 'Live rooms with chat, slow mode and automatic cut on policy violations.' },
  { icon: 'card', ar: 'مدفوعات متعددة', en: 'Multiple payment rails', arBody: 'بطاقات، محفظة داخلية، وعملات رقمية مثل BTC وETH وUSDT.', enBody: 'Cards, an in-app wallet and crypto such as BTC, ETH and USDT.' },
  { icon: 'shield', ar: 'حماية ورقابة', en: 'Protection and moderation', arBody: 'توثيق هوية المبدعين، مراجعة المحتوى، وإلغاء الجلسات المشبوهة.', enBody: 'Creator identity checks, content review and revocation of suspicious sessions.' },
  { icon: 'message', ar: 'دعم سريع', en: 'Fast support', arBody: 'فريق دعم عبر البريد وواتساب، وتذاكر متابعة لكل طلب.', enBody: 'Support by email and WhatsApp, with a tracked ticket for every request.' },
];

const STEPS: Array<{ n: string; ar: string; en: string; arBody: string; enBody: string }> = [
  { n: '1', ar: 'أنشئ حسابك', en: 'Create your account', arBody: 'سجّل كمشترك أو كمبدع في أقل من دقيقة.', enBody: 'Sign up as a subscriber or a creator in under a minute.' },
  { n: '2', ar: 'اختر مبدعيك', en: 'Follow your creators', arBody: 'اشترك شهرياً أو اشترِ محتوى منفرداً بما يناسبك.', enBody: 'Subscribe monthly or buy single items that you like.' },
  { n: '3', ar: 'شاهد واستمتع', en: 'Watch and enjoy', arBody: 'شاهد على الجوال أو الجهاز اللوحي أو الحاسوب، وثبّت التطبيق.', enBody: 'Watch on phone, tablet or desktop, and install the app.' },
];

export function Landing() {
  const { t, lang } = useI18n();
  const { user } = useAuth();
  const [creators, setCreators] = useState<Creator[]>([]);
  const [rooms, setRooms] = useState<LiveRoom[]>([]);

  usePageMeta(
    t(
      'شهرة | منصة اشتراكات وبث مباشر لصنّاع المحتوى',
      'Shohra | Subscriptions and live streaming for creators',
    ),
    t(
      'شهرة منصة عربية تتيح للمشتركين دعم صنّاع المحتوى المفضلين عبر اشتراكات شهرية ومحتوى حصري وبث مباشر، مع حماية كاملة للمحتوى ودفع آمن.',
      'Shohra is an Arabic platform where fans support creators with monthly subscriptions, exclusive content and live streams, with strong content protection and secure payments.',
    ),
    '/',
  );

  useEffect(() => {
    let alive = true;
    void Promise.all([
      api<{ creators: Creator[] }>('/api/creators').catch(() => ({ creators: [] })),
      api<{ rooms: LiveRoom[] }>('/api/live').catch(() => ({ rooms: [] })),
    ]).then(([c, l]) => {
      if (!alive) return;
      setCreators(c.creators);
      setRooms(l.rooms);
    });
    return () => {
      alive = false;
    };
  }, []);

  const liveNow = useMemo(() => rooms.filter((r) => r.status === 'live'), [rooms]);
  const totalSubs = useMemo(() => creators.reduce((n, c) => n + c.activeSubscribers, 0), [creators]);
  const totalMedia = useMemo(() => creators.reduce((n, c) => n + c.mediaCount, 0), [creators]);
  const startLink = user ? '/app' : '/login';

  return (
    <div className="anim-in">
      {/* ---------------- Hero ---------------- */}
      <section className="relative overflow-hidden px-5 pt-12 pb-16 sm:pt-16 lg:pt-24">
        <div className="absolute -top-32 -start-24 w-[460px] h-[460px] rounded-full bg-brand-600/25 blur-[110px] pointer-events-none" />
        <div className="absolute top-20 end-0 w-[360px] h-[360px] rounded-full bg-gold-500/10 blur-[100px] pointer-events-none" />
        <div className="relative max-w-6xl mx-auto grid lg:grid-cols-[1.1fr_0.9fr] gap-10 items-center">
          <div>
            <span className="chip chip-violet mb-5">
              <Icon name="sparkles" className="w-3.5 h-3.5" />
              {t('منصة اشتراكات صنّاع المحتوى', 'The creator subscription platform')}
            </span>
            <h1 className="text-4xl sm:text-5xl xl:text-6xl font-extrabold leading-[1.15] tracking-tight text-white">
              {t('شهرتك تبدأ', 'Your fame starts')} <span className="gradient-text">{t('من هنا', 'right here')}</span>
            </h1>
            <p className="mt-5 text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
              {t(
                'ادعم مبدعيك المفضلين باشتراك شهري، استمتع بمحتوى حصري مشفّر وبث مباشر، وأدر أعمالك من لوحة تحكم قوية في الوقت الحقيقي.',
                'Support your favourite creators with a monthly subscription, enjoy encrypted exclusive content and live streams, and run your business from a powerful real-time dashboard.',
              )}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link to={startLink} className="btn btn-primary btn-lg tap">
                <Icon name="sparkles" className="w-4 h-4" />
                {t('ابدأ الآن مجاناً', 'Start free')}
              </Link>
              <Link to="/support" className="btn btn-ghost btn-lg tap">
                <Icon name="message" className="w-4 h-4" />
                {t('مركز الدعم', 'Support center')}
              </Link>
            </div>
            <dl className="mt-9 grid grid-cols-3 gap-3 max-w-lg">
              {[
                { v: creators.length || '—', ar: 'مبدع', en: 'creators' },
                { v: totalSubs || '—', ar: 'مشترك نشط', en: 'active subs' },
                { v: totalMedia || '—', ar: 'محتوى منشور', en: 'published items' },
              ].map((s) => (
                <div key={s.en} className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5">
                  <dt className="text-[11px] text-slate-400">{lang === 'ar' ? s.ar : s.en}</dt>
                  <dd className="text-xl font-extrabold text-white num">{s.v}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="relative">
            <div className="card p-5 space-y-4" aria-hidden="true">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white">{t('مباشر الآن', 'Live now')}</span>
                <span className="chip chip-rose !py-1"><span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" /> LIVE</span>
              </div>
              <div className="aspect-video rounded-2xl relative overflow-hidden" style={{ background: 'linear-gradient(135deg, hsl(270 70% 30%), hsl(320 60% 25%))' }}>
                <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at 30% 30%, rgba(255,255,255,0.22), transparent 55%)' }} />
                <span className="absolute bottom-3 start-3 chip !bg-black/50 text-white border-white/15 text-[11px]">{t('غرفة بث مباشر', 'Live room')}</span>
                <span className="absolute bottom-3 end-3 text-[11px] font-semibold text-white/90 bg-black/50 rounded-md px-1.5 py-0.5">
                  {t('علامة مائية لكل مشاهدة', 'Per-view watermark')}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { icon: 'lock', ar: 'محتوى مشفّر', en: 'Encrypted media' },
                  { icon: 'shield', ar: 'دفع آمن', en: 'Secure payments' },
                ].map((f) => (
                  <div key={f.icon} className="rounded-xl bg-white/[0.04] border border-white/10 p-3 flex items-center gap-2">
                    <Icon name={f.icon} className="w-4 h-4 text-brand-300" />
                    <span className="text-xs font-semibold text-slate-200">{lang === 'ar' ? f.ar : f.en}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ---------------- Live now ---------------- */}
      {liveNow.length > 0 && (
        <section className="px-5 py-8">
          <div className="max-w-6xl mx-auto">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-xl sm:text-2xl font-extrabold text-white">{t('يبثّون الآن', 'Streaming now')}</h2>
              <Link to={startLink} className="btn btn-ghost btn-sm tap">{t('شاهد على المنصة', 'Watch on Shohra')} <Icon name="arrow" className="w-4 h-4" /></Link>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {liveNow.map((r) => (
                <div key={r.id} className="card p-4 flex items-center gap-3">
                  <Avatar name={r.creatorName} hue={r.creatorHue} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-white truncate">{r.title}</div>
                    <div className="text-xs text-slate-400 truncate">@{r.creatorHandle}</div>
                  </div>
                  <span className="chip chip-rose !py-1 !text-[11px]"><span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />{r.viewers}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ---------------- Features ---------------- */}
      <section className="px-5 py-12">
        <div className="max-w-6xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-8">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white">{t('كل ما يحتاجه المبدع والمشترك', 'Everything creators and fans need')}</h2>
            <p className="mt-2 text-slate-400">{t('تجربة واحدة متكاملة على الجوال والجهاز اللوحي والحاسوب.', 'One complete experience on phone, tablet and desktop.')}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <article key={f.icon} className="card card-hover p-5">
                <span className="w-10 h-10 rounded-xl bg-brand-500/15 border border-brand-500/25 grid place-items-center text-brand-300 mb-3">
                  <Icon name={f.icon} className="w-5 h-5" />
                </span>
                <h3 className="font-bold text-white">{lang === 'ar' ? f.ar : f.en}</h3>
                <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">{lang === 'ar' ? f.arBody : f.enBody}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Creators ---------------- */}
      {creators.length > 0 && (
        <section id="creators" className="px-5 py-12">
          <div className="max-w-6xl mx-auto">
            <div className="flex items-end justify-between gap-3 mb-5">
              <div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-white">{t('مبدعون على شهرة', 'Creators on Shohra')}</h2>
                <p className="mt-1 text-slate-400 text-sm">{t('تعرف على صنّاع المحتوى واختر من تدعمه.', 'Meet the creators and pick who you support.')}</p>
              </div>
              <Link to={startLink} className="btn btn-ghost btn-sm tap">{t('عرض الكل', 'View all')}</Link>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {creators.slice(0, 6).map((c) => (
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
                  <Link to={user ? '/discover' : '/login'} className="btn btn-primary btn-sm tap w-full">{t('اشترك الآن', 'Subscribe')}</Link>
                </article>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ---------------- How it works ---------------- */}
      <section className="px-5 py-12">
        <div className="max-w-6xl mx-auto">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-white text-center">{t('كيف تعمل شهرة؟', 'How Shohra works')}</h2>
          <div className="grid gap-4 sm:grid-cols-3 mt-7">
            {STEPS.map((s) => (
              <div key={s.n} className="card p-5">
                <span className="w-9 h-9 rounded-full bg-gradient-to-br from-brand-500 to-brand-600 grid place-items-center text-white font-extrabold num">{s.n}</span>
                <h3 className="mt-3 font-bold text-white">{lang === 'ar' ? s.ar : s.en}</h3>
                <p className="text-sm text-slate-400 mt-1 leading-relaxed">{lang === 'ar' ? s.arBody : s.enBody}</p>
              </div>
            ))}
          </div>

          <div className="card p-6 sm:p-8 mt-8 grid md:grid-cols-[1.3fr_1fr] gap-6 items-center">
            <div>
              <span className="chip chip-gold mb-3">{t('للمبدعين', 'For creators')}</span>
              <h3 className="text-xl sm:text-2xl font-extrabold text-white">{t('حوّل جمهورك إلى دخل شهري', 'Turn your audience into monthly income')}</h3>
              <p className="mt-2 text-slate-300 leading-relaxed text-sm">
                {t(
                  'أنشئ حساب مبدع، وثّق هويتك، وارفع محتواك وابدأ البث. نحتفظ بمحتواك مشفراً، وندير الاشتراكات والمدفوعات والتحويلات البنكية من لوحة تحكم واحدة.',
                  'Open a creator account, verify your identity, upload your content and go live. We keep your media encrypted and run subscriptions, payments and payouts from one dashboard.',
                )}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Link to="/login" className="btn btn-primary btn-lg tap w-full">{t('انضم كمبدع', 'Join as a creator')}</Link>
              <Link to="/support#faq" className="btn btn-ghost tap w-full">{t('أسئلة المبدعين', 'Creator FAQ')}</Link>
            </div>
          </div>
        </div>
      </section>

      {/* ---------------- Support band ---------------- */}
      <section className="px-5 py-12">
        <div className="max-w-6xl mx-auto card p-6 sm:p-8 text-center">
          <span className="w-12 h-12 rounded-2xl bg-brand-500/15 border border-brand-500/25 grid place-items-center text-brand-300 mx-auto mb-3">
            <Icon name="message" className="w-6 h-6" />
          </span>
          <h2 className="text-2xl font-extrabold text-white">{t('نحن معك في كل خطوة', 'We are here to help')}</h2>
          <p className="mt-2 text-slate-400 max-w-lg mx-auto text-sm leading-relaxed">
            {t('مركز دعم شامل بالأسئلة الشائعة، ونموذج تواصل ينشئ تذكرة يتابعها فريقنا، وقنوات مباشرة عبر البريد وواتساب.', 'A full support center with FAQ, a contact form that opens a tracked ticket, and direct channels by email and WhatsApp.')}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Link to="/support" className="btn btn-primary tap">
              <Icon name="message" className="w-4 h-4" />
              {t('مركز الدعم', 'Support center')}
            </Link>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="btn btn-ghost tap" dir="ltr">
              <Icon name="card" className="w-4 h-4" />
              {SUPPORT_EMAIL}
            </a>
            <a href={SUPPORT_WHATSAPP} target="_blank" rel="noreferrer" className="btn btn-ghost tap">
              <Icon name="message" className="w-4 h-4" />
              WhatsApp
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
