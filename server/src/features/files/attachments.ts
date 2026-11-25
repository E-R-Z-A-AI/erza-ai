import type { FileRef } from '../../../../contracts/files.ts';
import type { Audit } from '../../shared/audit.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { fenceUntrusted } from '../../shared/untrusted.ts';
import type { Scope } from '../access/index.ts';
import type { OcrService, Transcriber } from '../models/index.ts';
import { kindOf, type Extractor } from './extract/service.ts';
import type { FileStore } from './port.ts';

export type ModelPart = { type: 'text'; text: string } | { type: 'image'; data: Uint8Array; mediaType: string };
export interface AttachTarget { vision: boolean | null; local: boolean }
export interface AttachmentRequest { scope: Scope; runId: string; nodeId: string; files: FileRef[]; target: AttachTarget; signal: AbortSignal }
export interface Attachments { resolve(req: AttachmentRequest): Promise<{ parts: ModelPart[]; notes: string[] }> }
export interface AttachLimits { max: number; imageBytes: number; textChars: number; language: string; labelChars: number }
export interface AttachmentDeps { store: FileStore; extractor: Extractor; transcriber: () => Transcriber | null; ocr: () => OcrService | null; limits: AttachLimits; audit?: Audit }

const accepts = (list: readonly string[], mime: string) => list.some((a) => a === mime || (a.endsWith('/*') && mime.startsWith(a.slice(0, -1))));

// Every file becomes a part a model can take, or the call fails: none is ever dropped quietly.
export class FileAttachments implements Attachments {
  private readonly d: AttachmentDeps;
  constructor(deps: AttachmentDeps) { this.d = deps; }

  async resolve(req: AttachmentRequest): Promise<{ parts: ModelPart[]; notes: string[] }> {
    const { limits, store } = this.d;
    if (req.files.length > limits.max) throw new Error(`A step may attach at most ${limits.max} files.`);
    const parts: ModelPart[] = [];
    const notes: string[] = [];
    let textChars = 0;
    const text = (body: string, name: string) => {
      textChars += body.length;
      if (textChars > limits.textChars) throw new Error(`The attached files hold more than ${limits.textChars} characters of text.`);
      parts.push({ type: 'text', text: fenceUntrusted(body, name, limits.labelChars) });
    };
    for (const file of req.files) {
      const stat = await store.stat(req.scope, file.fileId);
      const kind = kindOf(stat.mime);
      if (kind === 'image') {
        if (req.target.vision === true) {
          if (stat.size > limits.imageBytes) throw new Error(`An attached image may be at most ${limits.imageBytes} bytes.`);
          parts.push({ type: 'image', data: new Uint8Array(await new Response(await store.open(req.scope, file.fileId)).arrayBuffer()), mediaType: stat.mime });
          continue;
        }
        const ocr = this.d.ocr();
        if (!ocr || !accepts(ocr.accepts, stat.mime)) throw new Error('This model cannot read images and no OCR service is set up.');
        text((await this.d.extractor.extract({ scope: req.scope, file, format: 'markdown', ocr: true, signal: req.signal })).text, stat.name);
        notes.push(`${stat.name}: read with OCR`);
      } else if (kind === 'audio') {
        text(await this.transcribe(req, file, stat.mime), stat.name);
        notes.push(`${stat.name}: transcribed`);
      } else {
        text((await this.d.extractor.extract({ scope: req.scope, file, format: 'markdown', signal: req.signal })).text, stat.name);
      }
    }
    this.d.audit?.({ actor: 'app', area: 'workflows', action: 'attachment sent to model', detail: `${req.files.length} files: ${parts.map((p) => p.type).join(', ')}`, outcome: 'ok' });
    return { parts, notes };
  }

  // A recording never goes to a chat model: it is transcribed, and only the text is attached. The audit keeps size and length, never words.
  private async transcribe(req: AttachmentRequest, file: FileRef, mime: string): Promise<string> {
    const service = this.d.transcriber();
    if (!service) throw new Error('A recording is attached, but no transcription service is set up in Models.');
    if (!accepts(service.accepts, mime)) throw new Error(`The transcription service does not take ${mime}.`);
    const tmp = await this.d.store.tempPath(req.scope, file.fileId);
    try {
      const result = await service.transcribe({ path: tmp.path, mime }, req.signal, { diarize: false, language: this.d.limits.language });
      const seconds = Math.round((result.segments.at(-1)?.endMs ?? 0) / 1000);
      this.d.audit?.({ actor: 'app', area: 'workflows', action: 'attachment transcribed', detail: `${file.size} bytes, ${seconds}s of audio`, outcome: 'ok' });
      return redactSecrets(result.text).text;
    } finally { await tmp.release(); }
  }
}
