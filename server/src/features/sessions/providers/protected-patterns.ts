// Turns the protected places (a name anywhere, or a folder) into regular expressions over a CLI's JSON-encoded tool arguments.
const SEP = String.raw`(?:/|\\\\)`;
const SPECIAL = /[.+?^${}()|[\]\\]/g;
const SLASHES = /[\\/]+/;
const ROOTED = /^[\\/]/;
const ANY_SEP = /[\\/]/;

const piece = (text: string, insensitive: boolean): string => text.split('*').map((part) => part.replace(SPECIAL, (c) => `\\${c}`)
  .replace(/[A-Za-z]/g, (c) => (insensitive ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c))).join('[^"/\\\\]*');

export function pathFragment(entry: string, insensitive: boolean): string {
  const parts = entry.split(SLASHES).filter(Boolean).map((p) => piece(p, insensitive));
  return (ROOTED.test(entry) ? SEP : '') + parts.join(SEP);
}

// `"<key>":"<path>"` for each entry that names a file anywhere (no slash) or a folder with all that is under it. A !name entry is left out, which only makes this stricter.
export function writeTargetPatterns(entries: string[], key: string, insensitive: boolean): string[] {
  return entries.filter((e) => e && !e.startsWith('!')).map((entry) => {
    const named = !ANY_SEP.test(entry);
    const absolute = ROOTED.test(entry) || /^[A-Za-z]:/.test(entry);
    const before = named || !absolute ? `(?:[^"]*${SEP})?` : '';
    const after = named ? '' : `(?:${SEP}[^"]*)?`;
    return `"${key}":"${before}${pathFragment(entry, insensitive)}${after}"`;
  });
}

// A folder named anywhere in the arguments: a read of it is refused.
export const anywhere = (folder: string, insensitive: boolean): string => `${pathFragment(folder, insensitive)}(?:${SEP}|")`;

// A protected place named anywhere in a read tool's arguments (a path, a list of paths or a glob); a !name entry is left out, which only makes this stricter.
export const readTargetPatterns = (entries: string[], insensitive: boolean): string[] => entries.filter((e) => e && !e.startsWith('!')).map((entry) => {
  const named = !ANY_SEP.test(entry);
  return `${named ? `(?:"|${SEP})` : ''}${pathFragment(entry, insensitive)}(?:${SEP}|")`;
});
