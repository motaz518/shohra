import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { dateTime, hueGradient, timeAgo } from '../lib/format';
import { accessLabel, mediaStatusChip } from '../lib/labels';
import { Button, Card, EmptyState, ErrorNote, Modal, SectionHeader, Skeleton, Tabs, useToast } from '../components/ui';

interface ReviewMedia {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorHandle: string;
  title: string;
  description: string;
  kind: string;
  access: string;
  priceCents: number | null;
  status: string;
  durationSec: number;
  hue: number;
  views: number;
  createdAt: string;
  moderationNote?: string;
  traces: number;
}

interface Trace {
  id: string;
  code: string;
  mediaId: string;
  viewerId: string;
  viewerName: string;
  viewerStatus: string;
  viewerRiskFlags: string[];
  mediaTitle: string;
  creatorName: string;
  issuedAt: string;
  expiresAt: string;
  expires: boolean;
  leaked: boolean;
  revokedAt?: string;
}

export function AdminReview() {
  const { t, lang } = useI18n();
  const { has } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<'queue' | 'traces'>('queue');
  const [media, setMedia] = useState<ReviewMedia[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [traces, setTraces] = useState<Trace[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<ReviewMedia | null>(null);
  const [action, setAction] = useState<'approve' | 'blur' | 'takedown'>('approve');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rev, tr] = await Promise.all([
        api<{ media: ReviewMedia[]; counts: Record<string, number> }>('/api/admin/review'),
        api<{ traces: Trace[] }>('/api/admin/watermark-traces'),
      ]);
      setMedia(rev.media);
      setCounts(rev.counts);
      setTraces(tr.traces);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل قائمة المراجعة', 'Could not load the review queue'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const openModerate = (m: ReviewMedia, act: 'approve' | 'blur' | 'takedown') => {
    setTarget(m);
    setAction(act);
    setNote('');
  };

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await api(`/api/admin/media/${target.id}/moderate`, { method: 'POST', body: { action, note } });
      toast.push('ok', action === 'approve' ? t('تم نشر المحتوى', 'Media published') : action === 'blur' ? t('تم تمويه المحتوى', 'Media blurred') : t('تم حذف المحتوى وإلغاء بصماته', 'Media taken down and traces revoked'));
      setTarget(null);
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الإجراء', 'Action failed'));
    } finally {
      setBusy(false);
    }
  };

  const leaked = useMemo(() => traces.filter((x) => x.leaked || x.viewerRiskFlags.length > 0).slice(0, 20), [traces]);
  const canTakedown = has('media.takedown');

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="shield"
        title={t('مراجعة المحتوى والبصمات', 'Review queue & watermark traces')}
        sub={t('وافق أو موّه أو احذف المحتوى. تتبّع البصمات يكشف من سرّب المشاهد.', 'Approve, blur or remove media. Watermark traces show who leaked a view.')}
        actions={<Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="flex flex-wrap items-center gap-2">
        <Tabs
          tabs={[
            { id: 'queue' as const, label: t('قائمة المراجعة', 'Review queue'), count: media.length, icon: 'shield' },
            { id: 'traces' as const, label: t('بصمات المشاهدة', 'Watermark traces'), count: traces.length, icon: 'eye' },
          ]}
          value={tab}
          onChange={setTab}
        />
        <div className="flex flex-wrap gap-2 ms-auto text-xs">
          {(['pending_review', 'blurred', 'approved', 'takedown'] as const).map((k) => {
            const c = mediaStatusChip(k, lang);
            return <span key={k} className={`chip ${c.cls}`}>{c.text}: {counts[k] ?? 0}</span>;
          })}
        </div>
      </div>

      {tab === 'queue' ? (
        loading && media.length === 0 ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-64 w-full rounded-3xl" />)}</div>
        ) : media.length === 0 ? (
          <Card><EmptyState icon="check" title={t('قائمة المراجعة فارغة', 'The review queue is empty')} hint={t('كل المحتوى تمت مراجعته.', 'All media has been reviewed.')} /></Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {media.map((m) => {
              const st = mediaStatusChip(m.status, lang);
              return (
                <Card key={m.id} className="overflow-hidden flex flex-col">
                  <div className="relative aspect-video" style={{ background: hueGradient(m.hue) }}>
                    <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at 30% 30%, rgba(255,255,255,0.25), transparent 55%)' }} />
                    <span className={`chip absolute top-3 start-3 ${st.cls}`}>{st.text}</span>
                    <span className="chip chip-slate absolute top-3 end-3 !bg-black/40 backdrop-blur">{accessLabel(m.access, lang)}</span>
                    <span className="absolute bottom-3 start-3 text-xs text-white/85 font-semibold">{m.kind} · {Math.floor(m.durationSec / 60)}:{String(m.durationSec % 60).padStart(2, '0')}</span>
                  </div>
                  <div className="p-4 flex-1 flex flex-col gap-2">
                    <h3 className="font-bold text-white leading-snug">{m.title}</h3>
                    <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">{m.description || '—'}</p>
                    <div className="text-xs text-slate-400">{m.creatorName} <span className="text-slate-500">@{m.creatorHandle}</span></div>
                    {m.moderationNote && <div className="text-[11px] text-amber-300">{t('ملاحظة:', 'Note:')} {m.moderationNote}</div>}
                    <div className="text-[11px] text-slate-500">{t('أُنشئ', 'Created')} {dateTime(m.createdAt, lang)} · {m.traces} {t('بصمة', 'traces')}</div>
                    <div className="flex flex-wrap gap-2 mt-auto pt-2">
                      <Button size="sm" variant="primary" icon="check" onClick={() => openModerate(m, 'approve')}>{t('نشر', 'Approve')}</Button>
                      {m.status !== 'blurred' && <Button size="sm" icon="eye" onClick={() => openModerate(m, 'blur')}>{t('تمويه', 'Blur')}</Button>}
                      {canTakedown && <Button size="sm" variant="danger" icon="trash" onClick={() => openModerate(m, 'takedown')}>{t('حذف', 'Take down')}</Button>}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : (
        <div className="space-y-4">
          {leaked.length > 0 && (
            <Card className="p-4 border-rose-400/25">
              <h3 className="text-sm font-bold text-rose-200 mb-2">{t('تنبيه: بصمات مشبوهة أو منتهية الصلاحية', 'Alert: suspicious or expired traces')}</h3>
              <ul className="space-y-1.5 text-xs">
                {leaked.map((tr) => (
                  <li key={tr.id} className="flex flex-wrap items-center gap-2 text-slate-300">
                    <span className="font-mono text-rose-200">{tr.code}</span>
                    <span>{tr.viewerName}</span>
                    <span className="text-slate-500">→ {tr.mediaTitle}</span>
                    {tr.leaked && <span className="chip chip-rose !py-0">{t('منتهية بدون إلغاء', 'Expired, not revoked')}</span>}
                    {tr.viewerRiskFlags.map((f) => <span key={f} className="chip chip-amber !py-0">{f}</span>)}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="overflow-hidden">
            {traces.length === 0 ? (
              <EmptyState icon="eye" title={t('لا بصمات بعد', 'No traces yet')} hint={t('تُنشأ البصمة عند أول تشغيل لمحتوى محمي.', 'A trace is created on the first playback of protected media.')} />
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>{t('الرمز', 'Code')}</th>
                      <th>{t('المشاهد', 'Viewer')}</th>
                      <th>{t('المحتوى', 'Media')}</th>
                      <th>{t('المبدع', 'Creator')}</th>
                      <th>{t('أُصدرت', 'Issued')}</th>
                      <th>{t('تنتهي', 'Expires')}</th>
                      <th>{t('الحالة', 'State')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {traces.map((tr) => (
                      <tr key={tr.id}>
                        <td className="font-mono text-[11.5px] text-brand-300 whitespace-nowrap">{tr.code}</td>
                        <td>
                          <div className="font-semibold text-slate-100">{tr.viewerName}</div>
                          <div className="text-[11px] text-slate-400">{tr.viewerStatus}{tr.viewerRiskFlags.length > 0 ? ` · ${tr.viewerRiskFlags.join(', ')}` : ''}</div>
                        </td>
                        <td className="text-slate-200 max-w-[180px] truncate">{tr.mediaTitle}</td>
                        <td className="text-slate-400">{tr.creatorName}</td>
                        <td className="text-xs text-slate-400 whitespace-nowrap">{timeAgo(tr.issuedAt, lang)}</td>
                        <td className="text-xs text-slate-400 whitespace-nowrap">{dateTime(tr.expiresAt, lang)}</td>
                        <td>
                          {tr.revokedAt ? <span className="chip chip-slate">{t('ملغاة', 'Revoked')}</span>
                            : tr.expires ? <span className="chip chip-rose">{t('منتهية', 'Expired')}</span>
                              : <span className="chip chip-emerald">{t('صالح', 'Valid')}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      <Modal
        open={!!target}
        onClose={() => setTarget(null)}
        title={action === 'approve' ? t('نشر المحتوى', 'Approve media') : action === 'blur' ? t('تمويه المحتوى', 'Blur media') : t('حذف المحتوى', 'Take down media')}
        footer={
          <>
            <Button onClick={() => setTarget(null)}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant={action === 'takedown' ? 'danger' : 'primary'} loading={busy} onClick={() => void submit()}>
              {action === 'approve' ? t('نشر', 'Approve') : action === 'blur' ? t('تمويه', 'Blur') : t('حذف الآن', 'Take down')}
            </Button>
          </>
        }
      >
        <div className="text-sm font-bold text-white mb-1">{target?.title}</div>
        <p className="text-sm text-slate-400 mb-3">
          {action === 'takedown'
            ? t('سيُحذف المحتوى فوراً وتُلغى كل بصمات المشاهدة المرتبطة به.', 'The media is removed at once and every related watermark trace is revoked.')
            : action === 'blur'
              ? t('يبقى المحتوى ظاهراً لكنه مموّه حتى تراجعه مرة أخرى.', 'The media stays listed but blurred until reviewed again.')
              : t('سيظهر المحتوى للمشتركين حسب نوع الوصول.', 'The media becomes visible according to its access type.')}
        </p>
        <label className="label" htmlFor="mod-note">{t('ملاحظة (اختياري)', 'Note (optional)')}</label>
        <input id="mod-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('سبب الإجراء أو ملاحظة', 'Reason or note')} />
      </Modal>
    </div>
  );
}
