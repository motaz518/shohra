import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { dateTime, timeAgo } from '../lib/format';
import { liveStatusChip } from '../lib/labels';
import { usePolling, useSse } from '../lib/realtime';
import { Avatar, Button, Card, EmptyState, ErrorNote, Modal, SectionHeader, Skeleton, useToast } from '../components/ui';

interface Room {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorHue?: number;
  title: string;
  access: string;
  status: string;
  slowModeSec: number;
  peakViewers: number;
  viewers: number;
  startedAt?: string;
  endedAt?: string;
  killReason?: string;
  killedByName?: string | null;
  recordingMediaId?: string;
  createdAt: string;
}

export function AdminLiveOps() {
  const { t, lang } = useI18n();
  const { has, token } = useAuth();
  const toast = useToast();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<Room | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api<{ rooms: Room[] }>('/api/admin/live');
      setRooms(res.rooms);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل غرف البث', 'Could not load live rooms'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  useSse(token, {
    'live.start': () => void load(),
    'live.kill': () => void load(),
    'live.end': () => void load(),
  });
  usePolling(load, 8000);

  const kill = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await api(`/api/admin/live/${target.id}/kill`, { method: 'POST', body: { reason } });
      toast.push('ok', t('تم قطع البث فوراً', 'Live stream cut at once'));
      setTarget(null);
      setReason('');
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل قطع البث', 'Could not cut the stream'));
    } finally {
      setBusy(false);
    }
  };

  const live = rooms.filter((r) => r.status === 'live');
  const totalViewers = live.reduce((a, r) => a + r.viewers, 0);
  const canKill = has('live.kill');

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="tv"
        title={t('عمليات البث المباشر', 'Live operations')}
        sub={t('راقب الغرف النشطة واقطع أي بث مخالف فوراً.', 'Watch active rooms and cut any offending stream at once.')}
        actions={<Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4"><div className="text-xs text-slate-400">{t('غرف مباشرة الآن', 'Live rooms now')}</div><div className="text-2xl font-extrabold text-rose-300 mt-1 num">{live.length}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-400">{t('إجمالي المشاهدين', 'Total viewers')}</div><div className="text-2xl font-extrabold text-white mt-1 num">{totalViewers}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-400">{t('غرف مقطوعة', 'Cut rooms')}</div><div className="text-2xl font-extrabold text-amber-300 mt-1 num">{rooms.filter((r) => r.status === 'killed').length}</div></Card>
      </div>

      {loading && rooms.length === 0 ? (
        <div className="space-y-3"><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></div>
      ) : rooms.length === 0 ? (
        <Card><EmptyState icon="tv" title={t('لا غرف بث', 'No live rooms')} /></Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {rooms.map((r) => {
            const st = liveStatusChip(r.status, lang);
            return (
              <Card key={r.id} className={`p-4 ${r.status === 'live' ? 'border-rose-400/25' : ''}`}>
                <div className="flex items-start gap-3">
                  <Avatar name={r.creatorName} hue={r.creatorHue ?? 270} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-white truncate">{r.title}</h3>
                      <span className={`chip ${st.cls}`}>{r.status === 'live' && <span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />}{st.text}</span>
                      <span className="chip chip-slate">{r.access === 'free' ? t('مجاني', 'Free') : t('للمشتركين', 'Subscribers')}</span>
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      {r.creatorName} · ID <span className="font-mono">{r.id}</span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300 mt-2">
                      {r.status === 'live' && <span className="num font-bold text-rose-300">{r.viewers} {t('مشاهد', 'viewers')}</span>}
                      <span>{t('الذروة', 'Peak')} {r.peakViewers}</span>
                      <span>{t('بطء الدردشة', 'Slow mode')} {r.slowModeSec}s</span>
                      {r.startedAt && <span>{t('بدأ', 'Started')} {timeAgo(r.startedAt, lang)}</span>}
                    </div>
                    {r.killReason && (
                      <div className="mt-2 text-xs text-amber-300">
                        {t('سبب القطع:', 'Kill reason:')} {r.killReason}{r.killedByName ? ` — ${r.killedByName}` : ''}
                      </div>
                    )}
                    {r.recordingMediaId && <div className="mt-1 text-[11px] text-slate-400">{t('التسجيل', 'Recording')}: <span className="font-mono">{r.recordingMediaId}</span></div>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  {r.status === 'live' && (
                    <>
                      <Link to={`/live/${r.id}`} className="btn btn-ghost btn-sm">{t('فتح الغرفة', 'Open room')}</Link>
                      {canKill && <Button size="sm" variant="danger" icon="ban" onClick={() => { setTarget(r); setReason(''); }}>{t('قطع البث', 'Kill stream')}</Button>}
                    </>
                  )}
                  <span className="text-[11px] text-slate-500 ms-auto">{dateTime(r.createdAt, lang)}</span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={!!target}
        onClose={() => setTarget(null)}
        title={t('قطع البث المباشر', 'Cut live stream')}
        footer={
          <>
            <Button onClick={() => setTarget(null)}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant="danger" icon="ban" loading={busy} disabled={reason.trim().length < 3} onClick={() => void kill()}>{t('قطع الآن', 'Cut now')}</Button>
          </>
        }
      >
        <div className="text-sm font-semibold text-white mb-2">{target?.title}</div>
        <p className="text-sm text-slate-300 mb-3">{t('يتوقف البث فوراً لكل المشاهدين وتُسجَّل الحادثة في سجل التدقيق.', 'The stream stops at once for every viewer and the action is written to the audit log.')}</p>
        <label className="label" htmlFor="live-kill-reason">{t('السبب', 'Reason')}</label>
        <input id="live-kill-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('مثال: مخالفة سياسة المحتوى', 'e.g. Policy violation')} />
      </Modal>
    </div>
  );
}
