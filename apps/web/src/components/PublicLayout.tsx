import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { SUPPORT_EMAIL, SUPPORT_WHATSAPP } from '../lib/support';
import { Icon } from './ui';
import { ShohraLogo } from './Logo';

function PublicBrand() {
  return <ShohraLogo />;
}

const NAV: Array<{ to: string; ar: string; en: string; end?: boolean }> = [
  { to: '/', ar: 'الرئيسية', en: 'Home', end: true },
  { to: '/hub', ar: 'المركز', en: 'Hub' },
  { to: '/support', ar: 'مركز الدعم', en: 'Support' },
  { to: '/content-policy', ar: 'سياسة المحتوى', en: 'Content policy' },
  { to: '/terms', ar: 'الشروط', en: 'Terms' },
];

function PublicFooter() {
  const { t } = useI18n();
  return (
    <footer className="border-t border-white/8 mt-16">
      <div className="max-w-6xl mx-auto px-5 py-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4 text-sm">
        <div className="space-y-3">
          <PublicBrand />
          <p className="text-slate-400 leading-relaxed text-[13px]">
            {t('منصة اشتراكات وبث مباشر لصنّاع المحتوى العرب. محتوى مشفّر، مدفوعات متعددة، ودعم على مدار الساعة.', 'A subscription and live streaming platform for creators. Encrypted media, multi-rail payments and round-the-clock support.')}
          </p>
        </div>
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">{t('المنصة', 'Platform')}</div>
          <ul className="space-y-2 text-slate-300">
            <li><Link to="/" className="hover:text-white">{t('الرئيسية', 'Home')}</Link></li>
            <li><Link to="/login" className="hover:text-white">{t('تسجيل الدخول', 'Sign in')}</Link></li>
            <li><Link to="/login" className="hover:text-white">{t('انضم كمبدع', 'Become a creator')}</Link></li>
            <li><Link to="/content-policy" className="hover:text-white">{t('سياسة المحتوى', 'Content policy')}</Link></li>
          </ul>
        </div>
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">{t('الدعم والمساعدة', 'Help & support')}</div>
          <ul className="space-y-2 text-slate-300">
            <li><Link to="/support" className="hover:text-white">{t('مركز الدعم', 'Support center')}</Link></li>
            <li><Link to="/support#faq" className="hover:text-white">{t('الأسئلة الشائعة', 'FAQ')}</Link></li>
            <li><Link to="/support#contact" className="hover:text-white">{t('اتصل بنا', 'Contact us')}</Link></li>
            <li><a href={`mailto:${SUPPORT_EMAIL}`} dir="ltr" className="hover:text-white">{SUPPORT_EMAIL}</a></li>
          </ul>
        </div>
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">{t('قانوني', 'Legal')}</div>
          <ul className="space-y-2 text-slate-300">
            <li><Link to="/terms" className="hover:text-white">{t('شروط الاستخدام', 'Terms of service')}</Link></li>
            <li><Link to="/privacy" className="hover:text-white">{t('سياسة الخصوصية', 'Privacy policy')}</Link></li>
            <li><Link to="/content-policy" className="hover:text-white">{t('الملكية الفكرية', 'Intellectual property')}</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/8">
        <div className="max-w-6xl mx-auto px-5 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[12px] text-slate-500">
          <span>© {new Date().getFullYear()} {t('شهرة. جميع الحقوق محفوظة.', 'Shohra. All rights reserved.')}</span>
          <a href={SUPPORT_WHATSAPP} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-slate-300">
            <Icon name="message" className="w-3.5 h-3.5" />
            {t('دعم واتساب', 'WhatsApp support')}
          </a>
        </div>
      </div>
    </footer>
  );
}

export function PublicLayout() {
  const { t, lang, toggle } = useI18n();
  const { user } = useAuth();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
    if (location.hash) {
      const id = location.hash.slice(1);
      window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    } else {
      window.scrollTo({ top: 0 });
    }
  }, [location.pathname, location.hash]);

  return (
    <div className="min-h-dvh flex flex-col">
      <header className="sticky top-0 z-40 nav-blur border-b border-white/8 safe-top">
        <div className="max-w-6xl mx-auto px-4 sm:px-5 h-16 flex items-center gap-3">
          <PublicBrand />
          <nav className="hidden lg:flex items-center gap-1 ms-6" aria-label={t('التنقل', 'Navigation')}>
            {NAV.map((it) => (
              <NavLink
                key={it.to}
                to={it.to}
                end={it.end}
                className={({ isActive }) => `px-3 py-2 rounded-xl text-sm font-semibold transition ${isActive ? 'text-white bg-white/8' : 'text-slate-300 hover:text-white hover:bg-white/5'}`}
              >
                {lang === 'ar' ? it.ar : it.en}
              </NavLink>
            ))}
          </nav>
          <div className="ms-auto flex items-center gap-2">
            <button type="button" onClick={toggle} className="icon-btn !w-auto px-3 gap-1.5 text-xs font-bold" aria-label={t('تغيير اللغة', 'Switch language')}>
              <Icon name="globe" className="w-4 h-4" />
              <span>{lang === 'ar' ? 'EN' : 'ع'}</span>
            </button>
            {user ? (
              <Link to="/app" className="btn btn-primary btn-sm tap">{t('لوحة التحكم', 'Dashboard')}</Link>
            ) : (
              <>
                <Link to="/login" className="btn btn-ghost btn-sm tap hidden sm:inline-flex">{t('دخول', 'Sign in')}</Link>
                <Link to="/login" className="btn btn-primary btn-sm tap">{t('ابدأ الآن', 'Get started')}</Link>
              </>
            )}
            <button type="button" className="icon-btn lg:hidden" onClick={() => setMenuOpen((v) => !v)} aria-label={t('القائمة', 'Menu')} aria-expanded={menuOpen}>
              <Icon name={menuOpen ? 'x' : 'menu'} className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
        {menuOpen && (
          <nav className="lg:hidden border-t border-white/8 px-4 py-3 grid gap-1" aria-label={t('القائمة', 'Menu')}>
            {NAV.map((it) => (
              <NavLink
                key={it.to}
                to={it.to}
                end={it.end}
                className={({ isActive }) => `px-3 py-2.5 rounded-xl text-sm font-semibold ${isActive ? 'text-white bg-white/8' : 'text-slate-300'}`}
              >
                {lang === 'ar' ? it.ar : it.en}
              </NavLink>
            ))}
            {!user && (
              <Link to="/login" className="px-3 py-2.5 rounded-xl text-sm font-semibold text-slate-300">{t('تسجيل الدخول', 'Sign in')}</Link>
            )}
          </nav>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>
      <PublicFooter />
    </div>
  );
}
