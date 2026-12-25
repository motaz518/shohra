import { Link } from 'react-router-dom';
import { useI18n } from '../lib/i18n';

/**
 * Shohra mark: a calm crown over a rising crescent — fame earned with care.
 * High contrast on dark surfaces, one gradient, no photographic detail.
 */
export function ShohraMark({ className = 'w-9 h-9', title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label={title ?? 'Shohra'} aria-hidden={title ? undefined : true}>
      <defs>
        <linearGradient id="shohra-mark-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5b21b6" />
          <stop offset="0.55" stopColor="#7c3aed" />
          <stop offset="1" stopColor="#0b0b12" />
        </linearGradient>
        <linearGradient id="shohra-mark-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fde68a" />
          <stop offset="0.5" stopColor="#fbbf24" />
          <stop offset="1" stopColor="#b45309" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#shohra-mark-bg)" />
      <rect x="1" y="1" width="62" height="62" rx="15" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="1.2" />
      {/* Crown */}
      <path d="M16 40 L14 22 L24 30 L32 16 L40 30 L50 22 L48 40 Z" fill="url(#shohra-mark-gold)" />
      <rect x="16" y="42" width="32" height="5" rx="2.5" fill="#fde68a" fillOpacity="0.92" />
      <circle cx="32" cy="15" r="2.6" fill="#fff7d6" />
      <circle cx="14" cy="21" r="1.8" fill="#fff7d6" />
      <circle cx="50" cy="21" r="1.8" fill="#fff7d6" />
      {/* Rising crescent under the crown */}
      <path d="M22 55 A12 12 0 0 0 42 55 A9 9 0 1 1 22 55 Z" fill="#ffffff" fillOpacity="0.88" />
    </svg>
  );
}

/** Mark + bilingual wordmark lockup. */
export function ShohraLogo({ compact = false, to = '/', tagline = true }: { compact?: boolean; to?: string; tagline?: boolean }) {
  const { t } = useI18n();
  return (
    <Link to={to} className="flex items-center gap-2.5 min-w-0 tap" aria-label="Shohra — شهرة">
      <ShohraMark className="w-9 h-9 shrink-0 rounded-xl" title="Shohra" />
      {!compact && (
        <span className="min-w-0 text-start">
          <span className="block text-[16px] font-extrabold leading-tight tracking-tight text-white">
            {t('شهرة', 'Shohra')}
          </span>
          {tagline && (
            <span className="block text-[10px] font-semibold text-gold-300/85 tracking-[0.2em] uppercase" dir="ltr">
              SHOHRA
            </span>
          )}
        </span>
      )}
    </Link>
  );
}
