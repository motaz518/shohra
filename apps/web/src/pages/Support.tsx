import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { usePageMeta } from '../lib/seo';
import { SUPPORT_EMAIL, SUPPORT_PHONE, SUPPORT_TELEGRAM, SUPPORT_WHATSAPP } from '../lib/support';
import { Button, ErrorNote, Icon, type IconName } from '../components/ui';

interface FaqItem {
  cat: 'subscriber' | 'creator' | 'billing' | 'security';
  q: [string, string];
  a: [string, string];
}

const FAQ: FaqItem[] = [
  {
    cat: 'subscriber',
    q: ['كيف أشترك في مبدع؟', 'How do I subscribe to a creator?'],
    a: ['سجّل الدخول، افتح صفحة الاستكشاف، ثم اضغط «اشترك» على بطاقة المبدع. يمكنك الدفع بالبطاقة أو المحفظة الداخلية أو العملات الرقمية.', 'Sign in, open Discover, then press “Subscribe” on the creator card. You can pay by card, in-app wallet or crypto.'],
  },
  {
    cat: 'subscriber',
    q: ['ما الفرق بين الاشتراك والمحتوى المدفوع (PPV)؟', 'What is the difference between a subscription and PPV?'],
    a: ['الاشتراك الشهري يفتح كل محتوى المشتركين لدى المبدع. المحتوى المدفوع (PPV) يُشترى مرة واحدة ويبقى في مكتبتك.', 'A monthly subscription unlocks all subscriber-only content from that creator. Pay-per-view is bought once and stays in your library.'],
  },
  {
    cat: 'subscriber',
    q: ['هل يمكنني المشاهدة على الجوال؟', 'Can I watch on my phone?'],
    a: ['نعم. المنصة تعمل على الجوال والجهاز اللوحي والحاسوب، ويمكنك تثبيتها كتطبيق من قائمة المتصفح («إضافة إلى الشاشة الرئيسية»).', 'Yes. Shohra works on phones, tablets and desktops, and you can install it as an app from the browser menu (“Add to Home Screen”).'],
  },
  {
    cat: 'billing',
    q: ['كيف ألغي تجديد الاشتراك؟', 'How do I cancel a subscription renewal?'],
    a: ['افتح «مكتبتي» ثم اختر الاشتراك واضغط إلغاء التجديد. يبقى المحتوى متاحاً حتى نهاية الفترة المدفوعة.', 'Open Library, pick the subscription and press cancel renewal. Content stays available until the end of the paid period.'],
  },
  {
    cat: 'billing',
    q: ['كيف أعبي محفظتي؟', 'How do I top up my wallet?'],
    a: ['من صفحة المكتبة اختر «المحفظة» ثم «تعبئة». تدعم المحفظة البطاقات والعملات الرقمية BTC وETH وUSDT.', 'From Library open Wallet and choose Top up. The wallet supports cards and the BTC, ETH and USDT networks.'],
  },
  {
    cat: 'billing',
    q: ['متى تصلني أموالي كمبدع؟', 'When do I get paid as a creator?'],
    a: ['تُجمع أرباحك في رصيدك القابل للتحويل. اطلب التحويل من استوديو المبدع، ويُراجع فريق المالية الطلب ثم يُحوّل إلى حسابك البنكي.', 'Your earnings collect in your payable balance. Request a payout from Creator Studio; the finance team reviews it and sends it to your bank account.'],
  },
  {
    cat: 'creator',
    q: ['كيف أصبح مبدعاً على شهرة؟', 'How do I become a creator on Shohra?'],
    a: ['أنشئ حساباً واختر «مبدع محتوى». أكمل توثيق الهوية (KYC) من استوديو المبدع، وبعد الموافقة ارفع محتواك وابدأ البث.', 'Create an account and pick “Creator”. Complete identity verification (KYC) in Creator Studio; after approval, upload your content and go live.'],
  },
  {
    cat: 'creator',
    q: ['كيف أحمي محتواي من التسريب؟', 'How do I protect my content from leaks?'],
    a: ['المحتوى يُخزّن مشفراً ويُعرض بروابط موقّعة قصيرة العمر مع علامة مائية تحمل هوية المشاهد. عند وجود تسريب يمكن تعطيل أثر العلامة ومراجعة البلاغ.', 'Content is stored encrypted and shown with short-lived signed links plus a watermark that carries the viewer’s identity. On a leak, the trace can be revoked and a report reviewed.'],
  },
  {
    cat: 'creator',
    q: ['كم نسبة المنصة؟', 'What is the platform fee?'],
    a: ['نسبة المنصة معلنة في استوديو المبدع ضمن تفصيل كل عملية بيع، مع رسوم معالج البطاقة. تظهر صافي أرباحك لكل عملية.', 'The platform fee is shown in Creator Studio inside each sale breakdown, along with the card processor fee. Your net earnings are shown for each sale.'],
  },
  {
    cat: 'security',
    q: ['كيف أحمي حسابي؟', 'How do I secure my account?'],
    a: ['استخدم كلمة مرور قوية وفريدة. يمكنك مراجعة الجلسات النشطة وتسجيل الخروج من كل الأجهزة عند الاشتباه.', 'Use a strong, unique password. You can review active sessions and sign out of all devices when in doubt.'],
  },
  {
    cat: 'security',
    q: ['شاهدت محتوى مخالفاً. كيف أبلّغ؟', 'I saw content that breaks the rules. How do I report it?'],
    a: ['أرسل بلاغاً من نموذج التواصل أدناه واختر موضوع «الإبلاغ عن محتوى»، مع رابط المحتوى. بلاغات الأمان العاجلة تأخذ أولوية قصوى.', 'Send a report with the form below and pick “Report content”, with the link. Urgent security reports get top priority.'],
  },
];

