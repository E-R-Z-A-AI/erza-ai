import type { KnowledgeMediaState, ProjectKind } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { resolveInside } from '../../../shared/paths.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import { isSensitive } from '../../artifacts/index.ts';
import type { ModelServices, OcrService, Transcriber, TranscriptSegment } from '../../models/index.ts';
import { LANE, type ModelLane } from './lane.ts';
import { SCANNED_PDF } from './pdf.ts';
import { toPassages } from './passages.ts';
import { type FileRow, IndexStore } from './store.ts';
import type { Unit } from './units.ts';

type Kind = 'ocr' | 'transcript';
export type MediaModels = Pick<ModelServices, 'ocr' | 'transcriber'>;
const MEDIA: Record<string, { mime: string; kind: Kind }> = {
  pdf: { mime: 'application/pdf', kind: 'ocr' },
  png: { mime: 'image/png', kind: 'ocr' },
  jpg: { mime: 'image/jpeg', kind: 'ocr' },
  jpeg: { mime: 'image/jpeg', kind: 'ocr' },
  webp: { mime: 'image/webp', kind: 'ocr' },
  tif: { mime: 'image/tiff', kind: 'ocr' },
  tiff: { mime: 'image/tiff', kind: 'ocr' },
  mp3: { mime: 'audio/mpeg', kind: 'transcript' },
  wav: { mime: 'audio/wav', kind: 'transcript' },
  m4a: { mime: 'audio/mp4', kind: 'transcript' },
  ogg: { mime: 'audio/ogg', kind: 'transcript' },
  flac: { mime: 'audio/flac', kind: 'transcript' },
  webm: { mime: 'video/webm', kind: 'transcript' },
  mp4: { mime: 'video/mp4', kind: 'transcript' },
  mov: { mime: 'video/quicktime', kind: 'transcript' },
};
const LABEL: Record<Kind, string> = { ocr: 'OCR', transcript: 'transcription' };
const WAITING: Record<Kind, string> = { ocr: 'Waiting to be read by the OCR service', transcript: 'Waiting to be transcribed' };
const NONE: Record<Kind, string> = { ocr: 'No OCR service configured', transcript: 'No transcription service configured' };
const SMALL_IMAGE = 'Too small to hold text worth reading';
const ON_REQUEST = 'An image in a software project: read on request, not in the background';
export interface MediaProject { id: string; path: string; kind?: ProjectKind }

type Plan = { skip: string } | { kind: 'ocr'; service: OcrService; mime: string } | { kind: 'transcript'; service: Transcriber; mime: string };

const takes = (accepts: readonly string[], mime: string, type: string) => accepts.includes(mime) || accepts.includes(type) || accepts.includes(`${mime.split('/')[0]}/*`);

// null: not read in the current setup, which with no OCR or transcription service is exactly as before they existed.
export function mediaPlan(models: MediaModels, type: string): Plan | null {
  const media = Object.hasOwn(MEDIA, type) ? MEDIA[type] : null;
  if (!media) return null;
  const ocr = models.ocr();
  const transcriber = models.transcriber();
  if (media.kind === 'ocr' && ocr && takes(ocr.accepts, media.mime, type)) return { kind: 'ocr', service: ocr, mime: media.mime };
  if (media.kind === 'transcript' && transcriber && takes(transcriber.accepts, media.mime, type)) return { kind: 'transcript', service: transcriber, mime: media.mime };
  if (media.kind === 'ocr' ? ocr : transcriber) return { skip: `The ${LABEL[media.kind]} service does not read .${type} files` };
  if (!ocr && !transcriber) return null;
  return { skip: NONE[media.kind] };
}

// The reason a changed media file is stored with until the queue has read it.
export const mediaWaiting = (plan: Plan): string => ('skip' in plan ? plan.skip : WAITING[plan.kind]);

// Pages split at form feeds, the page break plain-text converters emit.
function ocrUnits(markdown: string, type: string): Unit[] {
  const pages = type === 'pdf' ? markdown.split('\f') : [markdown];
  return pages.flatMap((page, i) => redactSecrets(page).text.split(/\r\n|\r|\n/).map((text) => ({ text, location: type === 'pdf' ? `page ${i + 1}` : 'image', group: type === 'pdf' ? String(i + 1) : '' })));
}

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const mmss = `${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mmss}` : mmss;
}

function transcriptUnits(result: { text: string; segments: TranscriptSegment[] }): Unit[] {
  const segments = result.segments.length ? result.segments : [{ startMs: 0, endMs: 0, speaker: null, text: result.text }];
  return segments.map((s) => ({ text: redactSecrets(s.text).text, location: s.speaker ? `${clock(s.startMs)} · ${s.speaker}` : clock(s.startMs), group: '' }));
}

const MB = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

export function mediaState(store: IndexStore, limit: number): KnowledgeMediaState {
  const types = Object.keys(MEDIA);
  const where = `skip IS NOT NULL AND skip IS NOT ? AND type IN (${types.map(() => '?').join(',')})`;
  const done = store.db.prepare('SELECT m.kind, count(*) AS n FROM media m JOIN file f ON f.path = m.path WHERE f.skip IS NULL AND m.units IS NOT NULL GROUP BY m.kind').all() as { kind: Kind; n: number }[];
  return {
    ocr: done.find((d) => d.kind === 'ocr')?.n ?? 0,
    transcribed: done.find((d) => d.kind === 'transcript')?.n ?? 0,
    skipped: store.db.prepare(`SELECT path, skip AS reason FROM file WHERE ${where} ORDER BY path LIMIT ?`).all(SCANNED_PDF, ...types, limit) as { path: string; reason: string }[],
    skippedTotal: (store.db.prepare(`SELECT count(*) AS n FROM file WHERE ${where}`).get(SCANNED_PDF, ...types) as { n: number }).n,
  };
}

