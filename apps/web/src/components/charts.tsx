import { useId } from 'react';

export interface SeriesPoint {
  label: string;
  value: number;
  secondary?: number;
}

/** Responsive SVG area chart with two optional series. */
export function AreaChart({
  data,
  height = 210,
  format = (v: number) => String(v),
  primaryLabel,
  secondaryLabel,
}: {
  data: SeriesPoint[];
  height?: number;
  format?: (v: number) => string;
  primaryLabel?: string;
  secondaryLabel?: string;
}) {
  const gid = useId().replace(/:/g, '');
  const W = 620;
  const H = height;
  const padL = 8;
  const padR = 8;
  const padT = 16;
  const padB = 28;
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, d.secondary ?? 0)));
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const x = (i: number) => padL + (data.length <= 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => padT + innerH - (v / max) * innerH;

  const line = (key: 'value' | 'secondary') => {
    const pts = data.map((d, i) => ({ x: x(i), y: y((key === 'value' ? d.value : d.secondary ?? 0) as number) }));
    return pts;
  };
  const pathFor = (pts: Array<{ x: number; y: number }>) => pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaFor = (pts: Array<{ x: number; y: number }>) =>
    `${pathFor(pts)} L${pts[pts.length - 1]?.x.toFixed(1) ?? padL},${padT + innerH} L${pts[0]?.x.toFixed(1) ?? padL},${padT + innerH} Z`;

  const primary = line('value');
  const secondary = data.some((d) => d.secondary !== undefined) ? line('secondary') : [];
  const gridLines = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-1 text-xs text-slate-400">
        {primaryLabel && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-brand-400" />
            {primaryLabel}
          </span>
        )}
        {secondaryLabel && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-gold-400" />
            {secondaryLabel}
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img" aria-label={primaryLabel ?? 'chart'}>
        <defs>
          <linearGradient id={`fill-${gid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a78bfa" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#a78bfa" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {gridLines.map((g) => (
          <line key={g} x1={padL} x2={W - padR} y1={padT + innerH * g} y2={padT + innerH * g} stroke="rgba(255,255,255,0.07)" strokeWidth="1" strokeDasharray={g === 1 ? '0' : '3 5'} />
        ))}
        {primary.length > 0 && <path d={areaFor(primary)} fill={`url(#fill-${gid})`} />}
        {primary.length > 0 && <path d={pathFor(primary)} fill="none" stroke="#a78bfa" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />}
        {secondary.length > 0 && <path d={pathFor(secondary)} fill="none" stroke="#fbbf24" strokeWidth="2.2" strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round" />}
        {primary.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r="2.6" fill="#0b0b12" stroke="#c4b5fd" strokeWidth="1.8" />
        ))}
        {data.map((d, i) => {
          const showEvery = data.length > 10 ? Math.ceil(data.length / 7) : 1;
          if (i % showEvery !== 0 && i !== data.length - 1) return null;
          return (
            <text key={d.label + i} x={x(i)} y={H - 7} textAnchor="middle" fontSize="10.5" fill="rgba(190,186,220,0.75)">
              {d.label}
            </text>
          );
        })}
        <text x={padL} y={12} fontSize="10" fill="rgba(190,186,220,0.6)">
          {format(max)}
        </text>
      </svg>
    </div>
  );
}

export function MiniBars({ data, color = '#fbbf24', height = 48 }: { data: number[]; color?: string; height?: number }) {
  const max = Math.max(1, ...data);
  return (
    <div className="flex items-end gap-[3px]" style={{ height }} aria-hidden="true">
      {data.map((v, i) => (
        <span key={i} className="flex-1 rounded-t-[3px] min-w-[3px]" style={{ height: `${Math.max(6, (v / max) * 100)}%`, background: `linear-gradient(180deg, ${color}, ${color}55)` }} />
      ))}
    </div>
  );
}

export function Sparkline({ data, color = '#a78bfa', width = 110, height = 34 }: { data: number[]; color?: string; width?: number; height?: number }) {
  if (data.length === 0) return null;
  const max = Math.max(1, ...data);
  const min = Math.min(...data);
  const span = Math.max(1, max - min);
  const pts = data.map((v, i) => `${(i / Math.max(1, data.length - 1)) * width},${height - 3 - ((v - min) / span) * (height - 8)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className="overflow-visible" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Donut({ segments, size = 150, thickness = 16, centerLabel, centerValue }: { segments: Array<{ label: string; value: number; color: string }>; size?: number; thickness?: number; centerLabel?: string; centerValue?: string }) {
  const total = segments.reduce((a, s) => a + s.value, 0) || 1;
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" role="img" aria-label={centerLabel ?? 'donut chart'}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={thickness} />
          {segments.map((s) => {
            const len = (s.value / total) * c;
            const el = (
              <circle
                key={s.label}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth={thickness}
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
                strokeLinecap="butt"
              />
            );
            offset += len;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 grid place-items-center text-center">
          <div>
            {centerValue && <div className="text-lg font-extrabold text-white num">{centerValue}</div>}
            {centerLabel && <div className="text-[11px] text-slate-400">{centerLabel}</div>}
          </div>
        </div>
      </div>
      <div className="space-y-2 min-w-0">
        {segments.map((s) => (
          <div key={s.label} className="flex items-center gap-2 text-sm">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: s.color }} />
            <span className="text-slate-300 truncate">{s.label}</span>
            <span className="text-slate-500 num ms-auto ps-3">{(s.value / total * 100).toFixed(0)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}