const TOPICS: Array<{ value: string; ar: string; en: string }> = [
  { value: 'general', ar: 'استفسار عام', en: 'General question' },
  { value: 'billing', ar: 'الدفع والاشتراكات', en: 'Billing and subscriptions' },
  { value: 'creator', ar: 'المبدعون والتحويلات', en: 'Creators and payouts' },
  { value: 'report', ar: 'الإبلاغ عن محتوى', en: 'Report content' },
  { value: 'security', ar: 'أمان أو اختراق حساب', en: 'Security or hacked account' },
];

const CHANNELS: Array<{ icon: IconName; ar: string; en: string; arBody: string; enBody: string; href: string; label: string }> = [
  {
    icon: 'message',
    ar: 'واتساب الدعم',
    en: 'WhatsApp support',
    arBody: 'للأسئلة السريعة والمشاكل العاجلة. من 9 صباحاً إلى 11 مساءً بتوقيت السعودية.',
    enBody: 'For quick questions and urgent problems. 9 AM to 11 PM Saudi time.',
    href: SUPPORT_WHATSAPP,
    label: 'WhatsApp',
  },
  {
    icon: 'card',
    ar: 'البريد الإلكتروني',
    en: 'Email',
    arBody: 'للاستفسارات التفصيلية وبلاغات حقوق النشر. نرد عادة خلال 24 ساعة.',
    enBody: 'For detailed questions and copyright reports. We usually reply within 24 hours.',
    href: `mailto:${SUPPORT_EMAIL}`,
    label: SUPPORT_EMAIL,
  },
  {
    icon: 'message',
    ar: 'تيليجرام',
    en: 'Telegram',
    arBody: 'قناة إعلانات الخدمة وتحديثات الصيانة وحالة البث المباشر.',
    enBody: 'Service announcements, maintenance updates and live stream status.',
    href: SUPPORT_TELEGRAM,
    label: 'Telegram',
  },
];

