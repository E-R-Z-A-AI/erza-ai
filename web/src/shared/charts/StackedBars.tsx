import { useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { cx } from '../ui.tsx';
import { MarkDefs, markFill } from './Marks.tsx';
import { labelEvery, linear, ticks } from './scale.ts';
import { ChartTip } from './ChartTip.tsx';
import type { Bucket, Series } from './types.ts';
import { useRtl } from './useRtl.ts';
import { useWidth } from './useWidth.ts';

export interface StackedBarsProps {
  label: string;
  buckets: Bucket[];
  series: Series[];
  format: (n: number) => string;
  // How an axis tick is written, when it differs from a value.
  tick?: (n: number) => string;
  // gaps: why a bucket's value is unknown (a runtime that reports no cost), drawn as a dashed stub, never as zero.
  gaps?: (string | null)[];
  selected?: number | null;
  onSelect?: (bucket: number, seriesId: string | null) => void;
  // caps: one short value per bucket in a row above the plot, so a value never lands on a mark. limits: a tick per bucket.
  selectHint?: string;
  caps?: string[];
  limits?: (number | null)[];
  height?: number;
}

const NARROW = 520;
const PAD = { top: 8, right: 4, bottom: 20 };
const TICK_CHAR_PX = 6.4;
const CAP_ROW = 16;

// Bars from a zero baseline, stacked in series order; every bucket is a focusable stop with its exact values.
export function StackedBars({ label, buckets, series, format, tick = format, gaps, selected = null, onSelect, selectHint = 'Click or press Enter for the chats behind it', caps, limits, height }: StackedBarsProps) {
  const [box, width] = useWidth<HTMLDivElement>();
  const rtl = useRtl(box);
  const prefix = useId().replace(/:/g, '');
  const stops = useRef<(SVGRectElement | null)[]>([]);
  const n = buckets.length;
  const totals = buckets.map((_, i) => series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
  const lastWithData = Math.max(0, totals.findLastIndex((t) => t > 0));
  const [active, setActive] = useState<number | null>(null);
  const [cursor, setCursor] = useState(lastWithData);
  const [focused, setFocused] = useState(false);

  const narrow = width < NARROW;
  const h = height ?? (narrow ? 140 : 176);
  const yTicks = ticks(Math.max(0, ...totals), narrow ? 2 : 4);
  const left = Math.ceil(Math.max(...yTicks.map((v) => tick(v).length)) * TICK_CHAR_PX) + 10;
  const plotW = Math.max(0, width - left - PAD.right);
  const top = PAD.top + (caps ? CAP_ROW : 0);
  const plotH = h - top - PAD.bottom;
  const band = n ? plotW / n : 0;
  const barW = Math.max(1.5, Math.min(band * 0.68, 30));
  const y = linear(yTicks.at(-1)!, plotH);
  const base = top + plotH;
  const px = (x: number, w = 0) => (rtl ? width - x - w : x);
  const anchor = (a: 'start' | 'end') => (rtl ? (a === 'end' ? 'start' : 'end') : a);
  const shown = labelEvery(n, Math.max(2, Math.floor(plotW / (narrow ? 52 : 64))));
  const before = buckets.filter((b) => b.before).length;

  const move = (i: number) => { const next = Math.max(0, Math.min(n - 1, i)); setCursor(next); stops.current[next]?.focus(); };
  const onKey = (e: KeyboardEvent, i: number) => {
    const to = { [rtl ? 'ArrowLeft' : 'ArrowRight']: i + 1, [rtl ? 'ArrowRight' : 'ArrowLeft']: i - 1, Home: 0, End: n - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); move(to); return; }
    if (onSelect && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect(i, null); }
  };
  // The segment under the pointer, so a click on one outcome opens only those sessions.
  const segmentAt = (e: MouseEvent<SVGRectElement>, i: number): string | null => {
    const svg = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!svg) return null;
    const fromBase = base - (e.clientY - svg.top);
    let acc = 0;
    for (const s of series) { const v = s.values[i] ?? 0; if (v > 0 && fromBase >= y(acc) && fromBase <= y(acc + v)) return s.id; acc += v; }
    return null;
  };
  const describe = (i: number) => {
    const b = buckets[i];
    if (b.before) return `${b.long}: no record`;
    const parts = series.filter((s) => (s.values[i] ?? 0) > 0).map((s) => `${s.label} ${format(s.values[i]!)}`);
    return `${b.long}: ${parts.length ? parts.join(', ') : gaps?.[i] ?? 'none'}`;
  };

  return (
    <div ref={box} className="relative min-w-0">
      {width > 0 && (
        <svg width={width} height={h} role="group" aria-label={label} className="block overflow-visible text-[11px] [direction:ltr]">
          <MarkDefs swatches={series.map((s) => s.swatch)} prefix={prefix} />
          <defs>
            <pattern id={`${prefix}-none`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)" className="text-rule-strong">
              <rect width="1" height="5" fill="currentColor" />
            </pattern>
          </defs>
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={px(left)} x2={px(width - PAD.right)} y1={base - y(v)} y2={base - y(v)} className={v === 0 ? 'stroke-rule-strong' : 'stroke-rule'} strokeDasharray={v === 0 ? undefined : '2 3'} />
              <text x={px(left - 6)} y={base - y(v)} dy="0.32em" textAnchor={anchor('end')} className="fill-faint">{tick(v)}</text>
            </g>
          ))}
          {caps && buckets.map((b, i) => shown(i) && <text key={`cap-${b.start}`} x={px(left + band * (i + 0.5))} y={PAD.top + 8} textAnchor="middle" className="fill-ink font-medium tabular-nums">{caps[i]}</text>)}
          {before > 0 && (
            <g>
              <rect x={px(left, band * before)} y={top} width={band * before} height={plotH} fill={`url(#${prefix}-none)`} opacity="0.6" />
              {band * before > 64 && <text x={px(left + (band * before) / 2)} y={top + 12} textAnchor="middle" className="fill-faint">No record</text>}
            </g>
          )}
          {active !== null && <rect x={px(left + band * active, band)} y={top} width={band} height={plotH} className="fill-raised" opacity="0.9" />}
          {buckets.map((b, i) => {
            const x = px(left + band * i + (band - barW) / 2, barW);
            let acc = 0;
            return (
              <g key={b.start}>
                {series.map((s) => {
                  const v = s.values[i] ?? 0;
                  if (v <= 0) return null;
                  const y0 = y(acc);
                  acc += v;
                  const hgt = Math.max(1, y(acc) - y0 - (acc < totals[i] ? 1 : 0));
                  return <rect key={s.id} x={x} y={base - y0 - hgt} width={barW} height={hgt} rx={barW > 6 && acc === totals[i] ? 1.5 : 0} className={s.swatch.tone} fill={markFill(prefix, s.swatch)} />;
                })}
                {limits?.[i] != null && <line x1={x - 3} x2={x + barW + 3} y1={base - y(limits[i]!)} y2={base - y(limits[i]!)} className="stroke-ink" strokeWidth={2} />}
                {totals[i] === 0 && gaps?.[i] && <rect x={x + 0.5} y={base - 6} width={Math.max(1, barW - 1)} height={5} fill="none" className="stroke-faint" strokeDasharray="2 2" />}
                {selected === i && <rect x={px(left + band * i + 1, Math.max(2, band - 2))} y={base + 1} width={Math.max(2, band - 2)} height={2} className="fill-live" />}
                {shown(i) && <text x={px(left + band * (i + 0.5))} y={h - 5} textAnchor="middle" className={selected === i ? 'fill-ink' : 'fill-faint'}>{b.label}</text>}
              </g>
            );
          })}
          {buckets.map((b, i) => (
            <rect key={`stop-${b.start}`} ref={(el) => { stops.current[i] = el; }} x={px(left + band * i, band)} y={top} width={band} height={plotH} fill="transparent"
              tabIndex={i === cursor ? 0 : -1} role={onSelect ? 'button' : 'img'} aria-label={describe(i)} aria-pressed={onSelect ? selected === i : undefined}
              className={cx('outline-none', onSelect && !b.before && 'cursor-pointer')}
              onFocus={() => { setActive(i); setCursor(i); setFocused(true); }} onBlur={() => { setActive(null); setFocused(false); }}
              onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}
              onClick={(e) => { if (onSelect && !b.before) onSelect(i, segmentAt(e, i)); }}
              onKeyDown={(e) => onKey(e, i)} />
          ))}
          {active !== null && focused && <rect x={px(left + band * active + 0.5, band - 1)} y={top + 0.5} width={band - 1} height={plotH - 1} fill="none" className="pointer-events-none stroke-live" strokeWidth={1.5} rx="3" />}
        </svg>
      )}
      {active !== null && width > 0 && (
        <ChartTip x={px(left + band * (active + 0.5))} width={width} title={buckets[active].long}
          rows={buckets[active].before ? [] : series.map((s) => ({ swatch: s.swatch, label: s.label, value: s.values[active] === null ? null : format(s.values[active] ?? 0) }))}
          total={series.length > 1 && !buckets[active].before ? format(totals[active]) : null}
          note={buckets[active].before ? 'ERZA has no record this far back.' : totals[active] === 0 ? gaps?.[active] ?? null : null}
          hint={onSelect && !buckets[active].before ? selectHint : null} />
      )}
    </div>
  );
}
