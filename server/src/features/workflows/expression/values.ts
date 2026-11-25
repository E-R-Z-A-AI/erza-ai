export const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'list' : typeof v);

export const same = (a: unknown, b: unknown): boolean => (typeof a === 'object' && a !== null) || (typeof b === 'object' && b !== null) ? JSON.stringify(a) === JSON.stringify(b) : a === b;

export const show = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));
