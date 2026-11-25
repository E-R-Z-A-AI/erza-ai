import { useRef, useState, type KeyboardEvent } from 'react';
import { ChartTip } from './ChartTip.tsx';
import { keepApart, labelEvery, linear, ticks } from './scale.ts';
import type { Swatch } from './types.ts';
import { useRtl } from './useRtl.ts';
import { useWidth } from './useWidth.ts';

export interface LineSeries { id: string; label: string; values: (number | null)[]; swatch: Swatch; step?: boolean; light?: boolean; end?: string; area?: boolean }
export interface LinePoint { label: string; long: string }

export interface LinesProps {
  label: string;
  points: LinePoint[];
  series: LineSeries[];
  format: (n: number) => string;
  gap?: { upper: string; lower: string; text: string };
  today?: number | null;
  reference?: { value: number; text: string };
  height?: number;
}

const NARROW = 520;
const PAD = { top: 10, bottom: 22, rightWide: 104, rightNarrow: 8 };
const LABEL_GAP_PX = 13;
const TICK_CHAR_PX = 6.4;
const FIRST_LABEL_HALF_PX = 24;

type XY = [number, number];

// Where a series runs, one stop per point; a stepped series holds its value until the next point.
function path(xy: (XY | null)[], step: boolean): string {
  let d = '';
  let prev: XY | null = null;
  for (const p of xy) {
    if (!p) { prev = null; continue; }
    d += prev === null ? `M${p[0]} ${p[1]}` : step ? `H${p[0]}V${p[1]}` : `L${p[0]} ${p[1]}`;
    prev = p;
  }
  return d;
}

function outline(xy: (XY | null)[], step: boolean): XY[] {
  const out: XY[] = [];
  for (const p of xy) {
    if (!p) continue;
    const last = out.at(-1);
    if (last && step) out.push([p[0], last[1]]);
    out.push(p);
  }
  return out;
}

