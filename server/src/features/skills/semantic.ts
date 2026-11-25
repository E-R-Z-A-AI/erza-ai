import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SkillSemanticStatus, SkillSummary } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { EmbeddingService } from '../models/index.ts';

interface VectorFile { service: string; entries: Record<string, { fp: string; v: string }> }

const fingerprint = (s: SkillSummary) => createHash('sha256').update(`${s.name}\n${s.description}`).digest('hex').slice(0, 16);
const textOf = (s: SkillSummary) => `${s.name}\n${s.description}`;

function unit(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}

const pack = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64');
const unpack = (s: string) => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };

// Skill description vectors, built in the background and kept on disk; a request never waits for a catalog embed.
export class SkillVectors {
  private readonly config: Config;
  private readonly service: () => EmbeddingService | null;
  private readonly vectors = new Map<string, { fp: string; v: Float32Array }>();
  private loadedFor: string | null = null;
  private building: Promise<void> | null = null;
  private failedAt = 0;

  constructor(config: Config, service: () => EmbeddingService | null) {
    this.config = config;
    this.service = service;
  }

  status(skills: SkillSummary[]): SkillSemanticStatus {
    const svc = this.service();
    if (!svc) return { state: 'off', service: null, vectors: 0, skills: skills.length };
    this.load(svc);
    const have = skills.filter((s) => this.vectors.get(s.id)?.fp === fingerprint(s)).length;
    const failed = !this.building && Date.now() - this.failedAt < this.config.skillEmbedRetryMs;
    return { state: have === skills.length ? 'ready' : failed ? 'failed' : 'indexing', service: svc.id, vectors: have, skills: skills.length };
  }

  ensure(skills: SkillSummary[]): void {
    const svc = this.service();
    if (!svc || this.building || Date.now() - this.failedAt < this.config.skillEmbedRetryMs) return;
    this.load(svc);
    const todo = skills.filter((s) => this.vectors.get(s.id)?.fp !== fingerprint(s));
    const live = new Set(skills.map((s) => s.id));
    const stale = [...this.vectors.keys()].filter((id) => !live.has(id));
    if (todo.length === 0 && stale.length === 0) return;
    for (const id of stale) this.vectors.delete(id);
    this.building = this.build(svc, todo).catch(() => { this.failedAt = Date.now(); }).finally(() => { this.building = null; });
  }

  // Null until every skill has a vector, so the fused ranking never mixes covered and uncovered skills.
  async scores(skills: SkillSummary[], prompt: string): Promise<Map<string, number> | null> {
    const svc = this.service();
    if (!svc) return null;
    this.ensure(skills);
    if (this.status(skills).state !== 'ready') return null;
    try {
      const [raw] = await svc.embed([prompt], 'query', AbortSignal.timeout(this.config.skillEmbedTimeoutMs));
      if (!raw || raw.length !== svc.dimensions) return null;
      const q = unit(raw);
      const out = new Map<string, number>();
      for (const s of skills) {
        const v = this.vectors.get(s.id)!.v;
        let dot = 0;
        for (let i = 0; i < q.length; i++) dot += q[i] * v[i];
        out.set(s.id, dot);
      }
      return out;
    } catch { return null; }
  }

  private async build(svc: EmbeddingService, todo: SkillSummary[]): Promise<void> {
    for (let i = 0; i < todo.length; i += this.config.skillEmbedBatch) {
      const batch = todo.slice(i, i + this.config.skillEmbedBatch);
      const out = await svc.embed(batch.map(textOf), 'document');
      if (out.length !== batch.length || out.some((v) => v.length !== svc.dimensions)) throw new Error('embedding service returned unexpected vectors');
      batch.forEach((s, j) => this.vectors.set(s.id, { fp: fingerprint(s), v: unit(out[j]) }));
    }
    this.save(svc);
  }

  private load(svc: EmbeddingService): void {
    if (this.loadedFor === svc.id) return;
    this.vectors.clear();
    this.loadedFor = svc.id;
    try {
      const file = JSON.parse(fs.readFileSync(this.config.skillVectorsFile, 'utf8')) as VectorFile;
      if (file.service !== svc.id) return;
      for (const [id, e] of Object.entries(file.entries)) {
        const v = unpack(e.v);
        if (v.length === svc.dimensions) this.vectors.set(id, { fp: e.fp, v });
      }
    } catch { /* no usable file: everything is embedded again */ }
  }

  private save(svc: EmbeddingService): void {
    const file: VectorFile = { service: svc.id, entries: Object.fromEntries([...this.vectors].map(([id, e]) => [id, { fp: e.fp, v: pack(e.v) }])) };
    try {
      fs.mkdirSync(path.dirname(this.config.skillVectorsFile), { recursive: true });
      const tmp = `${this.config.skillVectorsFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(file));
      fs.renameSync(tmp, this.config.skillVectorsFile);
    } catch { /* kept in memory; written again after the next build */ }
  }
}
