import fs from 'node:fs';

interface Hook { command?: unknown; args?: unknown }

const asObject = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const keyOf = (h: Hook): string => [h.command, ...(Array.isArray(h.args) ? h.args : [])].filter((x) => x != null).join(' ');
const hooksOf = (doc: Record<string, unknown>): Hook[] => Object.values(asObject(doc.hooks) ?? {}).flatMap((groups) => (Array.isArray(groups) ? groups : []).flatMap((g) => (Array.isArray(asObject(g)?.hooks) ? asObject(g)!.hooks as Hook[] : [])));
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

function parse(file: string): Record<string, unknown> | null {
  try { return asObject(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''))); } catch { return null; }
}

// True when install.ps1's wiring merge would leave the file as it is: every hook of the kit present as the kit states
// it, none of the kit's superseded commands left, every deny rule present. Anything unreadable counts as a change.
export function wiringUpToDate(kitFile: string, targetFile: string, kitHookNames: readonly string[]): boolean {
  const kit = parse(kitFile);
  const target = parse(targetFile);
  if (!kit || !target) return false;
  const current = new Map(hooksOf(kit).map((h) => [keyOf(h), h]));
  const present = new Map(hooksOf(target).map((h) => [keyOf(h), h]));
  for (const [key, hook] of current) if (!present.has(key) || canon(present.get(key)) !== canon(hook)) return false;
  const isKit = (key: string) => kitHookNames.some((n) => key.includes(`hooks/${n}.ps1`) || key.includes(`harness-hook ${n}`));
  for (const key of present.keys()) if (!current.has(key) && isKit(key)) return false;
  const deny = asObject(kit.permissions)?.deny;
  const have = asObject(target.permissions)?.deny;
  return !Array.isArray(deny) || deny.every((d) => Array.isArray(have) && have.includes(d));
}