export function Support() {
  const { t, lang } = useI18n();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<'all' | FaqItem['cat']>('all');
  const [open, setOpen] = useState<number | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState('general');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ticketId, setTicketId] = useState('');

  usePageMeta(
    t('مركز الدعم | شهرة', 'Support center | Shohra'),
    t(
      'مركز دعم شهرة: أسئلة شائعة، نموذج تواصل ينشئ تذكرة متابعة، وقنوات دعم مباشرة عبر واتساب والبريد وتيليجرام للمشتركين والمبدعين.',
      'Shohra support center: FAQ, a contact form that opens a tracked ticket, and direct support by WhatsApp, email and Telegram for subscribers and creators.',
    ),
    '/support',
  );

  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    return FAQ.filter((f) => {
      if (cat !== 'all' && f.cat !== cat) return false;
      if (!s) return true;
      return `${f.q[0]} ${f.q[1]} ${f.a[0]} ${f.a[1]}`.toLowerCase().includes(s);
    });
  }, [q, cat]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setTicketId('');
    setBusy(true);
    try {
      const res = await api<{ ticketId: string }>('/api/support/contact', {
        method: 'POST',
        body: { name, email, topic, subject, message },
      });
      setTicketId(res.ticketId);
      setSubject('');
      setMessage('');
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : t('تعذّر إرسال الرسالة. حاول مرة أخرى.', 'Could not send the message. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const cats: Array<{ id: 'all' | FaqItem['cat']; ar: string; en: string }> = [
    { id: 'all', ar: 'الكل', en: 'All' },
    { id: 'subscriber', ar: 'للمشتركين', en: 'Subscribers' },
    { id: 'creator', ar: 'للمبدعين', en: 'Creators' },
    { id: 'billing', ar: 'المدفوعات', en: 'Billing' },
    { id: 'security', ar: 'الأمان', en: 'Security' },
  ];

  return (
    <div className="anim-in">
      {/* Hero */}
      <section className="relative overflow-hidden px-5 pt-12 pb-10 text-center">
        <div className="absolute -top-24 start-1/2 -translate-x-1/2 w-[420px] h-[420px] rounded-full bg-brand-600/20 blur-[110px] pointer-events-none" />
        <div className="relative max-w-2xl mx-auto">
          <span className="chip chip-violet mb-4">
            <Icon name="message" className="w-3.5 h-3.5" />
            {t('مركز الدعم', 'Support center')}
          </span>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white">{t('كيف نساعدك اليوم؟', 'How can we help you today?')}</h1>
          <p className="mt-3 text-slate-300 leading-relaxed">
            {t('ابحث في الأسئلة الشائعة، أو أرسل رسالة تنشئ تذكرة يتابعها فريق الدعم حتى الحل.', 'Search the FAQ, or send a message that opens a ticket the support team follows until it is solved.')}
          </p>
          <div className="relative mt-6 max-w-xl mx-auto">
            <Icon name="search" className="w-5 h-5 absolute top-1/2 -translate-y-1/2 start-4 text-slate-400" />
            <input
              className="input !h-13 !rounded-2xl ps-11 text-base"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t('ابحث عن مشكلة أو سؤال…', 'Search for a problem or a question…')}
              aria-label={t('بحث في الأسئلة الشائعة', 'Search the FAQ')}
            />
          </div>
        </div>
      </section>

      {/* Channels */}
      <section className="px-5 pb-4">
        <div className="max-w-5xl mx-auto grid gap-4 md:grid-cols-3">
          {CHANNELS.map((c) => (
            <a key={c.en} href={c.href} target={c.href.startsWith('http') ? '_blank' : undefined} rel="noreferrer" className="card card-hover p-5 block">
              <span className="w-10 h-10 rounded-xl bg-brand-500/15 border border-brand-500/25 grid place-items-center text-brand-300 mb-3">
                <Icon name={c.icon} className="w-5 h-5" />
              </span>
              <h2 className="font-bold text-white">{lang === 'ar' ? c.ar : c.en}</h2>
              <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">{lang === 'ar' ? c.arBody : c.enBody}</p>
              <span dir="ltr" className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-300">
                {c.label}
                <Icon name="external" className="w-3.5 h-3.5" />
              </span>
            </a>
          ))}
        </div>
        <p className="max-w-5xl mx-auto mt-3 text-xs text-slate-500 text-center">
          {t(`هاتف الدعم: ${SUPPORT_PHONE} · أوقات العمل: يومياً 9 صباحاً – 11 مساءً`, `Support phone: ${SUPPORT_PHONE} · Hours: daily 9 AM – 11 PM`)}
        </p>
      </section>

      {/* FAQ */}
      <section id="faq" className="px-5 py-10 scroll-mt-20">
        <div className="max-w-3xl mx-auto">
          <h2 className="text-2xl font-extrabold text-white mb-4">{t('الأسئلة الشائعة', 'Frequently asked questions')}</h2>
          <div className="flex flex-wrap gap-2 mb-4">
            {cats.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCat(c.id)}
                aria-pressed={cat === c.id}
                className={`px-3.5 py-2 rounded-xl text-sm font-semibold border transition ${cat === c.id ? 'border-brand-400/50 bg-brand-500/20 text-white' : 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-brand-400/30'}`}
              >
                {lang === 'ar' ? c.ar : c.en}
              </button>
            ))}
          </div>
          {visible.length === 0 ? (
            <div className="card p-6 text-center text-sm text-slate-400">
              {t('لا نتائج مطابقة. أرسل لنا رسالة عبر النموذج أدناه.', 'No matches. Send us a message with the form below.')}
            </div>
          ) : (
            <div className="space-y-2">
              {visible.map((f, i) => {
                const isOpen = open === i;
                return (
                  <div key={f.q[1]} className="card overflow-hidden">
                    <button
                      type="button"
                      className="w-full flex items-center gap-3 text-start px-4 py-4"
                      aria-expanded={isOpen}
                      onClick={() => setOpen(isOpen ? null : i)}
                    >
                      <span className="flex-1 font-semibold text-slate-100 text-sm sm:text-[15px]">{lang === 'ar' ? f.q[0] : f.q[1]}</span>
                      <Icon name="chevronDown" className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {isOpen && (
                      <p className="px-4 pb-4 text-sm text-slate-300 leading-relaxed border-t border-white/8 pt-3">
                        {lang === 'ar' ? f.a[0] : f.a[1]}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Contact form */}
      <section id="contact" className="px-5 py-10 scroll-mt-20">
        <div className="max-w-3xl mx-auto grid lg:grid-cols-[1.2fr_0.8fr] gap-5 items-start">
          <div className="card p-5 sm:p-6">
            <h2 className="text-xl font-extrabold text-white">{t('أرسل طلب دعم', 'Send a support request')}</h2>
            <p className="text-sm text-slate-400 mt-1 mb-5">{t('كل رسالة تنشئ تذكرة برقم متابعة يراجعها فريق الدعم.', 'Each message opens a ticket with a reference number that the support team reviews.')}</p>
            {ticketId ? (
              <div role="status" className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4 space-y-2">
                <div className="flex items-center gap-2 font-bold text-emerald-100">
                  <Icon name="check" className="w-5 h-5" />
                  {t('وصلت رسالتك!', 'Your message arrived!')}
                </div>
                <p className="text-sm text-emerald-100/90 leading-relaxed">
                  {t('فتحنا تذكرة برقم', 'We opened a ticket with the reference')}{' '}
                  <span dir="ltr" className="font-bold num bg-black/25 rounded-lg px-2 py-0.5">{ticketId}</span>
                  {' '}{t('وسنرد على بريدك الإلكتروني في أقرب وقت.', 'and will reply to your email as soon as possible.')}
                </p>
                <Button size="sm" onClick={() => setTicketId('')}>{t('إرسال رسالة أخرى', 'Send another message')}</Button>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="label" htmlFor="sp-name">{t('الاسم', 'Name')}</label>
                    <input id="sp-name" className="input" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required autoComplete="name" />
                  </div>
                  <div>
                    <label className="label" htmlFor="sp-email">{t('البريد الإلكتروني', 'Email')}</label>
                    <input id="sp-email" className="input" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
                  </div>
                </div>
                <div>
                  <label className="label" htmlFor="sp-topic">{t('الموضوع', 'Topic')}</label>
                  <select id="sp-topic" className="input" value={topic} onChange={(e) => setTopic(e.target.value)}>
                    {TOPICS.map((tp) => <option key={tp.value} value={tp.value}>{lang === 'ar' ? tp.ar : tp.en}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="sp-subject">{t('عنوان الرسالة (اختياري)', 'Subject (optional)')}</label>
                  <input id="sp-subject" className="input" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} />
                </div>
                <div>
                  <label className="label" htmlFor="sp-msg">{t('تفاصيل المشكلة', 'Details')}</label>
                  <textarea id="sp-msg" className="input min-h-32 py-3" value={message} onChange={(e) => setMessage(e.target.value)} minLength={10} maxLength={2000} required placeholder={t('اشرح المشكلة وأضف أي روابط مفيدة…', 'Describe the problem and add any useful links…')} />
                </div>
                <ErrorNote>{err}</ErrorNote>
                <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} icon="message">
                  {t('إرسال الطلب', 'Send request')}
                </Button>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {t('بالإرسال أنت توافق على سياسة الخصوصية.', 'By sending you agree to the privacy policy.')}{' '}
                  <Link to="/privacy" className="text-brand-300 hover:underline">{t('سياسة الخصوصية', 'Privacy policy')}</Link>
                </p>
              </form>
            )}
          </div>

          <aside className="card p-5 space-y-4 text-sm">
            <h2 className="font-bold text-white">{t('قبل أن تراسلنا', 'Before you write')}</h2>
            <ul className="space-y-3 text-slate-300">
              {[
                [t('جهّز رقم التذكرة إن كانت لديك تذكرة سابقة.', 'Have your ticket number ready if you already have one.')],
                [t('أضف رابط المحتوى أو بريد الحساب لتسريع الحل.', 'Add the content link or account email to speed things up.')],
                [t('لا ترسل كلمة المرور أو رمز التحقق أبداً.', 'Never send your password or verification code.')],
                [t('للمبدعين: راجع استوديو المبدع قبل السؤال عن الأرباح.', 'Creators: check Creator Studio before asking about earnings.')],
              ].map(([txt], i) => (
                <li key={i} className="flex items-start gap-2 leading-relaxed">
                  <Icon name="check" className="w-4 h-4 text-brand-300 mt-0.5 shrink-0" />
                  <span>{txt}</span>
                </li>
              ))}
            </ul>
            <div className="rounded-xl bg-white/[0.04] border border-white/8 p-3 text-xs text-slate-400 leading-relaxed">
              {t('أوقات الرد: عادة خلال 24 ساعة، وللأمان العاجل خلال ساعة.', 'Reply time: usually within 24 hours, and within 1 hour for urgent security reports.')}
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}
