import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { API_BASE, ApiError, getToken } from '../lib/api';
import { useAuth, type SessionUser } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { roleLabel } from '../lib/labels';
import { Avatar, Button, Card, ErrorNote, Icon } from '../components/ui';
import { ShohraLogo } from '../components/Logo';

const DEMO_ACCOUNTS = [
  { email: 'super@shohra.app', name: 'Noura Al-Saud', role: 'SUPER_ADMIN', hue: 280 },
  { email: 'admin@shohra.app', name: 'Faisal Rahman', role: 'ADMIN', hue: 210 },
  { email: 'mod@shohra.app', name: 'Hala Mansour', role: 'MODERATOR', hue: 160 },
  { email: 'finance@shohra.app', name: 'Tariq Aziz', role: 'FINANCE_OPS', hue: 35 },
  { email: 'lina@shohra.app', name: 'Lina Al-Harbi', role: 'CREATOR', hue: 320 },
  { email: 'sara@shohra.app', name: 'Sara Khalid', role: 'SUBSCRIBER', hue: 140 },
];

type Mode = 'login' | 'signup' | 'verify' | 'forgot' | 'reset';

export function LoginPage() {
  const { user, login, signup, completeOauth, refresh } = useAuth();
  const { t, lang, toggle } = useI18n();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('super@shohra.app');
  const [password, setPassword] = useState('demo1234');
  const [name, setName] = useState('');
  const [signupRole, setSignupRole] = useState<'SUBSCRIBER' | 'CREATOR'>('SUBSCRIBER');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [token, setToken] = useState('');
  const [devCode, setDevCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [unverified, setUnverified] = useState(false);

  // Deep links from email: /login?verify=<token> or /login?reset=<token>
  useEffect(() => {
    const v = params.get('verify');
    const r = params.get('reset');
    if (r) {
      setToken(r);
      setMode('reset');
      setInfo(t('أدخل كلمة مرور جديدة.', 'Enter a new password.'));
    } else if (v) {
      setToken(v);
      setMode('verify');
      void confirmVerify(v);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (user && mode !== 'verify') return <Navigate to="/app" replace />;

  async function apiCall<T>(path: string, body?: unknown, auth = false): Promise<T> {
    const res = await fetch(`${API_BASE}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(auth && getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new ApiError(res.status, String(data.error ?? 'ERROR'), String(data.message ?? 'Request failed.'), data);
    return data as T;
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy('form');
    try {
      const u = await login(email, password);
      if (u.emailVerified === false) {
        setUnverified(true);
        setMode('verify');
        setInfo(t('بريدك غير مؤكد. أدخل الرمز المرسل إليك أو أعد الإرسال.', 'Your email is not verified. Enter the code we sent you or resend it.'));
        return;
      }
      navigate('/app', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('تعذّر تسجيل الدخول', 'Could not sign in'));
    } finally {
      setBusy(null);
    }
  };

  const quickLogin = async (acct: string) => {
    setError('');
    setInfo('');
    setBusy(acct);
    setEmail(acct);
    setPassword('demo1234');
    try {
      await login(acct, 'demo1234');
      navigate('/app', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('تعذّر تسجيل الدخول', 'Could not sign in'));
    } finally {
      setBusy(null);
    }
  };

  const submitSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy('form');
    try {
      const res = await apiCall<{ token: string; user: SessionUser; verificationRequired?: boolean; devPreview?: { token: string; code?: string } }>('/api/auth/signup', { name, email, password, role: signupRole });
      completeOauth(res.token, res.user);
      if (res.verificationRequired) {
        setDevCode(res.devPreview?.code ?? '');
        setInfo(t('أرسلنا رمزاً من 6 أرقام إلى بريدك. أدخله لتأكيد الحساب.', 'We sent a 6-digit code to your email. Enter it to verify the account.'));
        setMode('verify');
      } else {
        navigate('/app', { replace: true });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('تعذّر إنشاء الحساب', 'Could not create the account'));
    } finally {
      setBusy(null);
    }
  };

  async function confirmVerify(tokenOrCode?: string) {
    setError('');
    setInfo('');
    setBusy('verify');
    try {
      const body = tokenOrCode && tokenOrCode.length > 12 ? { token: tokenOrCode } : { email, code: tokenOrCode ?? otp };
      const res = await apiCall<{ user: SessionUser }>('/api/auth/verify/confirm', body);
      if (getToken() && res.user) completeOauth(getToken() as string, res.user);
      else await refresh();
      setInfo(t('تم تأكيد البريد بنجاح.', 'Email verified.'));
      navigate('/app', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('الرمز غير صحيح', 'The code is not correct'));
    } finally {
      setBusy(null);
    }
  }

  const resend = async () => {
    setError('');
    setInfo('');
    setBusy('resend');
    try {
      const res = await apiCall<{ sent?: boolean; alreadyVerified?: boolean; devPreview?: { code?: string } }>('/api/auth/verify/send', {}, true);
      setDevCode(res.devPreview?.code ?? '');
      setInfo(res.alreadyVerified ? t('البريد مؤكد بالفعل.', 'Email is already verified.') : t('أرسلنا رمزاً جديداً إلى بريدك.', 'A new code is on its way to your email.'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('تعذّر الإرسال', 'Could not send'));
    } finally {
      setBusy(null);
    }
  };

  const forgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy('form');
    try {
      const res = await apiCall<{ message: string; devPreview?: { token: string } }>('/api/auth/password/forgot', { email });
      setInfo(t('إذا كان البريد مؤكداً فستصلك رسالة تحتوي رابط إعادة التعيين.', 'If this email is verified, a reset link is on its way.'));
      if (res.devPreview?.token) setToken(res.devPreview.token);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('تعذّر الإرسال', 'Could not send'));
    } finally {
      setBusy(null);
    }
  };

  const reset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy('form');
    try {
      await apiCall('/api/auth/password/reset', { token, password: newPassword });
      setInfo(t('تم تحديث كلمة المرور. سجّل الدخول الآن.', 'Password updated. Sign in now.'));
      setMode('login');
      setPassword('');
      setNewPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('تعذّر تحديث كلمة المرور', 'Could not update the password'));
    } finally {
      setBusy(null);
    }
  };

  const oauth = async (provider: 'google' | 'x') => {
    setError('');
    setInfo('');
    try {
      const res = await apiCall<{ url: string }>(`/api/auth/oauth/${provider}/start?popup=1`);
      const url = res.url.startsWith('http') ? res.url : `${API_BASE}${res.url}`;
      const popup = window.open(url, 'shohra-oauth', 'width=520,height=640');
      if (!popup) {
        setError(t('اسمح بالنوافذ المنبثقة لإكمال الدخول.', 'Allow pop-ups to finish signing in.'));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('الدخول عبر المزوّد غير متاح حالياً', 'Provider sign-in is not available now'));
    }
  };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data && typeof e.data === 'object') {
        let payload: Record<string, unknown> | null = null;
        if ((e.data as { type?: string }).type === 'shohra-oauth') payload = e.data as Record<string, unknown>;
        else if (typeof e.data === 'string') {
          try {
            const parsed = JSON.parse(e.data) as Record<string, unknown>;
            if (parsed.type === 'shohra-oauth') payload = parsed;
          } catch {
            /* ignore */
          }
        }
        if (payload && typeof payload.token === 'string') {
          completeOauth(payload.token, payload.user as SessionUser);
          navigate('/app', { replace: true });
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [completeOauth, navigate]);

  const tabBtn = (m: Mode, ar: string, en: string) => (
    <button type="button" onClick={() => { setMode(m); setError(''); setInfo(''); }} className={`flex-1 min-w-[70px] h-10 rounded-xl text-xs sm:text-sm font-bold transition ${mode === m ? 'bg-gradient-to-br from-brand-500 to-brand-600 text-white' : 'text-slate-300'}`}>
      {t(ar, en)}
    </button>
  );

  return (
    <div className="min-h-dvh grid lg:grid-cols-[1.05fr_1fr]">
      {/* Brand / hero */}
      <section className="relative overflow-hidden px-6 pt-8 pb-10 md:px-10 lg:px-14 lg:py-12 flex flex-col">
        <div className="absolute -top-32 -start-24 w-[460px] h-[460px] rounded-full bg-brand-600/25 blur-[110px] pointer-events-none" />
        <div className="absolute bottom-0 end-0 w-[360px] h-[360px] rounded-full bg-gold-500/10 blur-[100px] pointer-events-none" />
        <div className="relative flex items-center justify-between">
          <ShohraLogo />
          <button type="button" onClick={toggle} className="icon-btn !w-auto px-3 gap-1.5 text-xs font-bold" aria-label="Switch language">
            <Icon name="globe" className="w-4 h-4" />
            {lang === 'ar' ? 'EN' : 'ع'}
          </button>
        </div>
        <div className="relative mt-10 lg:mt-auto lg:mb-auto max-w-xl anim-in">
          <span className="chip chip-gold mb-5">
            <Icon name="sparkles" className="w-3.5 h-3.5" />
            {t('منصة اشتراكات صنّاع المحتوى', 'The creator subscription platform')}
          </span>
          <h1 className="text-4xl sm:text-5xl xl:text-6xl font-extrabold leading-[1.15] tracking-tight text-white">
            {t('شهرتك تبدأ', 'Your fame starts')} <span className="gradient-text">{t('من هنا', 'right here')}</span>
          </h1>
          <p className="mt-5 text-base sm:text-lg text-slate-300 leading-relaxed">
            {t(
              'اشتراكات، محتوى مشفّر للمشتركين فقط، بث مباشر بجودة منخفضة التأخير، ومحفظة عملات ودفع بالبطاقة أو البيتكوين.',
              'Subscriptions, encrypted subscriber-only media, low-latency live streams, a coin wallet, and card or Bitcoin payments.',
            )}
          </p>
          <div className="mt-8 grid sm:grid-cols-3 gap-3">
            {[
              { icon: 'mail' as const, ar: 'تحقق من البريد واستعادة آمنة', en: 'Email verification and safe reset' },
              { icon: 'lock' as const, ar: 'محتوى مشفّر بعلامة مائية', en: 'Encrypted, watermarked media' },
              { icon: 'coins' as const, ar: 'محفظة عملات ودفع متعدد', en: 'Coin wallet and multi-rail payments' },
            ].map((f) => (
              <div key={f.ar} className="rounded-2xl bg-white/[0.04] border border-white/10 p-4">
                <Icon name={f.icon} className="w-5 h-5 text-brand-300 mb-2" />
                <div className="text-sm font-semibold text-slate-100 leading-snug">{lang === 'ar' ? f.ar : f.en}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="relative hidden lg:block text-xs text-slate-500">
          {t('يعمل على الجوال والجهاز اللوحي والحاسوب · قابل للتثبيت كتطبيق', 'Works on phones, tablets and desktops · Installable as an app')}
        </div>
      </section>

      {/* Auth card */}
      <section className="px-5 pb-10 md:px-10 lg:px-12 lg:py-12 flex items-start lg:items-center justify-center">
        <div className="w-full max-w-md space-y-4 anim-in">
          <Card className="p-5 sm:p-6">
            <div className="flex items-center gap-1 p-1 rounded-2xl bg-white/[0.04] border border-white/10 mb-5 overflow-x-auto">
              {tabBtn('login', 'دخول', 'Sign in')}
              {tabBtn('signup', 'حساب جديد', 'Sign up')}
              {mode === 'verify' && tabBtn('verify', 'تأكيد البريد', 'Verify')}
            </div>

            {mode === 'login' && (
              <form onSubmit={submit} className="space-y-4">
                <div>
                  <label className="label" htmlFor="login-email">{t('البريد الإلكتروني', 'Email')}</label>
                  <input id="login-email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <label className="label" htmlFor="login-pass">{t('كلمة المرور', 'Password')}</label>
                    <button type="button" onClick={() => { setMode('forgot'); setError(''); setInfo(''); }} className="text-xs font-semibold text-brand-300 hover:text-brand-200">
                      {t('نسيت كلمة المرور؟', 'Forgot password?')}
                    </button>
                  </div>
                  <input id="login-pass" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                </div>
                {info && <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2.5 text-sm text-emerald-100">{info}</div>}
                <ErrorNote>{error}</ErrorNote>
                <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy === 'form'} icon="arrow">
                  {t('دخول', 'Sign in')}
                </Button>
                <div className="flex items-center gap-3 pt-1">
                  <span className="h-px flex-1 bg-white/10" />
                  <span className="text-[11px] text-slate-500">{t('أو تابع عبر', 'Or continue with')}</span>
                  <span className="h-px flex-1 bg-white/10" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button type="button" onClick={() => void oauth('google')} icon="globe" className="w-full">Google</Button>
                  <Button type="button" onClick={() => void oauth('x')} icon="sparkles" className="w-full">X</Button>
                </div>
              </form>
            )}

            {mode === 'signup' && (
              <form onSubmit={submitSignup} className="space-y-4">
                <div>
                  <label className="label" htmlFor="su-name">{t('الاسم الكامل', 'Full name')}</label>
                  <input id="su-name" className="input" value={name} onChange={(e) => setName(e.target.value)} minLength={2} required autoComplete="name" />
                </div>
                <div>
                  <label className="label" htmlFor="su-email">{t('البريد الإلكتروني', 'Email')}</label>
                  <input id="su-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
                </div>
                <div>
                  <label className="label" htmlFor="su-pass">{t('كلمة المرور (8 أحرف على الأقل)', 'Password (min. 8 characters)')}</label>
                  <input id="su-pass" className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required autoComplete="new-password" />
                </div>
                <div>
                  <span className="label">{t('نوع الحساب', 'Account type')}</span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['SUBSCRIBER', 'CREATOR'] as const).map((r) => (
                      <button key={r} type="button" onClick={() => setSignupRole(r)} className={`h-11 rounded-xl border text-sm font-bold transition ${signupRole === r ? 'border-brand-400/60 bg-brand-500/20 text-white' : 'border-white/10 bg-white/[0.03] text-slate-300'}`}>
                        {r === 'SUBSCRIBER' ? t('مشترك', 'Subscriber') : t('مبدع محتوى', 'Creator')}
                      </button>
                    ))}
                  </div>
                </div>
                <ErrorNote>{error}</ErrorNote>
                <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy === 'form'} icon="sparkles">
                  {t('إنشاء الحساب', 'Create account')}
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button type="button" onClick={() => void oauth('google')} icon="globe" className="w-full">Google</Button>
                  <Button type="button" onClick={() => void oauth('x')} icon="sparkles" className="w-full">X</Button>
                </div>
              </form>
            )}

            {mode === 'verify' && (
              <div className="space-y-4">
                {info && <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2.5 text-sm text-emerald-100">{info}</div>}
                {devCode && (
                  <div className="rounded-xl border border-gold-400/30 bg-gold-500/10 px-3 py-2.5 text-sm text-gold-100">
                    {t('رمز التجربة (يظهر في وضع التطوير فقط):', 'Dev code (development only):')} <b dir="ltr">{devCode}</b>
                  </div>
                )}
                <div>
                  <label className="label" htmlFor="otp">{t('رمز التحقق (6 أرقام)', 'Verification code (6 digits)')}</label>
                  <input id="otp" className="input text-center tracking-[0.4em] num" inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} placeholder="••••••" />
                </div>
                <ErrorNote>{error}</ErrorNote>
                <Button type="button" variant="primary" size="lg" className="w-full" loading={busy === 'verify'} icon="check" onClick={() => void confirmVerify()}>
                  {t('تأكيد البريد', 'Verify email')}
                </Button>
                <Button type="button" variant="ghost" className="w-full" loading={busy === 'resend'} icon="mail" onClick={() => void resend()}>
                  {t('إعادة إرسال الرمز', 'Resend code')}
                </Button>
                <button type="button" onClick={() => { setMode('login'); setError(''); setInfo(''); }} className="text-xs text-slate-400 hover:text-slate-200 w-full text-center">
                  {t('العودة لتسجيل الدخول', 'Back to sign in')}
                </button>
              </div>
            )}

            {mode === 'forgot' && (
              <form onSubmit={forgot} className="space-y-4">
                <p className="text-sm text-slate-300 leading-relaxed">
                  {t('أدخل بريدك المؤكد وسنرسل رابط إعادة التعيين. الحسابات غير المؤكدة لا تستطيع إعادة تعيين كلمة المرور.', 'Enter your verified email and we will send a reset link. Unverified accounts cannot reset passwords.')}
                </p>
                <div>
                  <label className="label" htmlFor="fg-email">{t('البريد الإلكتروني', 'Email')}</label>
                  <input id="fg-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
                </div>
                {info && (
                  <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2.5 text-sm text-emerald-100 space-y-2">
                    <div>{info}</div>
                    {token && (
                      <button type="button" onClick={() => { setMode('reset'); setInfo(''); }} className="btn btn-ghost btn-sm">
                        {t('فتح صفحة إعادة التعيين (وضع التطوير)', 'Open reset page (development)')}
                      </button>
                    )}
                  </div>
                )}
                <ErrorNote>{error}</ErrorNote>
                <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy === 'form'} icon="mail">
                  {t('إرسال رابط إعادة التعيين', 'Send reset link')}
                </Button>
                <button type="button" onClick={() => { setMode('login'); setError(''); setInfo(''); }} className="text-xs text-slate-400 hover:text-slate-200 w-full text-center">
                  {t('العودة لتسجيل الدخول', 'Back to sign in')}
                </button>
              </form>
            )}

            {mode === 'reset' && (
              <form onSubmit={reset} className="space-y-4">
                <div>
                  <label className="label" htmlFor="rs-token">{t('رمز إعادة التعيين', 'Reset token')}</label>
                  <input id="rs-token" className="input" dir="ltr" value={token} onChange={(e) => setToken(e.target.value)} required />
                </div>
                <div>
                  <label className="label" htmlFor="rs-pass">{t('كلمة المرور الجديدة (8 أحرف على الأقل)', 'New password (min. 8 characters)')}</label>
                  <input id="rs-pass" className="input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={8} required autoComplete="new-password" />
                </div>
                <ErrorNote>{error}</ErrorNote>
                <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy === 'form'} icon="lock">
                  {t('تعيين كلمة المرور', 'Set password')}
                </Button>
              </form>
            )}
          </Card>

          {mode === 'login' && (
            <Card className="p-4 sm:p-5">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <div className="text-sm font-bold text-white">{t('حسابات تجريبية', 'Demo accounts')}</div>
                  <div className="text-xs text-slate-400">{t('كلمة المرور للجميع: demo1234', 'Password for all: demo1234')}</div>
                </div>
                <Icon name="users" className="w-5 h-5 text-brand-300" />
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                {DEMO_ACCOUNTS.map((a) => (
                  <button
                    key={a.email}
                    type="button"
                    onClick={() => void quickLogin(a.email)}
                    disabled={busy !== null}
                    className="flex items-center gap-2.5 p-2.5 rounded-xl border border-white/8 bg-white/[0.03] hover:border-brand-400/40 hover:bg-brand-500/10 transition text-start disabled:opacity-50"
                  >
                    <Avatar name={a.name} hue={a.hue} size={34} />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-bold text-slate-100 truncate">{roleLabel(a.role, lang)}</span>
                      <span dir="ltr" className="block text-[11px] text-slate-400 truncate">{a.email}</span>
                    </span>
                    {busy === a.email && <span className="spinner w-4 h-4 ms-auto" />}
                  </button>
                ))}
              </div>
            </Card>
          )}
        </div>
      </section>
    </div>
  );
}
