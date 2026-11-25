export type Probe = { kind: 'ok' } | { kind: 'http'; status: number } | { kind: 'network' };

// Any HTTP answer other than a plain 2xx proves a new bridge (it forgot this browser); a 2xx counts only once the old one was seen gone.
export function bridgeAnswer(probe: Probe, wentDown: boolean): { back: boolean; wentDown: boolean } {
  if (probe.kind === 'network') return { back: false, wentDown: true };
  if (probe.kind === 'http') return { back: true, wentDown };
  return { back: wentDown, wentDown };
}
