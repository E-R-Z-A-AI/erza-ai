import { createHash } from 'node:crypto';

export const LAYERS = ['literal', 'paraphrased', 'multi-hop', 'unanswerable', 'broken-before-repair'] as const;
export type Layer = (typeof LAYERS)[number];
export type Split = 'dev' | 'test';

export interface Evidence { file: string; page?: number; passage?: string }
export interface EvalQuestion {
  id: string;
  lang: 'en' | 'ar';
  layer: Layer;
  q: string;
  evidence: Evidence[];
  answer: string | null;
  split: Split;
  author: string;
  paraphrasedBy?: string;
}

export const TARGET_TOTAL = { min: 200, max: 300 };
export const TARGET_LAYERS: Record<Layer, number> = { literal: 70, paraphrased: 70, 'multi-hop': 40, unanswerable: 50, 'broken-before-repair': 20 };

export const splitOf = (id: string): Split => (createHash('sha256').update(id).digest().readUInt32BE(0) % 2 === 0 ? 'dev' : 'test');

export const parseJsonl = (text: string): { rows: unknown[]; errors: string[] } => {
  const rows: unknown[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    try { rows.push(JSON.parse(line)); } catch { errors.push(`line ${i + 1}: not valid JSON`); }
  });
  return { rows, errors };
};
