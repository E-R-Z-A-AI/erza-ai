import { useRef } from 'react';
import { linear } from './scale.ts';
import { useRtl } from './useRtl.ts';

// A small bar per bucket from a zero baseline, for a count that sits beside its own written total.
export function MiniBars({ values, label, width = 140, height = 28 }: { values: number[]; label: string; width?: number; height?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const rtl = useRtl(ref);
  if (!values.length) return null;
  const y = linear(Math.max(1, ...values), height - 1);
  const band = width / values.length;
  const bar = Math.max(1, band * 0.62);
  return (
    <svg ref={ref} role="img" aria-label={label} width={width} height={height} className="block shrink-0">
      <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} className="stroke-rule-strong" />
      {values.map((v, i) => v > 0 && <rect key={i} x={(rtl ? values.length - 1 - i : i) * band + (band - bar) / 2} y={height - 1 - y(v)} width={bar} height={y(v)} rx={bar > 4 ? 1 : 0} className="fill-chart-2" />)}
    </svg>
  );
}
