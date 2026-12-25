import { useCallback, useEffect, useRef, useState } from 'react';
import { duration as fmtDuration, hueGradient } from '../lib/format';
import { Icon, Spinner } from './ui';
import { useI18n } from '../lib/i18n';

export interface WatermarkInfo {
  label: string;
  traceCode: string;
  viewerId: string;
}

interface PlayerProps {
  title: string;
  hue: number;
  durationSec?: number;
  watermark?: WatermarkInfo | null;
  live?: boolean;
  ready: boolean;
  loading?: boolean;
  manifestLoaded?: boolean;
  onNeedPlayback?: () => void;
  onEnded?: () => void;
  note?: string;
}

const WATERMARK_POSITIONS = [
  { top: '10%', left: '6%', right: 'auto', bottom: 'auto' },
  { top: '14%', right: '6%', left: 'auto', bottom: 'auto' },
  { bottom: '22%', left: '8%', right: 'auto', top: 'auto' },
  { bottom: '26%', right: '8%', left: 'auto', top: 'auto' },
];

/**
 * Gesture-safe simulated player for the encrypted HLS stream:
 * - controls use large tap targets (44px on touch)
 * - no edge-swipe / drag gestures so system back navigation is never hijacked
 * - dynamic viewer watermark travels between corners
 * - timeline is LTR even in Arabic UI (matches real video semantics)
 */
