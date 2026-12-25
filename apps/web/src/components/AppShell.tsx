import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { MAX_BOTTOM_TABS, shellLayoutFor, type ShellLayout } from '../lib/layout';
import { roleChipClass, roleLabel } from '../lib/labels';
import { Avatar, Icon, IconButton, type IconName } from './ui';
import { ShohraLogo } from './Logo';

interface NavItem {
  to: string;
  ar: string;
  en: string;
  icon: IconName;
  group: 'home' | 'admin' | 'discover';
  perm?: string;
  end?: boolean;
  primary?: boolean;
  bottomTab?: boolean;
  adminOnly?: boolean;
}

// Exactly three core pages. Sub-sections live inside Control and Hub as tabs/drawers.
const ALL_ITEMS: NavItem[] = [
  { to: '/', ar: 'الرئيسية', en: 'Home', icon: 'home', group: 'home', end: true, bottomTab: true },
  { to: '/hub', ar: 'المركز', en: 'Hub', icon: 'live', group: 'home', bottomTab: true },
  { to: '/control', ar: 'لوحة التحكم', en: 'Control', icon: 'dashboard', group: 'home', perm: 'any.control', bottomTab: true },
];

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return <ShohraLogo compact={compact} />;
}

function LangButton() {
  const { lang, toggle, t } = useI18n();
  return (
    <button type="button" onClick={toggle} className="icon-btn !w-auto px-3 gap-1.5 text-xs font-bold" aria-label={t('تغيير اللغة', 'Switch language')} title={t('تغيير اللغة', 'Switch language')}>
      <Icon name="globe" className="w-4 h-4" />
      <span>{lang === 'ar' ? 'EN' : 'ع'}</span>
    </button>
  );
}

function useViewportWidth(): number {
  const [w, setW] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth));
  useEffect(() => {
    const onResize = () => setW(window.innerWidth);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);
  return w;
}

// ---------------------------------------------------------------------------
// Command palette (desktop) / quick search
// ---------------------------------------------------------------------------
interface Command {
  id: string;
  label: string;
  hint?: string;
  icon: IconName;
  group: string;
  run: () => void;
}

