import fs from 'node:fs';
import type { Layer, Split } from './schema.ts';

export const VERDICTS = ['correct', 'partial', 'wrong', 'indeterminate', 'judge-error'] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface SampleRecord {
  commit: string;
  arm: string;
  id: string;
  layer: Layer;
  split: Split;
  k: number;
  any: boolean;
  complete: boolean;
  firstRank: number | null;
  cluster: string;
  overlap: number | null;
  ms: number;
  models: string[];
  tokens?: number;
  verdict?: Verdict;
}

export const writeRecords = (file: string, rows: SampleRecord[]) => fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');

export const readRecords = (file: string): SampleRecord[] =>
  fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as SampleRecord);

// One table cell is arm x layer x split; it must come from a single commit.
export function assertOneCommitPerCell(rows: SampleRecord[]): void {
  const seen = new Map<string, string>();
  for (const r of rows) {
    const cell = `${r.arm} | ${r.layer} | ${r.split}`;
    const had = seen.get(cell);
    if (had !== undefined && had !== r.commit) throw new Error(`cell "${cell}" mixes commits ${had.slice(0, 8)} and ${r.commit.slice(0, 8)}`);
    seen.set(cell, r.commit);
  }
}
