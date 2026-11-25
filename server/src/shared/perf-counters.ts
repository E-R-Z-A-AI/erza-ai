const counts = new Map<string, number>();

export function countPerf(name: string): void { counts.set(name, (counts.get(name) ?? 0) + 1); }

export function perfCounts(): Record<string, number> { return Object.fromEntries(counts); }
