const DAY_S = 86_400;
const WEEK_S = 7 * DAY_S;

// Every date on screen: relative within a week, past or future, then the day; the exact moment is `exactly`.
export function when(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  // A bare day has no time: read as midnight UTC it can land in the future, so name the local day instead.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-').map(Number);
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(y, m - 1, d).getTime()) / (DAY_S * 1000));
    if (days === 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days > 1 && days < 7) return `${days} days ago`;
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const ahead = date.getTime() > now;
  const seconds = Math.round(Math.abs(now - date.getTime()) / 1000);
  const rel = (n: number, unit: string) => (ahead ? `in ${n} ${unit}` : `${n} ${unit} ago`);
  if (seconds < 45) return ahead ? 'in under a minute' : 'just now';
  if (seconds < 3600) return rel(Math.max(1, Math.round(seconds / 60)), 'min');
  if (seconds < DAY_S) return rel(Math.round(seconds / 3600), 'h');
  if (seconds < WEEK_S) { const days = Math.round(seconds / DAY_S); return rel(days, days === 1 ? 'day' : 'days'); }
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function exactly(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// A file's name, and its folder cut in the middle to about `max` characters so both ends stay readable.
export function splitPath(path: string, max: number): { name: string; folder: string } {
  const trimmed = path.replace(/(?<=.)[\\/]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  const name = trimmed.slice(cut + 1) || trimmed;
  const folder = cut > 0 ? trimmed.slice(0, cut) : cut === 0 ? trimmed[0] : '';
  if (folder.length <= max) return { name, folder };
  const parts = folder.split(/(?=[\\/])/);
  let head = parts[0] + (parts[1]?.[0] ?? '');
  let tail = '';
  for (let i = parts.length - 1; i > 0 && head.length + parts[i].length + tail.length + 1 <= max; i--) tail = parts[i] + tail;
  if (!tail) {
    const keep = Math.max(1, Math.floor((max - 1) / 2));
    return { name, folder: `${folder.slice(0, keep)}…${folder.slice(-keep)}` };
  }
  if (head.length + tail.length + 1 > max) head = head.slice(0, Math.max(1, max - tail.length - 1));
  return { name, folder: `${head}…${tail}` };
}

// Whole seconds for a counter that ticks: a tenth that changes every frame reads as noise.
export const ticking = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

export function duration(ms: number | null | undefined): string {
  if (ms == null) return '';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  // Round once, then split, so 119.6 s reads 2 min 0 s and never 1 min 60 s.
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

// English plurals for the words the app counts: entry → entries, address → addresses, file → files.
const many = (word: string): string => (/[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : /(s|x|z|ch|sh)$/.test(word) ? `${word}es` : `${word}s`);
export const plural = (n: number, word: string): string => `${n.toLocaleString()} ${n === 1 ? word : many(word)}`;

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10_240 ? 1 : 0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

// Setting names travel in parentheses; the sentence reads without them, and Details can show the full text.
export const withoutSettingNames = (text: string): string => text.replace(/\s*\([^()]*ACC_[^()]*\)/g, '');
export const settingNamesIn = (text: string): string[] => [...text.matchAll(/\(([^()]*ACC_[^()]*)\)/g)].map((m) => m[1]!);