function CommandPalette({ open, onClose, items, layout, onToggleSidebar, onToggleLang, onLogout }: { open: boolean; onClose: () => void; items: NavItem[]; layout: ShellLayout; onToggleSidebar: () => void; onToggleLang: () => void; onLogout: () => void }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const commands = useMemo<Command[]>(() => {
    const nav: Command[] = items.map((it) => ({
      id: `nav:${it.to}`,
      label: lang === 'ar' ? it.ar : it.en,
      hint: it.to,
      icon: it.icon,
      group: t('انتقل إلى', 'Go to'),
      run: () => {
        navigate(it.to);
        onClose();
      },
    }));
    const actions: Command[] = [
      { id: 'act:lang', label: t('تبديل اللغة (عربي / English)', 'Switch language (Arabic / English)'), icon: 'globe', group: t('إجراءات', 'Actions'), run: () => { onToggleLang(); onClose(); } },
      ...(layout.showSidebar
        ? [{ id: 'act:sidebar', label: t('طي / فتح القائمة الجانبية', 'Collapse / expand sidebar'), hint: '[', icon: 'menu' as IconName, group: t('إجراءات', 'Actions'), run: () => { onToggleSidebar(); onClose(); } }]
        : []),
      { id: 'act:logout', label: t('تسجيل الخروج', 'Sign out'), icon: 'logout', group: t('إجراءات', 'Actions'), run: () => { onLogout(); onClose(); } },
    ];
    return [...nav, ...actions];
  }, [items, lang, layout.showSidebar, navigate, onClose, onToggleLang, onToggleSidebar, onLogout, t]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return commands;
    return commands.filter((c) => c.label.toLowerCase().includes(s) || (c.hint ?? '').toLowerCase().includes(s) || c.id.toLowerCase().includes(s));
  }, [commands, q]);

  useEffect(() => {
    if (open) {
      setQ('');
      setIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  useEffect(() => {
    setIdx(0);
  }, [q]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      filtered[idx]?.run();
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  let lastGroup = '';
  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center px-3 pt-[10vh]" role="dialog" aria-modal="true" aria-label={t('لوحة الأوامر', 'Command palette')}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl card anim-panel overflow-hidden" onKeyDown={onKeyDown}>
        <div className="flex items-center gap-2 px-4 border-b border-white/8">
          <Icon name="search" className="w-4 h-4 text-slate-400" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('ابحث عن صفحة أو إجراء…', 'Search pages and actions…')}
            className="flex-1 bg-transparent outline-none py-3.5 text-[15px] text-white placeholder:text-slate-500"
            aria-label={t('بحث', 'Search')}
          />
          <kbd className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded-md bg-white/10 text-slate-300">ESC</kbd>
        </div>
        <div className="max-h-[52vh] overflow-y-auto scroll-thin p-2">
          {filtered.length === 0 && <div className="px-3 py-6 text-center text-sm text-slate-400">{t('لا نتائج', 'No results')}</div>}
          {filtered.map((c, i) => {
            const header = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {header && <div className="px-3 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">{header}</div>}
                <button
                  type="button"
                  onMouseEnter={() => setIdx(i)}
                  onClick={c.run}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-start transition ${i === idx ? 'bg-brand-500/20 text-white' : 'text-slate-200 hover:bg-white/5'}`}
                >
                  <Icon name={c.icon} className="w-4 h-4 text-brand-300 shrink-0" />
                  <span className="flex-1 truncate">{c.label}</span>
                  {c.hint && <span dir="ltr" className="text-[11px] text-slate-500 truncate max-w-[40%]">{c.hint}</span>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="hidden sm:flex items-center gap-4 px-4 py-2.5 border-t border-white/8 text-[11px] text-slate-400">
          <span>↑↓ {t('تنقل', 'navigate')}</span>
          <span>↵ {t('فتح', 'open')}</span>
          <span>[ {t('القائمة الجانبية', 'sidebar')}</span>
          <span className="ms-auto">⌘K / Ctrl K</span>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------
export function AppShell() {
  const { user, has, logout } = useAuth();
  const { t, lang, toggle: toggleLang } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const width = useViewportWidth();
  const layout = useMemo(() => shellLayoutFor(width), [width]);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('shohra_sidebar') === 'collapsed';
    } catch {
      return false;
    }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const items = useMemo(() => {
    if (!user) return [];
    const admin = has('dashboard.admin');
    const isAdminRole = ['SUPER_ADMIN', 'ADMIN', 'MODERATOR', 'FINANCE_OPS'].includes(user.role);
    void admin;
    void isAdminRole;
    return ALL_ITEMS.filter((it) => {
      if (it.perm === 'any.control') return has('dashboard.admin') || has('creator.studio');
      if (it.perm && !has(it.perm)) return false;
      return true;
    });
  }, [user, has]);

  const primary = items.find((i) => i.to === '/hub');

  const bottomTabs = useMemo(() => {
    const tabs: Array<NavItem | { more: true }> = [];
    if (primary) tabs.push(primary);
    for (const it of items) {
      if (tabs.length >= MAX_BOTTOM_TABS - 1) break;
      if (!it.bottomTab || it.to === primary?.to) continue;
      tabs.push(it);
    }
    tabs.push({ more: true });
    return tabs;
  }, [items, primary]);

  const pageTitle = useMemo(() => {
    const sorted = [...items].sort((a, b) => b.to.length - a.to.length);
    const hit = sorted.find((it) => (it.end ? location.pathname === it.to : location.pathname === it.to || location.pathname.startsWith(it.to + '/')));
    if (hit) return lang === 'ar' ? hit.ar : hit.en;
    if (location.pathname.startsWith('/watch')) return t('مشاهدة', 'Watch');
    if (location.pathname.startsWith('/live/')) return t('غرفة البث', 'Live room');
    if (location.pathname.startsWith('/admin') || location.pathname.startsWith('/studio')) return t('لوحة التحكم', 'Control');
    if (location.pathname.startsWith('/discover') || location.pathname.startsWith('/library')) return t('المركز', 'Hub');
    return t('شهرة', 'Shohra');
  }, [items, location.pathname, lang, t]);

  const toggleSidebar = useCallback(() => {
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem('shohra_sidebar', next ? 'collapsed' : 'expanded');
      } catch {
        /* noop */
      }
      return next;
    });
  }, []);

  // Close overlays on route change.
  useEffect(() => {
    setDrawerOpen(false);
    setPaletteOpen(false);
  }, [location.pathname]);

  // Desktop keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((p) => !p);
        return;
      }
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setDrawerOpen(false);
        return;
      }
      if (e.key === '[' && !isTypingTarget(e.target) && !paletteOpen && !drawerOpen && layout.showSidebar) {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layout.showSidebar, paletteOpen, drawerOpen, toggleSidebar]);

  const onLogout = useCallback(() => {
    void logout().then(() => navigate('/login', { replace: true }));
  }, [logout, navigate]);

  if (!user) return null;

  const sidebarWidth = collapsed ? 78 : 264;
  const groups: Array<{ id: NavItem['group']; label: string }> = [
    { id: 'home', label: t('الصفحات الرئيسية', 'Main pages') },
  ];

  const navLinkCls = (active: boolean) =>
    `group flex items-center gap-3 rounded-xl text-sm font-semibold transition-colors ${
      collapsed ? 'justify-center px-0 h-11' : 'px-3 h-11'
    } ${active ? 'bg-gradient-to-l from-brand-500/25 to-brand-500/5 text-white border border-brand-400/25' : 'text-slate-300 hover:text-white hover:bg-white/5 border border-transparent'}`;

  return (
    <div className="min-h-dvh flex" data-nav={layout.navMode} data-breakpoint={layout.breakpoint}>
      {/* ---------------- Sidebar (laptops & desktops) ---------------- */}
      {layout.showSidebar && (
        <aside
          className="hidden lg:flex flex-col shrink-0 sticky top-0 h-dvh nav-blur border-e border-white/8 z-30"
          style={{ width: sidebarWidth, transition: 'width 0.22s ease' }}
          aria-label={t('التنقل الرئيسي', 'Main navigation')}
        >
          <div className={`flex items-center h-16 px-4 border-b border-white/8 ${collapsed ? 'justify-center' : 'justify-between'}`}>
            <Brand compact={collapsed} />
            {!collapsed && <IconButton icon="chevron" label={t('طي القائمة', 'Collapse sidebar')} onClick={toggleSidebar} className={`!w-8 !h-8 ${lang === 'ar' ? '' : 'rotate-180'}`} />}
          </div>
          <nav className="flex-1 overflow-y-auto scroll-thin px-3 py-4 space-y-5">
            {groups.map((g) => {
              const groupItems = items.filter((it) => it.group === g.id);
              if (groupItems.length === 0) return null;
              return (
                <div key={g.id}>
                  {!collapsed && <div className="px-3 mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-slate-500">{g.label}</div>}
                  <div className="space-y-1">
                    {groupItems.map((it) => (
                      <NavLink key={it.to} to={it.to} end={it.end} title={lang === 'ar' ? it.ar : it.en} className={({ isActive }) => navLinkCls(isActive)}>
                        {({ isActive }) => (
                          <>
                            <Icon name={it.icon} className={`w-[18px] h-[18px] shrink-0 ${isActive ? 'text-brand-300' : ''}`} />
                            {!collapsed && <span className="truncate">{lang === 'ar' ? it.ar : it.en}</span>}
                          </>
                        )}
                      </NavLink>
                    ))}
                  </div>
                </div>
              );
            })}
          </nav>
          <div className="p-3 border-t border-white/8">
            {collapsed ? (
              <div className="flex flex-col items-center gap-2">
                <Avatar name={user.name} hue={user.hue} size={36} />
                <IconButton icon="logout" label={t('تسجيل الخروج', 'Sign out')} onClick={onLogout} className="!w-9 !h-9" />
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <Avatar name={user.name} hue={user.hue} size={38} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-white truncate">{user.name}</div>
                  <div className="mt-0.5">
                    <span className={`chip !py-0.5 !text-[10.5px] ${roleChipClass(user.role)}`}>{roleLabel(user.role, lang)}</span>
                  </div>
                </div>
                <IconButton icon="logout" label={t('تسجيل الخروج', 'Sign out')} onClick={onLogout} className="!w-9 !h-9" />
              </div>
            )}
          </div>
        </aside>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        {/* ---------------- Top command bar (desktop) ---------------- */}
        {layout.showCommandBar ? (
          <header className="sticky top-0 z-20 nav-blur border-b border-white/8">
            <div className="flex items-center gap-3 h-16 px-6 xl:px-8" style={{ maxWidth: layout.containerMaxPx ?? undefined, marginInline: 'auto' }}>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-300/80">
                  {t('شهرة · مركز التحكم', 'Shohra · Control center')}
                </div>
                <h1 className="text-[17px] font-bold text-white leading-tight truncate">{pageTitle}</h1>
              </div>
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="ms-auto hidden md:flex items-center gap-2 w-64 lg:w-72 h-10 px-3.5 rounded-xl bg-white/[0.04] border border-white/10 text-sm text-slate-400 hover:border-brand-400/40 hover:text-slate-200 transition"
                aria-label={t('فتح لوحة الأوامر', 'Open command palette')}
              >
                <Icon name="search" className="w-4 h-4" />
                <span className="flex-1 text-start truncate">{t('ابحث أو انتقل…', 'Search or jump to…')}</span>
                <kbd className="text-[10px] px-1.5 py-0.5 rounded-md bg-white/10 text-slate-300">⌘K</kbd>
              </button>
              <div className="ms-auto md:ms-0 flex items-center gap-2">
                <LangButton />
                <Link to="/library" className="tap hidden sm:inline-flex" aria-label={t('ملفي', 'My account')}>
                  <Avatar name={user.name} hue={user.hue} size={38} />
                </Link>
              </div>
            </div>
          </header>
        ) : (
          /* ---------------- Mobile / tablet top bar ---------------- */
          <header className="sticky top-0 z-20 nav-blur border-b border-white/8 safe-top">
            <div className="flex items-center gap-2 h-14 px-4">
              <IconButton icon="menu" label={t('فتح القائمة', 'Open menu')} onClick={() => setDrawerOpen(true)} />
              <Brand />
              <div className="ms-auto flex items-center gap-2">
                <LangButton />
                <Link to="/library" className="tap" aria-label={t('ملفي', 'My account')}>
                  <Avatar name={user.name} hue={user.hue} size={34} />
                </Link>
              </div>
            </div>
          </header>
        )}

        {/* ---------------- Page container ---------------- */}
        <main
          className="flex-1 w-full mx-auto"
          style={{
            maxWidth: layout.containerMaxPx ?? undefined,
            paddingInline: layout.gutterPx,
            paddingTop: layout.showCommandBar ? 24 : 16,
            paddingBottom: layout.showBottomTabs ? 'calc(env(safe-area-inset-bottom, 0px) + 104px)' : 40,
          }}
        >
          <Outlet context={{ layout }} />
        </main>
      </div>

      {/* ---------------- Bottom tab bar (phones & tablets) ---------------- */}
      {layout.showBottomTabs && (
        <nav className="fixed inset-x-0 bottom-0 z-40 nav-blur border-t border-white/10 safe-bottom safe-x" aria-label={t('التنقل السريع', 'Quick navigation')}>
          <div className="grid grid-cols-5 max-w-xl mx-auto items-stretch">
            {bottomTabs.map((tab, i) => {
              if ('more' in tab) {
                return (
                  <button key={`more-${i}`} type="button" onClick={() => setDrawerOpen(true)} className="flex flex-col items-center justify-center gap-0.5 py-2 min-h-[58px] text-slate-400 active:text-white" aria-label={t('المزيد', 'More')}>
                    <Icon name="menu" className="w-[22px] h-[22px]" />
                    <span className="text-[10.5px] font-semibold">{t('المزيد', 'More')}</span>
                  </button>
                );
              }
              return (
                <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `relative flex flex-col items-center justify-center gap-0.5 py-2 min-h-[58px] ${isActive ? 'text-brand-300' : 'text-slate-400 active:text-white'}`}>
                  {({ isActive }) => (
                    <>
                      {isActive && <span className="absolute top-0 inset-x-5 h-0.5 rounded-full bg-brand-400" />}
                      <Icon name={tab.icon} className="w-[22px] h-[22px]" />
                      <span className="text-[10.5px] font-semibold leading-tight truncate max-w-[76px]">{lang === 'ar' ? tab.ar : tab.en}</span>
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
          {bottomTabs.length < 5 && <div className="h-0" />}
        </nav>
      )}

      {/* ---------------- Slide-over drawer (phones & tablets) ---------------- */}
      {drawerOpen && (
        <div className="fixed inset-0 z-[60] lg:hidden" role="dialog" aria-modal="true" aria-label={t('القائمة', 'Menu')}>
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setDrawerOpen(false)} />
          <aside
            className="absolute inset-y-0 start-0 w-[86vw] max-w-[340px] nav-blur border-e border-white/10 flex flex-col anim-drawer"
            style={{ '--drawer-from': lang === 'ar' ? '100%' : '-100%' } as React.CSSProperties}
          >
            <div className="flex items-center justify-between px-4 h-16 border-b border-white/8 safe-top">
              <Brand />
              <IconButton icon="x" label={t('إغلاق', 'Close')} onClick={() => setDrawerOpen(false)} />
            </div>
            <div className="px-4 py-4 border-b border-white/8 flex items-center gap-3">
              <Avatar name={user.name} hue={user.hue} size={44} />
              <div className="min-w-0 flex-1">
                <div className="font-bold text-white truncate">{user.name}</div>
                <div className="text-xs text-slate-400 truncate">{user.email}</div>
                <span className={`chip !py-0.5 !text-[10.5px] mt-1 ${roleChipClass(user.role)}`}>{roleLabel(user.role, lang)}</span>
              </div>
            </div>
            <nav className="flex-1 overflow-y-auto scroll-thin px-3 py-4 space-y-5">
              {groups.map((g) => {
                const groupItems = items.filter((it) => it.group === g.id);
                if (groupItems.length === 0) return null;
                return (
                  <div key={g.id}>
                    <div className="px-3 mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-slate-500">{g.label}</div>
                    <div className="space-y-1">
                      {groupItems.map((it) => (
                        <NavLink key={it.to} to={it.to} end={it.end} onClick={() => setDrawerOpen(false)} className={({ isActive }) => navLinkCls(isActive)}>
                          {({ isActive }) => (
                            <>
                              <Icon name={it.icon} className={`w-[18px] h-[18px] shrink-0 ${isActive ? 'text-brand-300' : ''}`} />
                              <span className="truncate">{lang === 'ar' ? it.ar : it.en}</span>
                            </>
                          )}
                        </NavLink>
                      ))}
                    </div>
                  </div>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/8 safe-bottom flex items-center gap-2">
              <LangButton />
              <button type="button" className="btn btn-danger flex-1" onClick={onLogout}>
                <Icon name="logout" className="w-4 h-4" />
                {t('تسجيل الخروج', 'Sign out')}
              </button>
            </div>
          </aside>
        </div>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        items={items}
        layout={layout}
        onToggleSidebar={toggleSidebar}
        onToggleLang={toggleLang}
        onLogout={onLogout}
      />
    </div>
  );
}
