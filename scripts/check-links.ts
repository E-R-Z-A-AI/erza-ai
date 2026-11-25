// Checks that every relative link and image in README*.md and docs/**/*.md points at a file that exists,
// and that a #heading in a link to a markdown file names a real heading. Run: node scripts/check-links.ts
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

export interface LinkProblem { file: string; target: string; reason: string }

// The same rule as GitHub and the in-app guide (web/src/shared/Markdown.tsx headingSlug).
export const headingSlug = (text: string): string => text.trim().toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

const withoutCode = (text: string) => text.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');

export function anchorsOf(text: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const m of withoutCode(text).matchAll(/^#{1,6}\s+(.+)$/gm)) {
    const base = headingSlug(m[1].replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1'));
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
}

export function targetsOf(text: string): string[] {
  const body = withoutCode(text);
  return [
    ...[...body.matchAll(/!?\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]),
    ...[...body.matchAll(/<(?:img|source)\s[^>]*?(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]),
    ...[...body.matchAll(/<a\s[^>]*?href="([^"]+)"/g)].map((m) => m[1]),
  ];
}

export function checkFile(file: string): LinkProblem[] {
  const text = fs.readFileSync(file, 'utf8');
  const problems: LinkProblem[] = [];
  for (const target of targetsOf(text)) {
    if (/^(https?:|mailto:)/.test(target)) continue;
    const [rawPath, anchor] = target.split('#');
    const dest = rawPath ? path.resolve(path.dirname(file), decodeURIComponent(rawPath)) : file;
    if (!fs.existsSync(dest)) { problems.push({ file, target, reason: 'no such file' }); continue; }
    if (anchor && dest.endsWith('.md') && !anchorsOf(fs.readFileSync(dest, 'utf8')).has(anchor)) problems.push({ file, target, reason: 'no such heading' });
  }
  return problems;
}

export function markdownFiles(root = ROOT): string[] {
  const docs = path.join(root, 'docs');
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []));
  return [...fs.readdirSync(root).filter((n) => /^README.*\.md$/.test(n)).map((n) => path.join(root, n)), ...(fs.existsSync(docs) ? walk(docs) : [])];
}

if (import.meta.main) {
  const files = markdownFiles();
  const problems = files.flatMap(checkFile);
  for (const p of problems) console.error(`${path.relative(ROOT, p.file)}: ${p.target} (${p.reason})`);
  console.log(`${files.length} files checked, ${problems.length} broken link${problems.length === 1 ? '' : 's'}.`);
  process.exitCode = problems.length ? 1 : 0;
}