interface Cached { key: string; done: number; error: string | null }

// Cached by path, size, time and service, so an unchanged file is never sent twice; a re-read retries failures.
export class MediaQueue {
  private readonly config: Config;
  private readonly models: MediaModels;
  private readonly onIndexed: (projectId: string) => void;
  private readonly lane: ModelLane;
  private readonly running = new Map<string, Promise<void>>();
  private readonly more = new Set<string>();

  constructor(config: Config, models: MediaModels, onIndexed: (projectId: string) => void, lane: ModelLane) {
    this.config = config;
    this.models = models;
    this.onIndexed = onIndexed;
    this.lane = lane;
  }

  idle(projectId: string): Promise<void> { return this.running.get(projectId) ?? Promise.resolve(); }

  // The last pass reached its per-pass limit and left files for the next one.
  waiting(projectId: string): boolean { return this.more.has(projectId); }

  // An icon holds no text, and a software project's images are its interface: both would only keep the OCR model busy.
  private heldBack(project: MediaProject, row: FileRow): string | null {
    if (row.type === 'pdf') return null;
    if (row.bytes < this.config.knowledgeOcrImageMinBytes) return SMALL_IMAGE;
    return project.kind === 'software' && !this.config.knowledgeOcrSoftwareImages ? ON_REQUEST : null;
  }

  kick(project: MediaProject, fresh: boolean): void {
    if (this.running.has(project.id) || (!this.models.ocr() && !this.models.transcriber())) return;
    this.running.set(project.id, this.run(project, fresh).catch(() => undefined).finally(() => this.running.delete(project.id)));
  }

  private store<T>(projectId: string, run: (store: IndexStore) => T): T | null { return IndexStore.ifExists(this.config.dataDir, projectId, run); }

  // Only a file still as it was when the pass began is written, so a file changed or removed meanwhile is left to the next sync.
  private write(projectId: string, row: FileRow, skip: string | null, units: Unit[]): void {
    this.store(projectId, (store) => {
      const now = store.file(row.path);
      if (!now || now.bytes !== row.bytes || now.modifiedAt !== row.modifiedAt) return;
      store.transaction(() => store.put({ ...row, skip }, toPassages(units, this.config.knowledgePassageChars)));
    });
  }

  // A file that already has text from an earlier read keeps it rather than trading it for a reason.
  private settle(projectId: string, row: FileRow, skip: string): void {
    if (row.skip !== null && row.skip !== skip) this.write(projectId, row, skip, []);
  }

  private async run(project: MediaProject, fresh: boolean): Promise<void> {
    const found = this.store(project.id, (store) => {
      if (Number(store.db.prepare('DELETE FROM media WHERE path NOT IN (SELECT path FROM file)').run().changes)) store.changed();
      const cache = store.db.prepare('SELECT path, key, units IS NOT NULL AS done, error FROM media').all() as unknown as (Cached & { path: string })[];
      return { rows: store.files().filter((r) => Object.hasOwn(MEDIA, r.type)), cache: new Map(cache.map((c) => [c.path, c])) };
    });
    if (!found) return;
    let sent = 0;
    let indexed = false;
    this.more.delete(project.id);
    for (const row of found.rows) {
      const plan = mediaPlan(this.models, row.type);
      if (!plan || isSensitive(row.path)) continue;
      if ('skip' in plan) { this.settle(project.id, row, plan.skip); continue; }
      if (row.type === 'pdf' && row.skip === null && !found.cache.has(row.path)) continue;
      const held = plan.kind === 'ocr' ? this.heldBack(project, row) : null;
      if (held) { this.settle(project.id, row, held); continue; }
      const key = `${row.bytes}:${row.modifiedAt}:${plan.service.id}`;
      const cached = found.cache.get(row.path);
      if (cached?.key === key && !(fresh && cached.error)) {
        if (row.skip === null) continue;
        if (!cached.done) { this.settle(project.id, row, `Service failed: ${cached.error}`); continue; }
        const units = this.store(project.id, (store) => (store.db.prepare('SELECT units FROM media WHERE path = ?').get(row.path) as { units: string }).units);
        if (units) { this.write(project.id, row, null, JSON.parse(units) as Unit[]); indexed = true; }
        continue;
      }
      const limit = plan.kind === 'ocr' ? this.config.knowledgeOcrMaxBytes : this.config.knowledgeTranscribeMaxBytes;
      if (row.bytes > limit) { this.settle(project.id, row, `Larger than the ${MB(limit)} limit for ${LABEL[plan.kind]}`); continue; }
      if (sent >= this.config.knowledgeMediaPerPass) { this.more.add(project.id); this.settle(project.id, row, WAITING[plan.kind]); continue; }
      sent++;
      let units: Unit[] | null = null;
      let error: string | null = null;
      try {
        const file = { path: resolveInside(project.path, row.path), mime: plan.mime };
        const limit = () => AbortSignal.timeout(this.config.knowledgeMediaTimeoutMs);
        units = plan.kind === 'ocr' ? ocrUnits(await this.lane.run(LANE.media, () => plan.service.toMarkdown(file, limit())), row.type)
          : transcriptUnits(await this.lane.run(LANE.media, () => plan.service.transcribe(file, limit())));
      } catch (e) { error = (e as Error).message; }
      this.store(project.id, (store) => { store.changed(); store.db.prepare('INSERT OR REPLACE INTO media(path, key, kind, units, error) VALUES (?, ?, ?, ?, ?)').run(row.path, key, plan.kind, units && JSON.stringify(units), error); });
      if (units) { this.write(project.id, row, null, units); indexed = true; } else this.settle(project.id, row, `Service failed: ${error}`);
    }
    if (indexed) this.onIndexed(project.id);
  }
}
