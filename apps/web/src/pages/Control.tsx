import { Suspense, lazy, useEffect, useMemo, useState, type ReactElement } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { Spinner, Tabs, type IconName } from '../components/ui';
import { CounterResetPanel, MailRoutesPanel } from './OwnerTools';

const AdminDashboard = lazy(() => import('./AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const AdminUsers = lazy(() => import('./AdminUsers').then((m) => ({ default: m.AdminUsers })));
const AdminReview = lazy(() => import('./AdminReview').then((m) => ({ default: m.AdminReview })));
const AdminFinance = lazy(() => import('./AdminFinance').then((m) => ({ default: m.AdminFinance })));
const AdminLiveOps = lazy(() => import('./AdminLiveOps').then((m) => ({ default: m.AdminLiveOps })));
const AdminTickets = lazy(() => import('./AdminTickets').then((m) => ({ default: m.AdminTickets })));
const AdminFlags = lazy(() => import('./AdminFlags').then((m) => ({ default: m.AdminFlags })));
const AdminSystem = lazy(() => import('./AdminSystem').then((m) => ({ default: m.AdminSystem })));
const AdminAudit = lazy(() => import('./AdminAudit').then((m) => ({ default: m.AdminAudit })));
const CreatorStudio = lazy(() => import('./CreatorStudio').then((m) => ({ default: m.CreatorStudio })));

type SectionId = 'overview' | 'users' | 'review' | 'live' | 'tickets' | 'finance' | 'flags' | 'system' | 'audit' | 'mail' | 'reset' | 'studio';

interface Section {
  id: SectionId;
  ar: string;
  en: string;
  icon: IconName;
  perm: string;
  render: () => ReactElement;
}

/** Unified Control & Dashboard page: admin sections and the creator studio live as tabs here. */
export function Control() {
  const { has, user } = useAuth();
  const { t, lang } = useI18n();
  const [params, setParams] = useSearchParams();

  const sections = useMemo<Section[]>(() => {
    const all: Section[] = [
      { id: 'overview', ar: 'النظرة العامة', en: 'Overview', icon: 'dashboard', perm: 'dashboard.admin', render: () => <AdminDashboard /> },
      { id: 'users', ar: 'المستخدمون والتوثيق', en: 'Users & KYC', icon: 'users', perm: 'users.read', render: () => <AdminUsers /> },
      { id: 'review', ar: 'مراجعة المحتوى', en: 'Review queue', icon: 'shield', perm: 'media.review', render: () => <AdminReview /> },
      { id: 'live', ar: 'عمليات البث', en: 'Live ops', icon: 'tv', perm: 'live.view', render: () => <AdminLiveOps /> },
      { id: 'tickets', ar: 'التذاكر', en: 'Tickets', icon: 'ticket', perm: 'tickets.manage', render: () => <AdminTickets /> },
      { id: 'finance', ar: 'المالية والدفاتر', en: 'Finance & ledger', icon: 'banknote', perm: 'finance.read', render: () => <AdminFinance /> },
      { id: 'flags', ar: 'مفاتيح الميزات', en: 'Feature flags', icon: 'flag', perm: 'flags.manage', render: () => <AdminFlags /> },
      { id: 'system', ar: 'صحة النظام', en: 'System health', icon: 'activity', perm: 'system.read', render: () => <AdminSystem /> },
      { id: 'audit', ar: 'سجل التدقيق', en: 'Audit log', icon: 'scroll', perm: 'audit.read', render: () => <AdminAudit /> },
      { id: 'mail', ar: 'بريد المالك', en: 'Owner mail', icon: 'mail', perm: 'owner.manage', render: () => <MailRoutesPanel /> },
      { id: 'reset', ar: 'تصفير العدادات', en: 'Counter reset', icon: 'refresh', perm: 'owner.manage', render: () => <CounterResetPanel /> },
      { id: 'studio', ar: 'استوديو المبدع', en: 'Creator studio', icon: 'film', perm: 'creator.studio', render: () => <CreatorStudio /> },
    ];
    return all.filter((s) => has(s.perm));
  }, [has]);

  const requested = params.get('tab') as SectionId | null;
  const active = sections.find((s) => s.id === requested) ?? sections[0];
  const [tab, setTab] = useState<SectionId | undefined>(active?.id);

  useEffect(() => {
    if (active && tab !== active.id) setTab(active.id);
  }, [active, tab]);

  if (!user) return null;
  if (sections.length === 0) return <Navigate to="/hub" replace />;

  const current = sections.find((s) => s.id === tab) ?? sections[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">{t('لوحة التحكم', 'Control')}</h1>
          <p className="text-xs text-slate-400 mt-0.5">{t('كل الأدوات في مكان واحد: نظرة عامة، مستخدمون، محتوى، مالية، بث، وإعدادات المالك.', 'Everything in one place: overview, users, content, finance, live and owner settings.')}</p>
        </div>
      </div>
      <Tabs
        tabs={sections.map((s) => ({ id: s.id, label: lang === 'ar' ? s.ar : s.en, icon: s.icon }))}
        value={current.id}
        onChange={(id) => {
          setTab(id);
          setParams(id === sections[0].id ? {} : { tab: id }, { replace: true });
        }}
      />
      <Suspense fallback={<div className="grid place-items-center py-16"><Spinner className="w-8 h-8" /></div>}>
        <div key={current.id} className="anim-in">{current.render()}</div>
      </Suspense>
    </div>
  );
}
