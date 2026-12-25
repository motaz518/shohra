import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { cryptoAmount, dateShort, dateTime, duration, hueGradient, money, timeAgo } from '../lib/format';
import { accessLabel, paymentStatusChip } from '../lib/labels';
import { Avatar, Button, Card, EmptyState, ErrorNote, Icon, SectionHeader, Skeleton, Tabs, useToast } from '../components/ui';

interface Sub {
  id: string;
  creatorId: string;
  status: string;
  priceCents: number;
  currentPeriodEnd: string;
  startedAt: string;
  canceledAt?: string;
  creator: { id: string; name: string; handle: string; hue: number };
}
interface MediaCardData {
  id: string;
  title: string;
  creatorName: string;
  access: string;
  durationSec: number;
  hue: number;
  views: number;
  entitled: boolean;
}
interface Payment {
  id: string;
  amountCents: number;
  status: string;
  kind: string;
  rail: string;
  createdAt: string;
}
interface Thread {
  id: string;
  other: { id: string; name: string; hue: number };
  lastMessage: { body: string; createdAt: string; senderId: string } | null;
}
interface DmMessage {
  id: string;
  senderId: string;
  body: string;
  createdAt: string;
}
interface Invoice {
  id: string;
  network: string;
  address: string;
  amountCrypto: number;
  amountCents: number;
  status: string;
  expiresAt: string;
}
interface WalletData {
  balanceCents: number;
  payments: Payment[];
}

type Tab = 'library' | 'subscriptions' | 'wallet' | 'messages';

