// members: each group's files, its hub first. entities: the shared names its files hold between them, with how many hold each.
export interface NamingInput { members: string[][]; entities: { label: string; files: number }[][] }
export interface GroupName { name: string; terms: string[]; folders: string[] }

const TERMS = 2;
const FOLDERS = 2;
const MIN_LENGTH = 3;

const folderOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.');
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const segments = (folder: string, count: number) => folder.split('/').slice(-count).join('/');

// "web/src/features/sessions/ApprovalCard.tsx" -> folder words web, src, features, sessions; file words approval, card.
export function termsOf(path: string): { folder: string[]; file: string[] } {
  const parts = path.split('/');
  const stem = parts.pop()!.replace(/\.[^.]+$/, '');
  const split = (s: string) => s.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= MIN_LENGTH && !/^\d+$/.test(t));
  return { folder: [...new Set(parts.flatMap(split))], file: [...new Set(split(stem))] };
}

// The deepest folder holding more than half of the files, if any.
export function dominantFolder(files: string[]): string | null {
  const counts = new Map<string, number>();
  for (const f of files) for (let d = folderOf(f); d !== '.'; d = folderOf(d)) counts.set(d, (counts.get(d) ?? 0) + 1);
  const most = [...counts].filter(([, n]) => n > files.length / 2).sort((a, b) => b[0].split('/').length - a[0].split('/').length || b[1] - a[1] || a[0].localeCompare(b[0]));
  return most[0]?.[0] ?? null;
}

// A group is named by its dominant folder when most of its files share one, otherwise by its hub file and the words that set
// it apart: those most of its files carry and few files elsewhere do (share in group x log(all files / files carrying it)).
export function nameGroups(input: NamingInput): GroupName[] {
  const total = input.members.reduce((s, m) => s + m.length, 0) || 1;
  const carriers = new Map<string, number>();
  const counted = input.members.map((files, g) => {
    const counts = new Map<string, { n: number; label: string }>();
    const bump = (key: string, label: string, n = 1) => { const c = counts.get(key); if (c) c.n += n; else counts.set(key, { n, label }); };
    for (const file of files) { const t = termsOf(file); for (const w of new Set([...t.folder, ...t.file])) bump(w, w); }
    for (const e of input.entities[g] ?? []) bump(`\0${e.label.toLowerCase()}`, e.label, e.files);
    for (const [key, c] of counts) carriers.set(key, (carriers.get(key) ?? 0) + c.n);
    return counts;
  });
  const drafts = counted.map((counts, g) => {
    const files = input.members[g];
    const ranked = [...counts].map(([key, c]) => ({ label: c.label, score: (c.n / files.length) * Math.log(total / carriers.get(key)!) }))
      .filter((c) => c.score > 0).sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).map((c) => c.label);
    const folder = dominantFolder(files);
    const words = ranked.filter((w) => !(folder ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(w.toLowerCase()));
    const terms = ranked.slice(0, TERMS);
    const name = folder ? segments(folder, 1) : [nameOf(files[0]), words.slice(0, TERMS).join(', ')].filter(Boolean).join(' · ');
    return { name, folder, words, terms, folders: topFolders(files) };
  });
  const clash = (list: { name: string }[]) => { const seen = new Map<string, number>(); for (const d of list) seen.set(d.name, (seen.get(d.name) ?? 0) + 1); return (d: { name: string }) => seen.get(d.name)! > 1; };
  let dup = clash(drafts);
  for (const d of drafts) if (dup(d) && d.folder) d.name = segments(d.folder, 2);
  dup = clash(drafts);
  for (const d of drafts) if (dup(d) && d.words[0]) d.name = `${d.name} · ${d.words[0]}`;
  dup = clash(drafts);
  const nth = new Map<string, number>();
  return drafts.map((d) => {
    if (dup(d)) { const k = (nth.get(d.name) ?? 0) + 1; nth.set(d.name, k); return { name: k > 1 ? `${d.name} (${k})` : d.name, terms: d.terms, folders: d.folders }; }
    return { name: d.name, terms: d.terms, folders: d.folders };
  });
}

function topFolders(files: string[]): string[] {
  const counts = new Map<string, number>();
  for (const f of files) counts.set(folderOf(f), (counts.get(folderOf(f)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, FOLDERS).map(([f]) => f);
}
