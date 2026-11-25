import fs from 'node:fs';
import path from 'node:path';
import type { ConvertDeps } from '../../server/src/features/external-import/convert/convert.ts';
import { convertFile, registryDeps } from '../../server/src/features/external-import/convert/registry.ts';
import type { Compile } from '../../server/src/features/external-import/expression/translate.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { celLibrary } from '../../server/src/features/workflows/expression/cel-functions.ts';

export const library = celLibrary({ valueChars: 10_000, listItems: 1_000, regexChars: 200, regexStates: 500, jsonDepth: 20 });
export const lang = celLanguage(2_000, library);
export const compile: Compile = (src) => { const r = lang.compile(src); return r.ok ? { ok: true } : { ok: false, error: r.error }; };

const ACTIONS: Record<string, string[]> = { slack: ['post-message'], gmail: ['send-email', 'search-messages'], github: ['create-issue'] };

export const deps = (over: Partial<ConvertDeps> = {}): ConvertDeps & { nodes: number } => ({
  ...registryDeps, compile, actions: (s) => ACTIONS[s] ?? null, late: () => false, nodes: 300,
  limits: { exprChars: 2_000, exprDepth: 24, codeLevel: 3, reportNotes: 20, notes: 50, noteChars: 2_000 },
  ...over,
});

export const fixture = (name: string): unknown => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'external-import', `${name}.json`), 'utf8'));
export const convert = (raw: unknown, over: Partial<ConvertDeps> = {}) => convertFile(raw, undefined, deps(over));
export const nodeOf = (def: { nodes: { id: string; type: string; config: unknown }[] }, id: string) => def.nodes.find((n) => n.id === id)!;
