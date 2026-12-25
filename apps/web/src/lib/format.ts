import type { Lang } from './i18n-core';

export function money(cents: number, opts: { compact?: boolean; sign?: boolean } = {}): string {
  const sign = cents < 0 ? '-' : opts.sign && cents > 0 ? '+' : '';
  const abs = Math.abs(cents);
  if (opts.compact && abs >= 1_000_000_00) return `${sign}$${(abs / 1_000_000_00).toFixed(2)}M`;
  if (opts.compact && abs >= 100_000_00) return `${sign}$${(abs / 100_000_00).toFixed(1)}K`;
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  const frac = String(Math.round(abs % 100)).padStart(2, '0');
  return `${sign}$${whole}.${frac}`;
}

export function cryptoAmount(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return n.toLocaleString('en-US', { maximumFractionDigits: 8 });
}

export function num(n: number, lang: Lang = 'en'): string {
  return n.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US');
}

export function compact(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1000).toFixed(1)}K`;
  return n.toLocaleString('en-US');
}

export function percent(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function bytes(n: number): string {
  if (n >= 1024 ** 4) return `${(n / 1024 ** 4).toFixed(2)} TB`;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

export function timeAgo(iso: string | undefined, lang: Lang): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const future = diff < 0;
  const s = Math.abs(diff) / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang === 'ar' ? 'ar' : 'en', { numeric: 'auto' });
  if (s < 60) return rtf.format(Math.round((future ? 1 : -1) * s), 'second');
  if (s < 3600) return rtf.format(Math.round((future ? 1 : -1) * (s / 60)), 'minute');
  if (s < 86400) return rtf.format(Math.round((future ? 1 : -1) * (s / 3600)), 'hour');
  return rtf.format(Math.round((future ? 1 : -1) * (s / 86400)), 'day');
}

export function dateShort(iso: string | undefined, lang: Lang): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', { month: 'short', day: 'numeric' });
}

export function dateTime(iso: string | undefined, lang: Lang): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function duration(sec: number): string {
  if (sec < 60) return `0:${String(Math.round(sec)).padStart(2, '0')}`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m < 60) return `${m}:${String(s).padStart(2, '0')}`;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
}

export function hueBg(hue: number, alpha = 0.22): string {
  return `hsl(${hue} 80% 58% / ${alpha})`;
}

export function hueGradient(hue: number): string {
  return `linear-gradient(135deg, hsl(${hue} 72% 22%) 0%, hsl(${(hue + 40) % 360} 78% 42%) 55%, hsl(${(hue + 85) % 360} 82% 58%) 100%)`;
}

export function prettyJson(v: unknown): string {
  if (v === undefined) return '—';
  return JSON.stringify(v, null, 2);
}
