// Fetches the official node.exe the installed app runs its server on, checked against the published SHA-256 list.
// Run: node desktop/package/fetch-node.ts <output folder>
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pin from './node.json' with { type: 'json' };

// The SHA-256 SHASUMS256.txt lists for one file, or null.
export function checksumFor(shasums: string, file: string): string | null {
  for (const line of shasums.split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(\S+)$/i.exec(line.trim());
    if (m && m[2] === file) return m[1].toLowerCase();
  }
  return null;
}

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

async function get(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function fetchNode(outDir: string): Promise<string> {
  const base = `${pin.dist}/v${pin.version}`;
  const expected = checksumFor(new TextDecoder().decode(await get(`${base}/SHASUMS256.txt`)), pin.file);
  if (!expected) throw new Error(`SHASUMS256.txt for ${pin.version} does not list ${pin.file}`);
  const exe = await get(`${base}/${pin.file}`);
  const actual = sha256(exe);
  if (actual !== expected) throw new Error(`node.exe ${pin.version} has SHA-256 ${actual}, the published list says ${expected}; not used.`);
  fs.mkdirSync(outDir, { recursive: true });
  const target = path.join(outDir, 'node.exe');
  fs.writeFileSync(target, exe);
  return `node.exe ${pin.version}, SHA-256 ${actual} matches ${base}/SHASUMS256.txt`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const out = process.argv[2];
  if (!out) { console.error('Usage: node desktop/package/fetch-node.ts <output folder>'); process.exit(1); }
  fetchNode(out).then((line) => console.log(line), (e: Error) => { console.error(e.message); process.exit(1); });
}
