// Round tick steps: 1, 2 or 5 times a power of ten, so axis labels read as plain numbers.
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || count < 1) return 1;
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}

// Ticks from zero up to a round top at or above max; bars always start at zero.
export function ticks(max: number, count: number): number[] {
  if (!(max > 0)) return [0, 1];
  const step = niceStep(max, count);
  const top = Math.ceil(max / step - 1e-9) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

export const linear = (domainMax: number, rangeMax: number) => (v: number): number => (domainMax > 0 ? (v / domainMax) * rangeMax : 0);

// Which of n labels to print so that at most `room` show, always including the first and last.
export function labelEvery(n: number, room: number): (i: number) => boolean {
  if (n <= room) return () => true;
  const step = Math.ceil((n - 1) / Math.max(1, room - 1));
  return (i) => i === n - 1 || (i % step === 0 && n - 1 - i >= step / 2);
}

// Which labels keep their place when they sit at these heights: sorted by height, one that would touch the one before it is dropped.
export function keepApart(ys: readonly number[], gap: number): number[] {
  const order = ys.map((y, i) => [y, i] as const).sort((a, b) => a[0] - b[0]);
  const kept: number[] = [];
  let last = -Infinity;
  for (const [y, i] of order) if (y - last >= gap) { kept.push(i); last = y; }
  return kept.sort((a, b) => a - b);
}