export function Library() {
  const { t, lang } = useI18n();
  const { has, flag, user } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('library');
  const [media, setMedia] = useState<MediaCardData[] | null>(null);
  const [subs, setSubs] = useState<Sub[] | null>(null);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [activeThread, setActiveThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [dmBody, setDmBody] = useState('');
  const [dmBusy, setDmBusy] = useState(false);
  const [topupAmount, setTopupAmount] = useState('20');
  const [topupBusy, setTopupBusy] = useState('');
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [network, setNetwork] = useState('USDT_TRC20');
  const [error, setError] = useState('');

  const loadTab = useCallback(async (which: Tab) => {
    setError('');
    try {
      if (which === 'library') setMedia((await api<{ media: MediaCardData[] }>('/api/me/library')).media);
      else if (which === 'subscriptions') setSubs((await api<{ subscriptions: Sub[] }>('/api/me/subscriptions')).subscriptions);
      else if (which === 'wallet') setWallet(await api<WalletData>('/api/me/wallet'));
      else if (which === 'messages' && has('dm.use')) setThreads((await api<{ threads: Thread[] }>('/api/me/dm/threads')).threads);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403 && which === 'messages') {
        setThreads([]);
        return;
      }
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل البيانات', 'Could not load data'));
    }
  }, [has, t]);

  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  const loadMessages = useCallback(async (threadId: string) => {
    try {
      const res = await api<{ messages: DmMessage[] }>(`/api/me/dm/threads/${threadId}/messages`);
      setMessages(res.messages);
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('تعذّر تحميل الرسائل', 'Could not load messages'));
    }
  }, [toast, t]);

  useEffect(() => {
    if (!activeThread) return;
    void loadMessages(activeThread.id);
    const id = window.setInterval(() => void loadMessages(activeThread.id), 6000);
    return () => window.clearInterval(id);
  }, [activeThread, loadMessages]);

  const cancelSub = async (id: string) => {
    try {
      await api(`/api/me/subscriptions/${id}/cancel`, { method: 'POST' });
      toast.push('ok', t('سيُلغى الاشتراك في نهاية الفترة الحالية.', 'The subscription ends at the end of the current period.'));
      await loadTab('subscriptions');
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الإلغاء', 'Cancel failed'));
    }
  };

  const topup = async (rail: 'card' | 'crypto') => {
    setTopupBusy(rail);
    try {
      const amountCents = Math.round(Number(topupAmount) * 100);
      if (rail === 'card') {
        await api('/api/checkout/wallet/topup', { method: 'POST', body: { amountCents } });
        toast.push('ok', t('تم شحن المحفظة', 'Wallet topped up'));
        setInvoice(null);
        await loadTab('wallet');
      } else {
        const res = await api<{ invoice: Invoice }>('/api/crypto/invoices', { method: 'POST', body: { network, purpose: 'wallet_topup', amountCents } });
        setInvoice(res.invoice);
        toast.push('info', t('أرسل المبلغ إلى العنوان الظاهر.', 'Send the amount to the shown address.'));
      }
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الشحن', 'Top-up failed'));
    } finally {
      setTopupBusy('');
    }
  };

  const sendDm = async () => {
    if (!activeThread || !dmBody.trim()) return;
    setDmBusy(true);
    try {
      await api(`/api/me/dm/threads/${activeThread.id}/messages`, { method: 'POST', body: { body: dmBody.trim() } });
      setDmBody('');
      await loadMessages(activeThread.id);
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الإرسال', 'Send failed'));
    } finally {
      setDmBusy(false);
    }
  };

  const tabs: Array<{ id: Tab; label: string; icon: 'library' | 'heart' | 'wallet' | 'message' }> = [
    { id: 'library', label: t('مكتبتي', 'My library'), icon: 'library' },
    { id: 'subscriptions', label: t('اشتراكاتي', 'Subscriptions'), icon: 'heart' },
    { id: 'wallet', label: t('المحفظة', 'Wallet'), icon: 'wallet' },
    ...(has('dm.use') ? [{ id: 'messages' as Tab, label: t('الرسائل', 'Messages'), icon: 'message' as const }] : []),
  ];

  const cardEnabled = flag('card_checkout');
  const cryptoEnabled = flag('crypto_payments');

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="library"
        title={t('مكتبتي', 'My library')}
        sub={t(`مرحباً ${user?.name ?? ''} — محتواك، اشتراكاتك، محفظتك ورسائلك.`, `Welcome ${user?.name ?? ''} — your content, subscriptions, wallet and messages.`)}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      <Tabs tabs={tabs} value={tab} onChange={setTab} />

      {tab === 'library' && (
        media === null ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Skeleton className="h-56 w-full rounded-3xl" /><Skeleton className="h-56 w-full rounded-3xl" /></div>
          : media.length === 0 ? (
            <Card><EmptyState icon="library" title={t('مكتبتك فارغة', 'Your library is empty')} hint={t('اشترك في مبدع أو افتح محتوى مدفوعاً ليظهر هنا.', 'Subscribe to a creator or unlock paid content to see it here.')} action={<Link to="/discover" className="btn btn-primary btn-sm">{t('استكشف', 'Discover')}</Link>} /></Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {media.map((m) => (
                <Link key={m.id} to={`/watch/${m.id}`} className="card card-hover overflow-hidden flex flex-col tap">
                  <div className="relative aspect-video" style={{ background: hueGradient(m.hue) }}>
                    <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at 30% 30%, rgba(255,255,255,0.22), transparent 55%)' }} />
                    <span className="chip absolute top-3 start-3 !bg-black/45 backdrop-blur text-white border-white/15">{accessLabel(m.access, lang)}</span>
                    <span className="absolute bottom-3 end-3 text-[11px] font-semibold text-white/90 bg-black/50 rounded-md px-1.5 py-0.5 num">{duration(m.durationSec)}</span>
                  </div>
                  <div className="p-3.5">
                    <h3 className="font-bold text-white text-sm line-clamp-2">{m.title}</h3>
                    <div className="text-xs text-slate-400 mt-1">{m.creatorName}</div>
                  </div>
                </Link>
              ))}
            </div>
          )
      )}

      {tab === 'subscriptions' && (
        subs === null ? <div className="space-y-3"><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></div>
          : subs.length === 0 ? (
            <Card><EmptyState icon="heart" title={t('لا اشتراكات', 'No subscriptions')} hint={t('ابدأ بالاشتراك في مبدع تحبه.', 'Subscribe to a creator you like.')} action={<Link to="/discover" className="btn btn-primary btn-sm">{t('استكشف المبدعين', 'Discover creators')}</Link>} /></Card>
          ) : (
            <div className="space-y-3">
              {subs.map((s) => (
                <Card key={s.id} className="p-4 flex flex-wrap items-center gap-3">
                  <Avatar name={s.creator.name} hue={s.creator.hue} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-white">{s.creator.name} <span className="text-xs font-normal text-slate-400">@{s.creator.handle}</span></div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {money(s.priceCents)}/{t('شهر', 'mo')} · {s.status === 'active' ? `${t('نشط حتى', 'Active until')} ${dateShort(s.currentPeriodEnd, lang)}` : `${t('منتهي', 'Ended')}${s.canceledAt ? ` · ${dateTime(s.canceledAt, lang)}` : ''}`}
                    </div>
                  </div>
                  <span className={`chip ${s.status === 'active' ? 'chip-emerald' : 'chip-slate'}`}>{s.status === 'active' ? t('نشط', 'Active') : t('ملغى', 'Canceled')}</span>
                  {s.status === 'active' && (
                    <Button size="sm" variant="danger" onClick={() => void cancelSub(s.id)}>{t('إلغاء', 'Cancel')}</Button>
                  )}
                </Card>
              ))}
            </div>
          )
      )}

      {tab === 'wallet' && (
        wallet === null ? <div className="space-y-3"><Skeleton className="h-28 w-full" /><Skeleton className="h-48 w-full" /></div>
          : (
            <div className="grid gap-4 lg:grid-cols-[1fr_1.3fr]">
              <div className="space-y-4">
                <Card className="p-5">
                  <div className="text-xs text-slate-400">{t('رصيد المحفظة', 'Wallet balance')}</div>
                  <div className="text-4xl font-extrabold text-white num mt-1">{money(wallet.balanceCents)}</div>
                  <div className="hairline my-4" />
                  <label className="label" htmlFor="topup-amount">{t('مبلغ الشحن بالدولار', 'Top-up amount (USD)')}</label>
                  <div className="flex flex-wrap gap-2 mb-3">
                    {[10, 20, 50, 100].map((v) => (
                      <button key={v} type="button" onClick={() => setTopupAmount(String(v))} className={`px-3 h-9 rounded-xl text-xs font-bold border ${Number(topupAmount) === v ? 'bg-brand-500 text-white border-brand-400' : 'bg-white/5 border-white/10 text-slate-300'}`}>${v}</button>
                    ))}
                  </div>
                  <input id="topup-amount" className="input mb-3" inputMode="decimal" value={topupAmount} onChange={(e) => setTopupAmount(e.target.value)} />
                  <div className="space-y-2">
                    {cardEnabled && <Button variant="primary" icon="card" className="w-full" loading={topupBusy === 'card'} onClick={() => void topup('card')}>{t('شحن بالبطاقة', 'Top up by card')}</Button>}
                    {cryptoEnabled && (
                      <>
                        <div className="flex gap-2">
                          <select className="input" value={network} onChange={(e) => setNetwork(e.target.value)} aria-label={t('الشبكة', 'Network')}>
                            {['USDT_TRC20', 'USDT_POLYGON', 'ETH', 'BTC'].map((n) => <option key={n} value={n}>{n}</option>)}
                          </select>
                          <Button icon="coins" loading={topupBusy === 'crypto'} onClick={() => void topup('crypto')}>{t('شحن بالعملات الرقمية', 'Top up with crypto')}</Button>
                        </div>
                        {invoice && (
                          <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 p-3 text-xs space-y-1.5">
                            <div className="font-bold text-sky-100">{t('أرسل بدقة', 'Send exactly')} <span className="num">{cryptoAmount(invoice.amountCrypto)} {invoice.network}</span> ({money(invoice.amountCents)})</div>
                            <div className="font-mono text-[11px] text-slate-200 break-all" dir="ltr">{invoice.address}</div>
                            <div className="text-slate-400">{t('الفاتورة', 'Invoice')} <span className="font-mono">{invoice.id}</span> · {invoice.status}</div>
                            <div className="text-slate-400">{t('تظهر في رصيدك بعد تسوية الشبكة.', 'It appears in your balance after network settlement.')}</div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </Card>
                <Card className="p-4 text-xs text-slate-400 leading-relaxed">
                  <Icon name="shield" className="inline w-3.5 h-3.5 me-1 text-brand-300" />
                  {t('المحفظة للاستخدام الفوري: اشتراكات، محتوى مدفوع، وهدايا. لا تُخزَّن بيانات البطاقة على خوادمنا.', 'Use the wallet for instant payments. No card data is stored on our servers.')}
                </Card>
              </div>
              <Card className="overflow-hidden">
                <div className="p-4 pb-2"><h3 className="font-bold text-white">{t('سجل المدفوعات', 'Payment history')}</h3></div>
                {wallet.payments.length === 0 ? <EmptyState icon="wallet" title={t('لا مدفوعات', 'No payments yet')} /> : (
                  <div className="divide-y divide-white/5">
                    {wallet.payments.map((p) => {
                      const st = paymentStatusChip(p.status, lang);
                      return (
                        <div key={p.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-white truncate">{p.kind.replace(/_/g, ' ')}</div>
                            <div className="text-[11px] text-slate-400">{p.rail} · {dateTime(p.createdAt, lang)}</div>
                          </div>
                          <span className="num font-bold text-white">{money(p.amountCents)}</span>
                          <span className={`chip ${st.cls}`}>{st.text}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </div>
          )
      )}

      {tab === 'messages' && (
        <div className="grid gap-4 md:grid-cols-[300px_1fr]">
          <Card className="overflow-hidden h-fit">
            <div className="p-4 pb-2"><h3 className="font-bold text-white text-sm">{t('المحادثات', 'Conversations')}</h3></div>
            {threads === null ? <div className="p-4"><Skeleton className="h-16 w-full" /></div>
              : threads.length === 0 ? <EmptyState icon="message" title={t('لا محادثات', 'No conversations')} hint={t('تظهر المحادثات بعد أن تراسل مبدعاً مشتركاً به.', 'Conversations appear after you message a creator you subscribe to.')} />
                : (
                  <ul className="divide-y divide-white/5">
                    {threads.map((th) => (
                      <li key={th.id}>
                        <button type="button" onClick={() => setActiveThread(th)} className={`w-full flex items-center gap-3 p-3 text-start transition ${activeThread?.id === th.id ? 'bg-brand-500/15' : 'hover:bg-white/5'}`}>
                          <Avatar name={th.other.name} hue={th.other.hue} size={36} />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-bold text-white truncate">{th.other.name}</div>
                            <div className="text-[11px] text-slate-400 truncate">{th.lastMessage?.body ?? '—'}</div>
                          </div>
                          {th.lastMessage && <span className="text-[10px] text-slate-500 whitespace-nowrap">{timeAgo(th.lastMessage.createdAt, lang)}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
          </Card>
          <Card className="flex flex-col min-h-[420px] max-h-[70dvh]">
            {!activeThread ? (
              <EmptyState icon="message" title={t('اختر محادثة', 'Pick a conversation')} />
            ) : (
              <>
                <div className="flex items-center gap-3 p-3 border-b border-white/8">
                  <Avatar name={activeThread.other.name} hue={activeThread.other.hue} size={34} />
                  <div className="font-bold text-white text-sm">{activeThread.other.name}</div>
                </div>
                <div className="flex-1 overflow-y-auto scroll-thin p-3 space-y-2">
                  {messages.length === 0 && <div className="text-center text-xs text-slate-400 py-8">{t('لا رسائل بعد. ابدأ المحادثة.', 'No messages yet. Start the conversation.')}</div>}
                  {messages.map((m) => {
                    const mine = m.senderId === user?.id;
                    return (
                      <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                        <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm leading-relaxed ${mine ? 'bg-brand-500/30 text-white rounded-ee-md' : 'bg-white/8 text-slate-100 rounded-es-md'}`}>
                          <div className="whitespace-pre-wrap break-words">{m.body}</div>
                          <div className="text-[10px] text-white/50 mt-1">{dateTime(m.createdAt, lang)}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="p-3 border-t border-white/8 flex gap-2">
                  <input className="input" value={dmBody} onChange={(e) => setDmBody(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendDm(); } }} placeholder={t('اكتب رسالة…', 'Write a message…')} aria-label={t('رسالة', 'Message')} maxLength={2000} />
                  <Button variant="primary" icon="arrow" loading={dmBusy} disabled={!dmBody.trim()} onClick={() => void sendDm()}>{t('إرسال', 'Send')}</Button>
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
