import { DAY_MS } from '../../shared/time.ts';
const formats = new Map<string, Intl.DateTimeFormat>();

export const machineZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function zoneProblem(zone: unknown): string | null {
  if (typeof zone !== 'string' || !zone.trim()) return 'timeZone must be a time zone name such as Europe/Berlin.';
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return null; } catch { return `${zone} is not a time zone this computer knows; use a name such as Europe/Berlin.`; }
}

// The wall clock of a zone at an instant, written as if it were a UTC time.
function wall(t: number, zone: string): number {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formats.set(zone, f);
  }
  const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

// The calendar day an instant falls on in a zone, as a UTC midnight.
export const zonedDay = (t: Date, zone: string): Date => { const w = new Date(wall(t.getTime(), zone)); return new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate())); };

// When a wall-clock time happens in a zone. A time the clocks skip moves on by the gap; a time they repeat is its first occurrence.
export function zonedTime(day: Date, hh: number, mm: number, zone: string): Date {
  const target = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hh, mm);
  const before = wall(target - DAY_MS, zone) - (target - DAY_MS);
  const after = wall(target + DAY_MS, zone) - (target + DAY_MS);
  const fits = [target - before, target - after].filter((t) => wall(t, zone) === target);
  return new Date(fits.length ? Math.min(...fits) : target - before);
}