export function Lines({ label, points, series, format, gap, today = null, reference, height }: LinesProps) {
  const [box, width] = useWidth<HTMLDivElement>();
  const rtl = useRtl(box);
  const stops = useRef<(SVGRectElement | null)[]>([]);
  const n = points.length;
  const narrow = width < NARROW;
  const h = height ?? (narrow ? 180 : 220);
  const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const top = Math.max(0, ...all, reference?.value ?? 0);
  const yTicks = ticks(top, narrow ? 3 : 4);
  const left = Math.max(FIRST_LABEL_HALF_PX, Math.ceil(Math.max(...yTicks.map((v) => format(v).length)) * TICK_CHAR_PX) + 10);
  const right = narrow ? PAD.rightNarrow : PAD.rightWide;
  const plotW = Math.max(0, width - left - right);
  const plotH = h - PAD.top - PAD.bottom;
  const base = PAD.top + plotH;
  const y = linear(yTicks.at(-1)!, plotH);
  const xAt = (i: number) => { const x = left + (n > 1 ? (plotW * i) / (n - 1) : plotW / 2); return rtl ? width - x : x; };
  const edge = (x: number) => (rtl ? width - x : x);
  const anchor = (a: 'start' | 'end') => (rtl ? (a === 'end' ? 'start' : 'end') : a);
  const side = rtl ? -1 : 1;
  const shown = labelEvery(n, Math.max(2, Math.floor(plotW / 64)));
  const [active, setActive] = useState<number | null>(null);
  const [cursor, setCursor] = useState(Math.max(0, n - 1));
  const [focused, setFocused] = useState(false);

  const xy = (s: LineSeries): (XY | null)[] => s.values.map((v, i) => (v === null ? null : [xAt(i), base - y(v)]));
  const upper = gap && series.find((s) => s.id === gap.upper);
  const lower = gap && series.find((s) => s.id === gap.lower);
  const wash = upper && lower ? [...outline(xy(upper), !!upper.step), ...outline(xy(lower), !!lower.step).reverse()] : null;

  const ends = narrow ? [] : series.flatMap((s) => {
    const at = s.values.findLastIndex((v) => v !== null);
    return at < 0 || !s.end ? [] : [{ s, at, y: base - y(s.values[at]!), text: s.end }];
  });
  const placed = keepApart(ends.map((e) => e.y), LABEL_GAP_PX).map((i) => ends[i]);

  const move = (i: number) => { const next = Math.max(0, Math.min(n - 1, i)); setCursor(next); stops.current[next]?.focus(); };
  const onKey = (e: KeyboardEvent, i: number) => {
    const to = { [rtl ? 'ArrowLeft' : 'ArrowRight']: i + 1, [rtl ? 'ArrowRight' : 'ArrowLeft']: i - 1, Home: 0, End: n - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); move(to); }
  };
  const describe = (i: number) => `${points[i].long}: ${series.map((s) => `${s.label} ${s.values[i] === null ? 'none' : format(s.values[i]!)}`).join(', ')}`;
  const band = n > 1 ? plotW / (n - 1) : plotW;

  return (
    <div ref={box} className="relative min-w-0">
      {width > 0 && (
        <svg width={width} height={h} role="group" aria-label={label} className="block overflow-visible text-[11px] [direction:ltr]">
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={edge(left)} x2={edge(left + plotW)} y1={base - y(v)} y2={base - y(v)} className={v === 0 ? 'stroke-rule-strong' : 'stroke-rule'} />
              <text x={edge(left - 6)} y={base - y(v)} dy="0.32em" textAnchor={anchor('end')} className="fill-faint">{format(v)}</text>
            </g>
          ))}
          {reference && (
            <g>
              <line x1={edge(left)} x2={edge(left + plotW)} y1={base - y(reference.value)} y2={base - y(reference.value)} className="stroke-faint" strokeDasharray="3 3" />
              <text x={edge(left + 4)} y={base - y(reference.value) - 4} textAnchor={anchor('start')} className="fill-muted">{reference.text}</text>
            </g>
          )}
          {series.filter((s) => s.area).map((s) => {
            const o = outline(xy(s), !!s.step);
            return o.length > 1 ? <polygon key={`a-${s.id}`} points={[...o, [o.at(-1)![0], base] as XY, [o[0][0], base] as XY].map((p) => p.join(',')).join(' ')} className={s.swatch.tone} fill="currentColor" opacity="0.14" /> : null;
          })}
          {wash && <polygon points={wash.map((p) => p.join(',')).join(' ')} fill="var(--chart-warn)" opacity="0.16" />}
          {today !== null && <g><line x1={xAt(today)} x2={xAt(today)} y1={PAD.top} y2={base} className="stroke-rule-strong" strokeDasharray="2 3" /><text x={xAt(today)} y={PAD.top - 1} textAnchor="middle" className="fill-faint">Today</text></g>}
          {active !== null && <line x1={xAt(active)} x2={xAt(active)} y1={PAD.top} y2={base} className="stroke-ink" opacity="0.35" />}
          {series.map((s) => <path key={s.id} d={path(xy(s), !!s.step)} fill="none" className={s.swatch.tone} stroke="currentColor" strokeWidth={s.light ? 1.5 : 2} strokeLinejoin="round" strokeLinecap="round" />)}
          {series.map((s) => {
            const at = s.values.findLastIndex((v) => v !== null);
            const i = active ?? at;
            return i >= 0 && s.values[i] !== null ? <circle key={`d-${s.id}`} cx={xAt(i)} cy={base - y(s.values[i]!)} r={4} className={s.swatch.tone} fill="currentColor" stroke="var(--bubble)" strokeWidth={2} /> : null;
          })}
          {placed.map((e) => <text key={`e-${e.s.id}`} x={xAt(e.at) + 10 * side} y={e.y} dy="0.32em" textAnchor={anchor('start')} className="fill-ink">{e.text}</text>)}
          {gap && !narrow && wash && upper && lower && upper.values.at(-1) !== null && lower.values.at(-1) !== null && (upper.values.at(-1)! - lower.values.at(-1)!) > 0 && (
            <text x={xAt(n - 1) + 10 * side} y={base - y((upper.values.at(-1)! + lower.values.at(-1)!) / 2)} dy="0.32em" textAnchor={anchor('start')} className="fill-muted">{gap.text}</text>
          )}
          {points.map((p, i) => shown(i) && <text key={p.label + i} x={xAt(i)} y={h - 6} textAnchor="middle" className="fill-faint">{p.label}</text>)}
          {points.map((p, i) => (
            <rect key={`s-${p.long}`} ref={(el) => { stops.current[i] = el; }} x={xAt(i) - band / 2} y={PAD.top} width={Math.max(band, 8)} height={plotH} fill="transparent" role="img" aria-label={describe(i)}
              tabIndex={i === cursor ? 0 : -1} className="outline-none" onFocus={() => { setActive(i); setCursor(i); setFocused(true); }} onBlur={() => { setActive(null); setFocused(false); }}
              onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onKeyDown={(e) => onKey(e, i)} />
          ))}
          {active !== null && focused && <rect x={xAt(active) - 1} y={PAD.top} width={2} height={plotH} className="pointer-events-none fill-live" />}
        </svg>
      )}
      {active !== null && width > 0 && (
        <ChartTip x={xAt(active)} width={width} title={points[active].long} total={null} note={null} hint={null}
          rows={series.map((s) => ({ swatch: s.swatch, label: s.label, value: s.values[active] === null ? null : format(s.values[active]!) }))} />
      )}
    </div>
  );
}
