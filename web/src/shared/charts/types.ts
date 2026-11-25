// How a series is drawn: tone is a text-* class whose colour the mark takes; the mark keeps series apart without colour.
export type Mark = 'solid' | 'hatch' | 'dots';
export interface Swatch { tone: string; mark: Mark }
export interface Series { id: string; label: string; values: (number | null)[]; swatch: Swatch }

// before: the bucket lies before the records start, so it has no record rather than nothing.
export interface Bucket { start: string; end: string; label: string; long: string; before: boolean }

export type ChartState = { kind: 'ok' } | { kind: 'empty'; text: string };
