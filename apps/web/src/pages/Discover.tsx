import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { compact, duration, hueGradient, money } from '../lib/format';
import { accessLabel } from '../lib/labels';
import { Avatar, Button, Card, EmptyState, ErrorNote, Icon, SectionHeader, Skeleton, Tabs, useToast } from '../components/ui';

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
  access: string;
  priceCents: number | null;
  status: string;
  durationSec: number;
  hue: number;
  views: number;
  entitled: boolean;
  requires: string | null;
}

type Filter = 'all' | 'free' | 'subscribers' | 'ppv';

export function Discover() {
  const { t, lang } = useI18n();
  const { has, user } = useAuth();
  const toast = useToast();
  const [creators, setCreators] = useState<Creator[]>([]);
  const [media, setMedia] = useState<MediaCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [creatorFilter, setCreatorFilter] = useState('');
  const [subBusy, setSubBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, m] = await Promise.all([
        api<{ creators: Creator[] }>('/api/creators'),
        api<{ media: MediaCard[] }>('/api/media'),
      ]);
      setCreators(c.creators);
      setMedia(m.media);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل المحتوى', 'Could not load content'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    return media.filter((m) => {
      if (filter !== 'all' && m.access !== filter) return false;
      if (creatorFilter && m.creatorId !== creatorFilter) return false;
      if (s && !(`${m.title} ${m.description} ${m.creatorName} ${m.creatorHandle}`.toLowerCase().includes(s))) return false;
      return true;
    });
  }, [media, q, filter, creatorFilter]);

  const subscribe = async (c: Creator) => {
    if (!has('payments.create')) {
      toast.push('err', t('سجّل الدخول كمشترك للاشتراك.', 'Sign in as a subscriber to subscribe.'));
      return;
    }
    setSubBusy(c.id);
    try {
      await api('/api/checkout/subscription', { method: 'POST', body: { creatorId: c.id, rail: 'card' } });
      toast.push('ok', t(`تم الاشتراك في ${c.name}`, `Subscribed to ${c.name}`));
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الاشتراك', 'Subscription failed'));
    } finally {
      setSubBusy('');
    }
  };

  return (
    <div className="space-y-5 anim-in">
      <SectionHeader
        icon="home"
        title={t('استكشف المبدعين', 'Discover creators')}
        sub={t('اشترك، افتح المحتوى المدفوع، وشاهد البث المباشر.', 'Subscribe, unlock paid content and watch live streams.')}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      {/* Creators strip */}
      <div className="no-scrollbar overflow-x-auto -mx-1 px-1 pb-1">
        <div className="flex gap-3 w-max">
          {loading && creators.length === 0
            ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 w-64 rounded-3xl" />)
            : creators.map((c) => (
              <Card key={c.id} className="p-4 w-64 sm:w-72 shrink-0 flex flex-col gap-2">
                <div className="flex items-center gap-3">
                  <Avatar name={c.name} hue={c.hue} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-white truncate">{c.name}</div>
                    <div className="text-xs text-slate-400 truncate">@{c.handle}</div>
                  </div>
                  {c.isLive && c.liveRoomId && (
                    <Link to={`/live/${c.liveRoomId}`} className="chip chip-rose !py-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />
                      {t('مباشر', 'LIVE')}
                    </Link>
                  )}
                </div>
                <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed min-h-[2.2em]">{c.bio || t('مبدع على شهرة', 'Creator on Shohra')}</p>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span>{c.activeSubscribers} {t('مشترك', 'subs')}</span>
                  <span>·</span>
                  <span>{c.mediaCount} {t('محتوى', 'media')}</span>
                </div>
                <div className="flex items-center gap-2 mt-auto">
                  <Button
                    size="sm"
                    variant="primary"
                    icon="heart"
                    className="flex-1"
                    loading={subBusy === c.id}
                    disabled={!user || user.role === 'CREATOR' && user.id === c.id}
                    onClick={() => void subscribe(c)}
                  >
                    {t('اشترك', 'Subscribe')} · {money(c.subPriceCents)}/{t('شهر', 'mo')}
                  </Button>
                  <button type="button" className="icon-btn !w-8 !h-8" aria-label={t('اعرض محتوى المبدع', 'Filter by creator')} onClick={() => { setCreatorFilter(creatorFilter === c.id ? '' : c.id); setFilter('all'); }}>
                    <Icon name="film" className="w-4 h-4" />
                  </button>
                </div>
              </Card>
            ))}
        </div>
      </div>

      <Card className="p-3 flex flex-col md:flex-row gap-2 md:items-center">
        <div className="relative flex-1">
          <Icon name="search" className="w-4 h-4 absolute top-1/2 -translate-y-1/2 start-3 text-slate-500" />
          <input className="input ps-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('ابحث عن فيديو أو مبدع…', 'Search videos or creators…')} aria-label={t('بحث', 'Search')} />
        </div>
        <Tabs
          tabs={[
            { id: 'all' as Filter, label: t('الكل', 'All') },
            { id: 'free' as Filter, label: t('مجاني', 'Free') },
            { id: 'subscribers' as Filter, label: t('للمشتركين', 'Subscribers') },
            { id: 'ppv' as Filter, label: t('مدفوع', 'PPV') },
          ]}
          value={filter}
          onChange={setFilter}
        />
        {creatorFilter && (
          <Button size="sm" icon="x" onClick={() => setCreatorFilter('')}>{t('كل المبدعين', 'All creators')}</Button>
        )}
      </Card>

      {loading && media.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-64 w-full rounded-3xl" />)}
        </div>
      ) : visible.length === 0 ? (
        <Card><EmptyState icon="film" title={t('لا نتائج', 'Nothing found')} hint={t('جرّب بحثاً آخر أو غيّر الفلتر.', 'Try another search or filter.')} /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visible.map((m) => (
            <Link key={m.id} to={`/watch/${m.id}`} className="card card-hover overflow-hidden flex flex-col tap">
              <div className="relative aspect-video" style={{ background: hueGradient(m.hue) }}>
                <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at 30% 30%, rgba(255,255,255,0.22), transparent 55%), radial-gradient(circle at 75% 75%, rgba(0,0,0,0.45), transparent 60%)' }} />
                <span className="chip absolute top-3 start-3 !bg-black/45 backdrop-blur text-white border-white/15">{accessLabel(m.access, lang)}</span>
                {!m.entitled && m.access !== 'free' && (
                  <span className="absolute top-3 end-3 w-8 h-8 rounded-full bg-black/45 backdrop-blur grid place-items-center text-white">
                    <Icon name="lock" className="w-4 h-4" />
                  </span>
                )}
                <span className="absolute bottom-3 end-3 text-[11px] font-semibold text-white/90 bg-black/50 rounded-md px-1.5 py-0.5 num">{duration(m.durationSec)}</span>
                {m.access === 'ppv' && m.priceCents !== null && (
                  <span className="absolute bottom-3 start-3 chip chip-gold !bg-black/50">{money(m.priceCents)}</span>
                )}
              </div>
              <div className="p-3.5 flex flex-col gap-1.5 flex-1">
                <h3 className="font-bold text-white text-sm leading-snug line-clamp-2">{m.title}</h3>
                <div className="flex items-center gap-2 mt-auto">
                  <Avatar name={m.creatorName} hue={m.creatorHue} size={24} />
                  <span className="text-xs text-slate-400 truncate">{m.creatorName}</span>
                  <span className="text-[11px] text-slate-500 ms-auto inline-flex items-center gap-1"><Icon name="eye" className="w-3.5 h-3.5" />{compact(m.views)}</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
