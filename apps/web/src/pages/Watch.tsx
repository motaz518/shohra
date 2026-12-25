import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, api, fetchText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { compact, duration, hueGradient, money } from '../lib/format';
import { accessLabel } from '../lib/labels';
import { Player } from '../components/Player';
import { Avatar, Button, Card, EmptyState, ErrorNote, Icon, SectionHeader, Skeleton, useToast } from '../components/ui';

interface MediaDetail {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorHandle: string;
  creatorHue: number;
  title: string;
  description: string;
  kind: string;
  access: string;
  priceCents: number | null;
  status: string;
  durationSec: number;
  hue: number;
  views: number;
  entitled: boolean;
  entitlement: string;
  requires: string | null;
}

interface PlaybackInfo {
  manifestUrl: string;
  watermark: { label: string; traceCode: string; viewerId: string; notice: string };
  expiresAt: string;
  ttlSec: number;
  entitlement: string;
}

interface InvoiceInfo {
  id: string;
  network: string;
  address: string;
  amountCents: number;
  amountCrypto: number;
  status: string;
  expiresAt: string;
}

export function Watch() {
  const { id = '' } = useParams();
  const { t, lang } = useI18n();
  const { has, flag, user } = useAuth();
  const toast = useToast();
  const [media, setMedia] = useState<MediaDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payBusy, setPayBusy] = useState('');
  const [playBusy, setPlayBusy] = useState(false);
  const [playError, setPlayError] = useState('');
  const [playback, setPlayback] = useState<PlaybackInfo | null>(null);
  const [manifestLoaded, setManifestLoaded] = useState(false);
  const [invoice, setInvoice] = useState<InvoiceInfo | null>(null);
  const [network, setNetwork] = useState('USDT_TRC20');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ media: MediaDetail }>(`/api/media/${id}`);
      setMedia(res.media);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل المحتوى', 'Could not load the media'));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    setPlayback(null);
    setManifestLoaded(false);
    setInvoice(null);
    setPlayError('');
    void load();
  }, [load]);

  const startPlayback = useCallback(async () => {
    if (!media) return;
    setPlayBusy(true);
    setPlayError('');
    try {
      const pb = await api<PlaybackInfo>(`/api/media/${media.id}/playback`, { method: 'POST' });
      // The manifest request re-checks entitlement and the watermark trace server-side.
      const manifest = await fetchText(pb.manifestUrl);
      setManifestLoaded(manifest.includes('#EXTM3U'));
      setPlayback(pb);
    } catch (e) {
      if (e instanceof ApiError) {
        setPlayError(e.message);
        if (e.code === 'ENTITLEMENT_REQUIRED' || e.code === 'MEDIA_REMOVED' || e.code === 'TRACE_REVOKED') await load();
      } else {
        setPlayError(t('فشل بدء التشغيل', 'Could not start playback'));
      }
    } finally {
      setPlayBusy(false);
    }
  }, [media, load, t]);

  const paySubscription = async (rail: 'card' | 'wallet') => {
    if (!media) return;
    setPayBusy(rail);
    try {
      await api('/api/checkout/subscription', { method: 'POST', body: { creatorId: media.creatorId, rail } });
      toast.push('ok', t('تم الاشتراك! يمكنك المشاهدة الآن.', 'Subscribed! You can watch now.'));
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الدفع', 'Payment failed'));
    } finally {
      setPayBusy('');
    }
  };

  const payPpv = async (rail: 'card' | 'wallet') => {
    if (!media) return;
    setPayBusy(rail);
    try {
      await api(`/api/checkout/ppv/${media.id}`, { method: 'POST', body: { rail } });
      toast.push('ok', t('تم فتح المحتوى!', 'Unlocked!'));
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الدفع', 'Payment failed'));
    } finally {
      setPayBusy('');
    }
  };

  const payCrypto = async () => {
    if (!media) return;
    setPayBusy('crypto');
    try {
      const isSub = media.requires === 'subscription';
      const res = await api<{ invoice: InvoiceInfo }>('/api/crypto/invoices', {
        method: 'POST',
        body: isSub ? { network, purpose: 'subscription', creatorId: media.creatorId } : { network, purpose: 'ppv', mediaId: media.id },
      });
      setInvoice(res.invoice);
      toast.push('info', t('أرسل المبلغ إلى العنوان الظاهر.', 'Send the amount to the shown address.'));
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل إنشاء الفاتورة', 'Could not create the invoice'));
    } finally {
      setPayBusy('');
    }
  };

  if (loading && !media) {
    return <div className="space-y-4"><Skeleton className="h-8 w-56" /><Skeleton className="aspect-video w-full rounded-3xl" /></div>;
  }
  if (error || !media) {
    return (
      <Card className="p-6">
        <ErrorNote>{error || t('المحتوى غير موجود', 'Media not found')}</ErrorNote>
        <Link to="/discover" className="btn btn-ghost btn-sm mt-4">{t('عودة للاستكشاف', 'Back to Discover')}</Link>
      </Card>
    );
  }

  const isSubRequired = media.requires === 'subscription';
  const cardEnabled = flag('card_checkout');
  const cryptoEnabled = flag('crypto_payments');
  const canPay = has('payments.create');

  return (
    <div className="space-y-5 anim-in">
      <div className="grid gap-5 xl:grid-cols-[1.7fr_1fr]">
        <div className="space-y-4 min-w-0">
          <Player
            title={media.title}
            hue={media.hue}
            durationSec={media.durationSec}
            watermark={playback ? { label: playback.watermark.label, traceCode: playback.watermark.traceCode, viewerId: playback.watermark.viewerId } : null}
            ready={!!playback}
            loading={playBusy}
            manifestLoaded={manifestLoaded}
            onNeedPlayback={() => void startPlayback()}
            note={media.entitled ? t('اضغط للتشغيل. سيُطلب رمز مشاهدة قصير الأجل.', 'Press play. A short-lived playback token is requested.') : t('المحتوى محمي — أكمل الدفع أدناه.', 'Protected content — complete payment below.')}
          />
          {playError && <ErrorNote>{playError}</ErrorNote>}
          {playback && (
            <Card className="p-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5 text-emerald-300"><Icon name="lock" className="w-3.5 h-3.5" />{t('بث مشفّر AES-128', 'AES-128 encrypted stream')}</span>
              <span>{t('بصمة المشاهد', 'Viewer watermark')}: <span className="font-mono text-slate-100">{playback.watermark.traceCode}</span></span>
              <span className="text-slate-500">{t('الجلسة صالحة حتى', 'Session valid until')} {new Date(playback.expiresAt).toLocaleTimeString(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', { hour: '2-digit', minute: '2-digit' })}</span>
            </Card>
          )}
          {media.entitled && !playback && (
            <Button variant="primary" icon="play" loading={playBusy} onClick={() => void startPlayback()} className="w-full sm:w-auto">
              {t('تشغيل المحتوى المحمي', 'Play protected content')}
            </Button>
          )}

          <div>
            <h1 className="text-xl md:text-2xl font-extrabold text-white leading-snug">{media.title}</h1>
            <div className="flex flex-wrap items-center gap-2 mt-2 text-xs text-slate-400">
              <Link to="/discover" className="inline-flex items-center gap-2 hover:text-white tap" onClick={(e) => e.preventDefault()}>
                <Avatar name={media.creatorName} hue={media.creatorHue} size={28} />
                <span className="font-semibold text-slate-200">{media.creatorName}</span>
              </Link>
              <span>@{media.creatorHandle}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1"><Icon name="eye" className="w-3.5 h-3.5" />{compact(media.views)} {t('مشاهدة', 'views')}</span>
              <span>·</span>
              <span className="num">{duration(media.durationSec)}</span>
              <span className={`chip ${media.entitled ? 'chip-emerald' : 'chip-slate'}`}>
                {media.entitled ? t('لديك وصول', 'You have access') : accessLabel(media.access, lang)}
              </span>
            </div>
            <p className="text-sm text-slate-300 mt-3 leading-relaxed whitespace-pre-line">{media.description || t('لا وصف.', 'No description.')}</p>
          </div>
        </div>

        {/* Side column: paywall or status */}
        <div className="space-y-4">
          {media.entitled ? (
            <Card className="p-4 space-y-2">
              <h3 className="font-bold text-white flex items-center gap-2"><Icon name="check" className="w-4 h-4 text-emerald-300" />{t('الوصول مؤكد', 'Access granted')}</h3>
              <p className="text-sm text-slate-400 leading-relaxed">
                {media.entitlement === 'owner' ? t('أنت مالك هذا المحتوى.', 'You own this media.')
                  : media.entitlement === 'moderator' ? t('وصول إشرافي.', 'Moderator access.')
                    : media.entitlement === 'ppv' ? t('فتحت هذا المحتوى بالدفع لكل مشاهدة.', 'Unlocked with a pay-per-view purchase.')
                      : media.entitlement === 'free' ? t('محتوى مجاني.', 'Free media.')
                        : t('اشتراكك نشط مع المبدع.', 'Your subscription to this creator is active.')}
              </p>
              <p className="text-[11px] text-slate-500 leading-relaxed">{t('يُمنع تحميل البث أو إعادة مشاركته. البصمة مرتبطة بحسابك وتُسجَّل في سجل التدقيق.', 'Do not record or reshare the stream. The watermark is bound to your account and logged.')}</p>
            </Card>
          ) : (
            <Card className="p-4 space-y-3">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-xl bg-gold-500/15 border border-gold-400/25 grid place-items-center text-gold-400"><Icon name="lock" className="w-4 h-4" /></span>
                <div>
                  <h3 className="font-bold text-white">{isSubRequired ? t('متاح للمشتركين', 'Subscribers only') : t('محتوى مدفوع', 'Paid content')}</h3>
                  <p className="text-xs text-slate-400">
                    {isSubRequired ? t(`اشترك لدى ${media.creatorName} لفتح كل المحتوى.`, `Subscribe to ${media.creatorName} to unlock everything.`) : t(`ادفع مرة واحدة لفتح هذا المحتوى.`, 'Pay once to unlock this media.')}
                  </p>
                </div>
              </div>
              <div className="flex items-end justify-between rounded-xl bg-white/[0.04] border border-white/8 p-3">
                <span className="text-xs text-slate-400">{isSubRequired ? t('الاشتراك الشهري', 'Monthly subscription') : t('السعر', 'Price')}</span>
                <span className="text-2xl font-extrabold text-white num">{money(media.priceCents ?? 999)}{isSubRequired && <span className="text-xs font-normal text-slate-400">/{t('شهر', 'mo')}</span>}</span>
              </div>
              {!canPay ? (
                <p className="text-xs text-slate-400">{t('سجّل الدخول بحساب مشترك للدفع.', 'Sign in with a subscriber account to pay.')}</p>
              ) : (
                <div className="space-y-2">
                  {cardEnabled ? (
                    <Button variant="primary" icon="card" className="w-full" loading={payBusy === 'card'} disabled={!!payBusy} onClick={() => void (isSubRequired ? paySubscription('card') : payPpv('card'))}>
                      {t('ادفع بالبطاقة', 'Pay by card')}
                    </Button>
                  ) : (
                    <ErrorNote>{t('الدفع بالبطاقة متوقف مؤقتاً.', 'Card checkout is turned off.')}</ErrorNote>
                  )}
                  <Button icon="wallet" className="w-full" loading={payBusy === 'wallet'} disabled={!!payBusy} onClick={() => void (isSubRequired ? paySubscription('wallet') : payPpv('wallet'))}>
                    {t('ادفع من المحفظة', 'Pay from wallet')}
                  </Button>
                  {cryptoEnabled && (
                    <>
                      <div className="flex gap-2">
                        <select className="input" value={network} onChange={(e) => setNetwork(e.target.value)} aria-label={t('الشبكة', 'Network')}>
                          {['USDT_TRC20', 'USDT_POLYGON', 'ETH', 'BTC'].map((n) => <option key={n} value={n}>{n}</option>)}
                        </select>
                        <Button icon="coins" loading={payBusy === 'crypto'} disabled={!!payBusy} onClick={() => void payCrypto()}>{t('عملات رقمية', 'Crypto')}</Button>
                      </div>
                      {invoice && (
                        <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 p-3 text-xs space-y-1.5">
                          <div className="font-bold text-sky-100">{t('أرسل بدقة', 'Send exactly')} <span className="num">{invoice.amountCrypto} {invoice.network}</span></div>
                          <div className="font-mono text-[11px] text-slate-200 break-all" dir="ltr">{invoice.address}</div>
                          <div className="text-slate-400">{t('الفاتورة', 'Invoice')} <span className="font-mono">{invoice.id}</span> · {t('الحالة', 'Status')}: {invoice.status}</div>
                          <div className="text-slate-400">{t('تُسوّى تلقائياً بعد تأكيدات الشبكة. راجع محفظتك في «مكتبتي».', 'Settles automatically after network confirmations. Check "My library".')}</div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </Card>
          )}

          <Card className="p-4">
            <h3 className="font-bold text-white mb-2 flex items-center gap-2"><Icon name="shield" className="w-4 h-4 text-brand-300" />{t('حماية المحتوى', 'Content protection')}</h3>
            <ul className="space-y-1.5 text-xs text-slate-400 leading-relaxed">
              <li>· {t('روابط تشغيل موقّعة وقصيرة الأجل لكل مشاهدة.', 'Short-lived signed playback links per view.')}</li>
              <li>· {t('بصمة متحركة تحمل اسمك ورمز تتبّع.', 'A moving watermark with your name and trace code.')}</li>
              <li>· {t('تشفير AES-128 وبث عبر HLS فقط.', 'AES-128 encryption over HLS only.')}</li>
              <li>· {t('لا يخزّن التطبيق أي محتوى محمي دون اتصال.', 'The app never caches protected media offline.')}</li>
            </ul>
          </Card>

          {user?.role === 'SUBSCRIBER' && !media.entitled && (
            <Link to="/library" className="btn btn-ghost w-full">
              <Icon name="wallet" className="w-4 h-4" /> {t('اشحن محفظتك', 'Top up your wallet')}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
