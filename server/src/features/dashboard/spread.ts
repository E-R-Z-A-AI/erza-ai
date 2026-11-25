// The median and the 90th percentile, nearest-rank: a long tail shows without one outlier setting the median.
export function spread(values: number[]): { count: number; median: number | null; p90: number | null } {
  if (!values.length) return { count: 0, median: null, p90: null };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
  return { count: sorted.length, median: at(0.5), p90: at(0.9) };
}
