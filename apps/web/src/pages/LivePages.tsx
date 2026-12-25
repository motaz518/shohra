import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { compact, hueGradient, timeAgo } from '../lib/format';
import { liveStatusChip } from '../lib/labels';
import { usePolling, useSse } from '../lib/realtime';
import { Player } from '../components/Player';
import { Avatar, Button, Card, EmptyState, ErrorNote, Icon, SectionHeader, Skeleton, useToast } from '../components/ui';

interface LiveCardData {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorHandle: string;
  creatorHue: number;
  title: string;
  access: string;
  status: string;
  slowModeSec: number;
  peakViewers: number;
  viewers: number;
  startedAt?: string;
  endedAt?: string;
  killReason?: string;
  recordingMediaId?: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Live list
// ---------------------------------------------------------------------------
export function LiveList() {
  const { t, lang } = useI18n();
  const { token } = useAuth();
  const [rooms, setRooms] = useState<LiveCardData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api<{ rooms: LiveCardData[] }>('/api/live');
      setRooms(res.rooms);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل البث', 'Could not load live rooms'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);
  useSse(token, { 'live.start': () => void load(), 'live.kill': () => void load() });
  usePolling(load, 8000);

  const live = rooms.filter((r) => r.status === 'live');
  const past = rooms.filter((r) => r.status !== 'live');

  return (
    <div className="space-y-5 anim-in">
      <SectionHeader
        icon="live"
        title={t('البث المباشر', 'Live now')}
        sub={t('انضم للغرف المباشرة والدردشة مع المبدعين.', 'Join live rooms and chat with creators.')}
        actions={<Button size="sm" icon="refresh" onClick={() => void load()}>{t('تحديث', 'Refresh')}</Button>}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      {loading && rooms.length === 0 ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-64 w-full rounded-3xl" />)}</div>
      ) : live.length === 0 ? (
        <Card><EmptyState icon="live" title={t('لا بث مباشر الآن', 'No live streams right now')} hint={t('عد لاحقاً أو تابع المبدعين من الاستكشاف.', 'Come back later or follow creators from Discover.')} action={<Link to="/discover" className="btn btn-primary btn-sm">{t('استكشف', 'Discover')}</Link>} /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {live.map((r) => (
            <Link key={r.id} to={`/live/${r.id}`} className="card card-hover overflow-hidden flex flex-col tap">
              <div className="relative aspect-video" style={{ background: hueGradient(r.creatorHue) }}>
                <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at 30% 30%, rgba(255,255,255,0.24), transparent 55%)' }} />
                <span className="chip chip-rose absolute top-3 start-3 !bg-black/55 backdrop-blur"><span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />{t('مباشر', 'LIVE')}</span>
                <span className="chip absolute top-3 end-3 !bg-black/50 backdrop-blur text-white border-white/15"><Icon name="eye" className="w-3.5 h-3.5" />{compact(r.viewers)}</span>
              </div>
              <div className="p-4">
                <h3 className="font-bold text-white leading-snug line-clamp-1">{r.title}</h3>
                <div className="flex items-center gap-2 mt-2 text-xs text-slate-400">
                  <Avatar name={r.creatorName} hue={r.creatorHue} size={24} />
                  <span className="truncate">{r.creatorName}</span>
                  <span className="ms-auto">{r.access === 'free' ? t('مجاني', 'Free') : t('للمشتركين', 'Subs')}</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {past.length > 0 && (
        <div>
          <h3 className="font-bold text-white mb-3">{t('بث سابق', 'Past streams')}</h3>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {past.map((r) => {
              const st = liveStatusChip(r.status, lang);
              return (
                <Card key={r.id} className="p-4 flex items-start gap-3">
                  <Avatar name={r.creatorName} hue={r.creatorHue} size={38} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <h4 className="font-bold text-white truncate">{r.title}</h4>
                      <span className={`chip ${st.cls}`}>{st.text}</span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">{r.creatorName} · {r.peakViewers} {t('ذروة المشاهدين', 'peak viewers')}{r.startedAt ? ` · ${timeAgo(r.startedAt, lang)}` : ''}</div>
                    {r.killReason && <div className="text-[11px] text-amber-300 mt-1">{t('قُطع:', 'Cut:')} {r.killReason}</div>}
                    <div className="flex gap-2 mt-2">
                      {r.recordingMediaId && <Link to={`/watch/${r.recordingMediaId}`} className="btn btn-ghost btn-sm"><Icon name="play" className="w-3.5 h-3.5" />{t('شاهد التسجيل', 'Watch recording')}</Link>}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live room
// ---------------------------------------------------------------------------
interface ChatMsg {
  id: string;
  userId: string;
  userName: string;
  body: string;
  createdAt: string;
  shadowed?: boolean;
}

export function LiveRoom() {
  const { id = '' } = useParams();
  const { t, lang } = useI18n();
  const { user, token, has } = useAuth();
  const toast = useToast();
  const [room, setRoom] = useState<LiveCardData | null>(null);
  const [canWatch, setCanWatch] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hbError, setHbError] = useState('');
  const [watermark, setWatermark] = useState<{ label: string; traceCode: string; viewerId: string } | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [chatBody, setChatBody] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{ room: LiveCardData; canWatch: boolean }>(`/api/live/${id}`);
      setRoom(res.room);
      setCanWatch(res.canWatch);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل الغرفة', 'Could not load the room'));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const isHost = !!user && !!room && user.id === room.creatorId;
  const isMod = !!user && ['MODERATOR', 'ADMIN', 'SUPER_ADMIN'].includes(user.role);
  const heartbeat = useCallback(async () => {
    if (!room || room.status !== 'live' || !canWatch) return;
    try {
      const res = await api<{ viewers: number; watermark: { label: string; traceCode: string; viewerId: string } }>(`/api/live/${id}/heartbeat`, { method: 'POST' });
      if (res.watermark?.label) setWatermark(res.watermark);
      setHbError('');
      setRoom((r) => (r ? { ...r, viewers: res.viewers } : r));
    } catch (e) {
      setHbError(e instanceof ApiError ? e.message : t('انقطع الاتصال بالبث', 'Live connection lost'));
    }
  }, [room, canWatch, id, t]);

  useEffect(() => {
    if (!room || !canWatch || room.status !== 'live') return;
    void heartbeat();
    const hb = window.setInterval(() => void heartbeat(), 15000);
    return () => window.clearInterval(hb);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.status, canWatch, heartbeat]);

  const loadChat = useCallback(async () => {
    try {
      const res = await api<{ messages: ChatMsg[]; slowModeSec: number; status: string }>(`/api/live/${id}/chat`);
      setMessages(res.messages);
    } catch {
      /* keep last messages */
    }
  }, [id]);

  useEffect(() => {
    void loadChat();
    const poll = window.setInterval(() => void loadChat(), 3500);
    return () => window.clearInterval(poll);
  }, [loadChat]);

  useSse(token, {
    'chat.message': () => void loadChat(),
    'live.kill': () => { void load(); },
    'live.end': () => { void load(); },
  });

  usePolling(() => { void load(); void loadChat(); }, 7000);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  const sendChat = async () => {
    if (!chatBody.trim()) return;
    setChatBusy(true);
    try {
      const res = await api<{ autoCut?: boolean }>(`/api/live/${id}/chat`, { method: 'POST', body: { body: chatBody.trim() } });
      setChatBody('');
      if (res.autoCut) {
        toast.push('err', t('قُطع البث تلقائياً بسبب مخالفة السياسة.', 'The stream was auto-cut for a policy violation.'));
        await load();
      }
      await loadChat();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل إرسال الرسالة', 'Could not send the message'));
    } finally {
      setChatBusy(false);
    }
  };

  const deleteMsg = async (msgId: string) => {
    try {
      await api(`/api/live/${id}/chat/${msgId}`, { method: 'DELETE' });
      await loadChat();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الحذف', 'Delete failed'));
    }
  };

  const endRoom = async () => {
    try {
      await api(`/api/creator/live/${id}/end`, { method: 'POST' });
      toast.push('ok', t('انتهى البث وحُفظ التسجيل.', 'Stream ended and the recording was saved.'));
      await load();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل إنهاء البث', 'Could not end the stream'));
    }
  };

  if (loading && !room) {
    return <div className="space-y-4"><Skeleton className="h-8 w-56" /><Skeleton className="aspect-video w-full rounded-3xl" /></div>;
  }
  if (error || !room) {
    return <Card className="p-6"><ErrorNote>{error || t('الغرفة غير موجودة', 'Room not found')}</ErrorNote><Link to="/live" className="btn btn-ghost btn-sm mt-4">{t('كل البث', 'All live rooms')}</Link></Card>;
  }

  const isLive = room.status === 'live';
  const readyToPlay = isLive && canWatch && !hbError;
  const note = !isLive
    ? t('انتهى هذا البث.', 'This stream has ended.')
    : room.status === 'killed'
      ? t('قُطع هذا البث.', 'This stream was cut.')
      : canWatch
        ? t('اضغط للتشغيل. سيُرسل نبض مشاهدة كل 15 ثانية.', 'Press play. A heartbeat is sent every 15 seconds.')
        : t('هذا البث متاح للمشتركين فقط.', 'This stream is for subscribers only.');

  return (
    <div className="space-y-4 anim-in">
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/live" className="btn btn-ghost btn-sm"><Icon name="chevron" className="w-4 h-4 rtl:rotate-180" />{t('كل البث', 'All live')}</Link>
        {isLive && <span className="chip chip-rose"><span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />{t('مباشر', 'LIVE')}</span>}
        {!isLive && (() => { const st = liveStatusChip(room.status, lang); return <span className={`chip ${st.cls}`}>{st.text}</span>; })()}
        {isLive && <span className="chip chip-slate"><Icon name="eye" className="w-3.5 h-3.5" />{room.viewers} {t('مشاهد', 'viewers')}</span>}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.7fr_1fr]">
        <div className="space-y-4 min-w-0">
          <Player
            title={room.title}
            hue={room.creatorHue}
            live
            ready={readyToPlay}
            watermark={watermark}
            manifestLoaded={!!watermark && readyToPlay}
            onNeedPlayback={() => void heartbeat()}
            note={note}
          />
          {hbError && <ErrorNote>{hbError}</ErrorNote>}
          {room.status === 'killed' && (
            <Card className="p-4 border-amber-400/25 text-sm text-amber-100">
              <div className="font-bold mb-1">{t('قطع الإشراف', 'Moderation cut')}</div>
              <div>{room.killReason ?? t('مخالفة السياسة', 'Policy violation')}</div>
            </Card>
          )}
          {!isLive && room.recordingMediaId && (
            <Link to={`/watch/${room.recordingMediaId}`} className="btn btn-primary"><Icon name="play" className="w-4 h-4" />{t('شاهد التسجيل', 'Watch the recording')}</Link>
          )}

          <div>
            <h1 className="text-xl md:text-2xl font-extrabold text-white leading-snug">{room.title}</h1>
            <div className="flex flex-wrap items-center gap-2 mt-2 text-xs text-slate-400">
              <Avatar name={room.creatorName} hue={room.creatorHue} size={28} />
              <span className="font-semibold text-slate-200">{room.creatorName}</span>
              <span>@{room.creatorHandle}</span>
              <span>·</span>
              <span>{room.access === 'free' ? t('بث مجاني', 'Free stream') : t('للمشتركين', 'Subscribers only')}</span>
              {room.startedAt && <><span>·</span><span>{t('بدأ', 'Started')} {timeAgo(room.startedAt, lang)}</span></>}
            </div>
          </div>

          {!canWatch && isLive && (
            <Card className="p-4 space-y-3">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-xl bg-gold-500/15 border border-gold-400/25 grid place-items-center text-gold-400"><Icon name="lock" className="w-4 h-4" /></span>
                <div>
                  <h3 className="font-bold text-white">{t('بث للمشتركين فقط', 'Subscribers only')}</h3>
                  <p className="text-xs text-slate-400">{t(`اشترك لدى ${room.creatorName} للانضمام للبث والدردشة.`, `Subscribe to ${room.creatorName} to join the stream and chat.`)}</p>
                </div>
              </div>
              <Link to="/discover" className="btn btn-primary w-full sm:w-auto"><Icon name="heart" className="w-4 h-4" />{t('اذهب إلى صفحة المبدع للاشتراك', 'Go to Discover to subscribe')}</Link>
            </Card>
          )}

          {isHost && isLive && (
            <Card className="p-4 flex flex-wrap items-center gap-2">
              <div className="text-sm text-slate-300 flex-1">{t('أنت المضيف لهذا البث.', 'You are the host of this stream.')}</div>
              <Button size="sm" variant="danger" icon="ban" onClick={() => void endRoom()}>{t('إنهاء البث وحفظ التسجيل', 'End stream & save recording')}</Button>
            </Card>
          )}
        </div>

        {/* Chat */}
        <Card className="flex flex-col min-h-[420px] max-h-[72dvh]">
          <div className="flex items-center gap-2 p-3 border-b border-white/8">
            <Icon name="message" className="w-4 h-4 text-brand-300" />
            <h3 className="font-bold text-white text-sm">{t('الدردشة المباشرة', 'Live chat')}</h3>
            {room.slowModeSec > 0 && <span className="chip chip-slate !py-0 ms-auto">{t('وضع بطيء', 'Slow mode')} {room.slowModeSec}s</span>}
          </div>
          <div className="flex-1 overflow-y-auto scroll-thin p-3 space-y-2">
            {messages.length === 0 && <div className="text-center text-xs text-slate-400 py-8">{isLive ? t('كن أول من يكتب!', 'Be the first to write!') : t('الدردشة مغلقة.', 'Chat is closed.')}</div>}
            {messages.map((m) => (
              <div key={m.id} className={`group flex items-start gap-2 text-sm ${m.shadowed ? 'opacity-60' : ''}`}>
                <div className="min-w-0 flex-1">
                  <span className={`font-bold ${m.userId === room.creatorId ? 'text-gold-400' : 'text-brand-300'}`}>{m.userName}</span>
                  {m.userId === room.creatorId && <span className="chip chip-gold !py-0 !px-1.5 !text-[9.5px] ms-1.5 align-middle">{t('المضيف', 'HOST')}</span>}
                  {m.shadowed && <span className="chip chip-sky !py-0 !px-1.5 !text-[9.5px] ms-1.5 align-middle">{t('مقيّد', 'RESTRICTED')}</span>}
                  <span className="text-slate-200 break-words"> {m.body}</span>
                </div>
                {(isHost || isMod) && (
                  <button type="button" onClick={() => void deleteMsg(m.id)} className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-slate-500 hover:text-rose-300 p-1" aria-label={t('حذف الرسالة', 'Delete message')}>
                    <Icon name="trash" className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>
          {isLive && canWatch ? (
            <div className="p-3 border-t border-white/8 flex gap-2">
              <input
                className="input"
                value={chatBody}
                onChange={(e) => setChatBody(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void sendChat(); } }}
                placeholder={t('اكتب في الدردشة…', 'Write in chat…')}
                maxLength={300}
                aria-label={t('رسالة الدردشة', 'Chat message')}
              />
              <Button variant="primary" icon="arrow" loading={chatBusy} disabled={!chatBody.trim()} onClick={() => void sendChat()}>{t('إرسال', 'Send')}</Button>
            </div>
          ) : (
            <div className="p-3 border-t border-white/8 text-center text-xs text-slate-400">
              {!isLive ? t('انتهى البث.', 'The stream has ended.') : t('انضم للبث لتشارك في الدردشة.', 'Join the stream to chat.')}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
