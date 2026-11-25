import fs from 'node:fs';
import path from 'node:path';
import { LAYERS, TARGET_LAYERS, TARGET_TOTAL, splitOf, type EvalQuestion, type Layer } from './schema.ts';

export interface Validation { errors: string[]; questions: EvalQuestion[]; table: string }

const str = (v: unknown) => typeof v === 'string' && v.trim().length > 0;

function checkRow(r: Record<string, unknown>, at: string, corpus: string | null): string[] {
  const e: string[] = [];
  for (const f of ['id', 'q', 'author']) if (!str(r[f])) e.push(`${at}: ${f} is required`);
  if (!LAYERS.includes(r.layer as Layer)) e.push(`${at}: layer must be one of ${LAYERS.join(', ')}`);
  if (r.lang !== 'en' && r.lang !== 'ar') e.push(`${at}: lang must be en or ar`);
  if (r.lang === 'ar' && r.layer !== 'broken-before-repair') e.push(`${at}: Arabic is allowed only in broken-before-repair`);
  if (str(r.id) && r.split !== splitOf(r.id as string)) e.push(`${at}: split must be ${splitOf(r.id as string)} (hash of id; frozen)`);
  if (r.layer === 'paraphrased' && !str(r.paraphrasedBy)) e.push(`${at}: paraphrased needs paraphrasedBy`);
  const ev = Array.isArray(r.evidence) ? (r.evidence as Record<string, unknown>[]) : null;
  if (!ev) return [...e, `${at}: evidence must be an array`];
  if (r.layer === 'unanswerable') {
    if (r.answer !== null) e.push(`${at}: unanswerable needs answer null`);
  } else {
    if (!str(r.answer)) e.push(`${at}: answer is required`);
    if (ev.length < 1) e.push(`${at}: needs at least one evidence item`);
  }
  if (r.layer === 'multi-hop' && ev.length < 2) e.push(`${at}: multi-hop needs at least 2 evidence items`);
  for (const item of ev) {
    if (!str(item.file)) { e.push(`${at}: evidence item without file`); continue; }
    if (item.page !== undefined && !(Number.isInteger(item.page) && (item.page as number) > 0)) e.push(`${at}: evidence page must be a positive integer`);
    if (corpus) {
      const full = path.resolve(corpus, item.file as string);
      if (path.relative(corpus, full).startsWith('..') || !fs.existsSync(full)) e.push(`${at}: evidence file not in corpus: ${item.file}`);
    }
  }
  return e;
}

export function validate(rows: unknown[], corpus: string | null): Validation {
  const errors: string[] = [];
  const ids = new Set<string>();
  const questions: EvalQuestion[] = [];
  rows.forEach((raw, i) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const at = `row ${i + 1}${str(r.id) ? ` (${r.id})` : ''}`;
    if (str(r.id)) {
      if (ids.has(r.id as string)) errors.push(`${at}: duplicate id`);
      ids.add(r.id as string);
    }
    const rowErrors = checkRow(r, at, corpus);
    errors.push(...rowErrors);
    if (!rowErrors.length) questions.push(r as unknown as EvalQuestion);
  });
  return { errors, questions, table: coverage(rows as Partial<EvalQuestion>[]) };
}

export function coverage(rows: Partial<EvalQuestion>[]): string {
  const count = (list: Partial<EvalQuestion>[], split: string) => list.filter((r) => r.split === split).length;
  const line = (name: string, list: Partial<EvalQuestion>[], target: string) =>
    `${name.padEnd(22)} ${String(list.length).padStart(5)} ${String(count(list, 'dev')).padStart(5)} ${String(count(list, 'test')).padStart(5)}   ${target}`;
  const out = [`${'layer'.padEnd(22)} ${'total'.padStart(5)} ${'dev'.padStart(5)} ${'test'.padStart(5)}   target (suggested)`];
  for (const layer of LAYERS) out.push(line(layer, rows.filter((r) => r.layer === layer), String(TARGET_LAYERS[layer])));
  out.push(line('English total', rows.filter((r) => r.lang === 'en'), `${TARGET_TOTAL.min}-${TARGET_TOTAL.max}, half held out`));
  out.push(`Arabic (repair slice only): ${rows.filter((r) => r.lang === 'ar').length}`);
  return out.join('\n');
}
