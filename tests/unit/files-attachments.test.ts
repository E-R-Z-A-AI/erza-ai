import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FileAttachments, type AttachTarget } from '../../server/src/features/files/attachments.ts';
import { ChildParseHost } from '../../server/src/features/files/extract/host.ts';
import { FileExtractor } from '../../server/src/features/files/extract/service.ts';
import type { OcrService, Transcriber } from '../../server/src/features/models/index.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { docxFile } from '../support/file-fixtures.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const ME = { kind: 'personal' as const, id: 'me' };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200)]);
const LIMITS = { max: 3, imageBytes: 1_000, textChars: 2_000, language: 'auto', labelChars: 40 };
const VISION: AttachTarget = { vision: true, local: false };
const BLIND: AttachTarget = { vision: null, local: false };

function world(o: { ocr?: OcrService; transcriber?: Transcriber; limits?: Partial<typeof LIMITS> } = {}) {
  const store = memoryFileStore();
  const extractor = new FileExtractor({ store, host: new ChildParseHost({ timeoutMs: 30_000, memoryMb: 256, outputChars: 1_000_000 }), limits: { chars: 5_000, maxPages: 5, minPageChars: 1, maxInflatedBytes: 1_000_000, maxZipEntries: 50, labelChars: 40 }, ...(o.ocr ? { ocr: () => o.ocr! } : {}) });
  const audit: AuditNote[] = [];
  const att = new FileAttachments({ store, extractor, transcriber: () => o.transcriber ?? null, ocr: () => o.ocr ?? null, audit: (n) => audit.push(n), limits: { ...LIMITS, ...o.limits } });
  const resolve = (files: { name: string; bytes: Buffer | string }[], target: AttachTarget) => att.resolve({ scope: ME, runId: 'r', nodeId: 'n', files: files.map((f) => store.add(ME, f.name, f.bytes)), target, signal: new AbortController().signal });
  return { resolve, audit };
}

describe('attachments for model calls (AC-24, AC-25)', () => {
  it('an image goes as an image part to a vision model; documents become fenced text', async () => {
    const { parts } = await world().resolve([{ name: 'p.png', bytes: PNG }, { name: 'memo.docx', bytes: docxFile([{ text: 'Budget is 5k' }]) }], VISION);
    expect(parts[0]).toMatchObject({ type: 'image', mediaType: 'image/png' });
    expect(parts[1]).toMatchObject({ type: 'text' });
    expect((parts[1] as { text: string }).text).toMatch(/<untrusted-content source="memo.docx">\nBudget is 5k/);
  }, 30_000);

  it('an image to an unknown or blind model fails closed without OCR and becomes text with it', async () => {
    await expect(world().resolve([{ name: 'p.png', bytes: PNG }], BLIND)).rejects.toThrow('cannot read images and no OCR service');
    await expect(world().resolve([{ name: 'p.png', bytes: PNG }], { vision: false, local: true })).rejects.toThrow('no OCR service');
    const ocr: OcrService = { id: 'o', accepts: ['image/*'], toMarkdown: async () => 'text in the picture' };
    const { parts } = await world({ ocr }).resolve([{ name: 'p.png', bytes: PNG }], BLIND);
    expect(parts).toEqual([{ type: 'text', text: expect.stringContaining('text in the picture') }]);
  });

  it('a recording is only ever transcribed, with the voice privacy rules, in English and Arabic', async () => {
    const seen: { path: string; options: unknown }[] = [];
    const transcriber: Transcriber = { id: 't', accepts: ['audio/mpeg'], transcribe: vi.fn(async (file: { path: string }, _s?: AbortSignal, options?: unknown) => { seen.push({ path: file.path, options }); return { text: seen.length === 1 ? 'call me at noon' : 'اتصل بي ظهرا', segments: [{ startMs: 0, endMs: 4_000, speaker: null, text: '' }] }; }) };
    const w = world({ transcriber });
    const { parts } = await w.resolve([{ name: 'en.mp3', bytes: MP3 }, { name: 'ar.mp3', bytes: MP3 }], VISION);
    expect(parts.every((p) => p.type === 'text')).toBe(true);
    expect(JSON.stringify(parts)).toContain('call me at noon');
    expect(JSON.stringify(parts)).toContain('اتصل بي ظهرا');
    expect(seen.map((s) => s.options)).toEqual([{ diarize: false, language: 'auto' }, { diarize: false, language: 'auto' }]);
    for (const s of seen) expect(fs.existsSync(s.path)).toBe(false);
    const rows = w.audit.filter((a) => a.action === 'attachment transcribed');
    expect(rows.map((r) => r.detail)).toEqual(['203 bytes, 4s of audio', '203 bytes, 4s of audio']);
    expect(JSON.stringify(w.audit)).not.toMatch(/noon|ظهرا/);
    await expect(world().resolve([{ name: 'a.mp3', bytes: MP3 }], VISION)).rejects.toThrow('no transcription service');
  });

  it('a count, an image size or a text size over its cap fails; nothing is dropped quietly', async () => {
    await expect(world().resolve(Array.from({ length: 4 }, (_, i) => ({ name: `${i}.txt`, bytes: 'x' })), VISION)).rejects.toThrow('at most 3 files');
    await expect(world({ limits: { imageBytes: 50 } }).resolve([{ name: 'p.png', bytes: PNG }], VISION)).rejects.toThrow('at most 50 bytes');
    await expect(world({ limits: { textChars: 10 } }).resolve([{ name: 'a.txt', bytes: 'more than ten characters' }], VISION)).rejects.toThrow('more than 10 characters');
  });
});