export function Player({ title, hue, durationSec = 600, watermark, live = false, ready, loading = false, manifestLoaded = false, onNeedPlayback, onEnded, note }: PlayerProps) {
  const { t } = useI18n();
  const shellRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [quality, setQuality] = useState('auto');
  const [showControls, setShowControls] = useState(true);
  const [wmPos, setWmPos] = useState(0);
  const hideTimer = useRef<number | null>(null);

  const total = live ? Math.max(time, 1) : durationSec;
  const pct = live ? 1 : Math.min(1, total > 0 ? time / total : 0);

  const bumpControls = useCallback(() => {
    setShowControls(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setShowControls(false), 3200);
  }, []);

  useEffect(() => {
    if (!playing) {
      setShowControls(true);
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      return;
    }
    bumpControls();
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    };
  }, [playing, bumpControls]);

  // Watermark drifts between corners every 9 seconds.
  useEffect(() => {
    if (!watermark) return;
    const id = window.setInterval(() => setWmPos((p) => (p + 1) % WATERMARK_POSITIONS.length), 9000);
    return () => window.clearInterval(id);
  }, [watermark]);

  // Simulated playback clock (real streams use the HLS engine on the manifest URL).
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setTime((prev) => {
        if (live) return prev + 1;
        const next = prev + 1;
        if (next >= durationSec) {
          setPlaying(false);
          onEnded?.();
          return durationSec;
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [playing, live, durationSec, onEnded]);

  useEffect(() => {
    if (!ready) {
      setPlaying(false);
      setTime(0);
    }
  }, [ready]);

  const togglePlay = () => {
    bumpControls();
    if (!ready) {
      onNeedPlayback?.();
      return;
    }
    setPlaying((p) => !p);
  };

  const seekTo = (clientX: number, el: HTMLElement) => {
    if (live || !ready) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setTime(Math.round(ratio * durationSec));
  };

  const skip = (delta: number) => {
    if (live || !ready) return;
    bumpControls();
    setTime((v) => Math.max(0, Math.min(durationSec, v + delta)));
  };

  const toggleFullscreen = () => {
    const el = shellRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => undefined);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      skip(10);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      skip(-10);
    } else if (e.key === 'm') {
      setMuted((m) => !m);
    } else if (e.key === 'f') {
      toggleFullscreen();
    }
  };

  const wmStyle = WATERMARK_POSITIONS[wmPos];

  return (
    <div
      ref={shellRef}
      dir="ltr"
      tabIndex={0}
      onKeyDown={onKeyDown}
      onMouseMove={bumpControls}
      onTouchStart={bumpControls}
      className="player-shell w-full aspect-video outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
      aria-label={`${title} — ${t('مشغل الفيديو', 'video player')}`}
    >
      {/* Simulated encrypted video surface */}
      <div className="absolute inset-0" style={{ background: hueGradient(hue) }}>
        <div className="absolute inset-0 opacity-40" style={{ background: 'radial-gradient(circle at 30% 30%, rgba(255,255,255,0.28), transparent 55%), radial-gradient(circle at 75% 70%, rgba(0,0,0,0.55), transparent 60%)' }} />
        <div className={`absolute inset-0 grid place-items-center transition-opacity duration-500 ${playing ? 'opacity-20' : 'opacity-60'}`}>
          <div className={`w-28 h-28 md:w-40 md:h-40 rounded-full border border-white/25 ${playing ? 'scale-125' : 'scale-100'} transition-transform duration-[4000ms] ease-out`} style={{ background: 'radial-gradient(circle, rgba(255,255,255,0.22), transparent 65%)' }} />
        </div>
        {playing && (
          <div className="absolute inset-x-0 bottom-16 flex items-end justify-center gap-1.5 h-14 opacity-60" aria-hidden="true">
            {[0.4, 0.9, 0.6, 1, 0.5, 0.8, 0.35, 0.7, 0.45].map((h, i) => (
              <span key={i} className="w-1.5 rounded-full bg-white/70 live-dot" style={{ height: `${h * 100}%`, animationDelay: `${i * 0.13}s` }} />
            ))}
          </div>
        )}
        <div className="absolute top-3 start-3 flex items-center gap-2">
          {live && (
            <span className="chip chip-rose !py-1">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400 live-dot" />
              {t('مباشر', 'LIVE')}
            </span>
          )}
          {manifestLoaded && (
            <span className="hidden sm:inline-flex chip chip-slate !py-1 !bg-black/40 backdrop-blur">
              <Icon name="lock" className="w-3 h-3" />
              {t('HLS مشفّر · AES-128', 'Encrypted HLS · AES-128')}
            </span>
          )}
        </div>
        {!ready && !loading && (
          <div className="absolute inset-0 grid place-items-center p-4">
            <div className="text-center max-w-xs">
              <div className="mx-auto w-14 h-14 rounded-2xl bg-black/40 border border-white/20 grid place-items-center mb-2 backdrop-blur">
                <Icon name="lock" className="w-6 h-6 text-white" />
              </div>
              <p className="text-white font-bold text-sm">{t('المحتوى محمي', 'Protected content')}</p>
              <p className="text-white/70 text-xs mt-1">{note ?? t('اضغط للتشغيل بعد التحقق من الاشتراك.', 'Press play to verify access and start playback.')}</p>
            </div>
          </div>
        )}
        {loading && (
          <div className="absolute inset-0 grid place-items-center bg-black/40">
            <div className="flex items-center gap-2 text-white text-sm font-semibold">
              <Spinner /> {t('جارٍ تجهيز البث الآمن…', 'Preparing secure stream…')}
            </div>
          </div>
        )}
      </div>

      {watermark && ready && (
        <span className="player-watermark" style={wmStyle as React.CSSProperties} aria-hidden="true">
          {watermark.label} · {watermark.traceCode}
        </span>
      )}

      {/* Big center play button when paused */}
      {!playing && ready && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label={t('تشغيل', 'Play')}
          className="absolute inset-0 z-[4] grid place-items-center group"
        >
          <span className="w-16 h-16 md:w-20 md:h-20 rounded-full bg-black/45 border border-white/25 backdrop-blur grid place-items-center text-white group-hover:scale-105 transition-transform">
            <Icon name="play" className="w-7 h-7 ms-0.5" strokeWidth={2} />
          </span>
        </button>
      )}

      <div className={`player-controls ${showControls || !playing ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
        <div
          className="player-seek"
          role="slider"
          aria-label={t('شريط التقدم', 'Seek')}
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(time)}
          aria-disabled={live || !ready}
          onClick={(e) => seekTo(e.clientX, e.currentTarget)}
        >
          <div className="player-seek-track">
            <div className="player-seek-fill" style={{ width: `${pct * 100}%` }} />
            {!live && <span className="player-seek-thumb" style={{ left: `${pct * 100}%` }} />}
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-white">
          <button type="button" onClick={togglePlay} className="w-11 h-11 grid place-items-center rounded-xl hover:bg-white/15" aria-label={playing ? t('إيقاف مؤقت', 'Pause') : t('تشغيل', 'Play')}>
            <Icon name={playing ? 'pause' : 'play'} className="w-5 h-5" />
          </button>
          {!live && (
            <>
              <button type="button" onClick={() => skip(-10)} className="hidden sm:grid w-10 h-10 place-items-center rounded-xl hover:bg-white/15" aria-label={t('رجوع 10 ثوانٍ', 'Back 10s')}>
                <Icon name="refresh" className="w-4 h-4 -scale-x-100" />
              </button>
              <button type="button" onClick={() => skip(10)} className="hidden sm:grid w-10 h-10 place-items-center rounded-xl hover:bg-white/15" aria-label={t('تقدم 10 ثوانٍ', 'Forward 10s')}>
                <Icon name="refresh" className="w-4 h-4" />
              </button>
            </>
          )}
          <span className="text-xs num text-white/85 px-1 hidden xs:inline sm:inline">
            {fmtDuration(time)} / {live ? t('مباشر', 'LIVE') : fmtDuration(durationSec)}
          </span>
          <span className="flex-1" />
          <button type="button" onClick={() => setMuted((m) => !m)} className="w-10 h-10 grid place-items-center rounded-xl hover:bg-white/15" aria-label={muted ? t('إلغاء الكتم', 'Unmute') : t('كتم', 'Mute')}>
            <Icon name={muted ? 'mute' : 'volume'} className="w-4 h-4" />
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => {
              setVolume(Number(e.target.value));
              setMuted(Number(e.target.value) === 0);
            }}
            className="range-track hidden md:block w-16 h-1"
            aria-label={t('مستوى الصوت', 'Volume')}
          />
          <select
            value={quality}
            onChange={(e) => setQuality(e.target.value)}
            aria-label={t('الجودة', 'Quality')}
            className="hidden sm:block bg-transparent text-xs text-white/85 border border-white/20 rounded-lg h-8 px-2 outline-none"
          >
            <option className="bg-ink-850" value="auto">{t('تلقائي', 'Auto')}</option>
            <option className="bg-ink-850" value="1080p">1080p</option>
            <option className="bg-ink-850" value="720p">720p</option>
            <option className="bg-ink-850" value="480p">480p</option>
          </select>
          <button type="button" onClick={toggleFullscreen} className="w-10 h-10 grid place-items-center rounded-xl hover:bg-white/15" aria-label={t('ملء الشاشة', 'Fullscreen')}>
            <Icon name="external" className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
