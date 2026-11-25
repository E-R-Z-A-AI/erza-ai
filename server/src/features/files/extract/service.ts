import type { FileKind, FileRef } from '../../../../../contracts/files.ts';
import type { Audit } from '../../../shared/audit.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import { fenceUntrusted } from '../../../shared/untrusted.ts';
import type { Scope } from '../../access/index.ts';
import type { OcrService } from '../../models/index.ts';
import type { FileStore } from '../port.ts';
import { declaredKind } from '../sniff.ts';
import type { ParseHost } from './host.ts';
import { ParseRefused, type ParseFormat } from './types.ts';

export const SCANNED = 'Scanned PDF: set up OCR in Models';

export interface ExtractRequest { scope: Scope; file: FileRef; format: ParseFormat; sheet?: string; ocr?: boolean; signal: AbortSignal }
export interface ExtractedFile {
  text: string;
  // Use this in a prompt: the text fenced as untrusted, so it cannot pass for instructions.
  fenced: string;
  json?: unknown;
  pages: number | null;
  truncated: boolean;
  redacted: number;
  untrusted: true;
  source: { fileId: string; kind: FileKind };
}
export interface Extractor { extract(req: ExtractRequest): Promise<ExtractedFile> }
export interface ExtractLimits { chars: number; maxPages: number; minPageChars: number; maxInflatedBytes: number; maxZipEntries: number; labelChars: number }
export interface ExtractorDeps { store: FileStore; host: ParseHost; limits: ExtractLimits; ocr?: () => OcrService | null; audit?: Audit }

// The mime stored with a file is the sniffed one, so its kind is the content's.
export const kindOf = (mime: string): FileKind | null => declaredKind(mime);

export class FileExtractor implements Extractor {
  private readonly d: ExtractorDeps;
  constructor(deps: ExtractorDeps) { this.d = deps; }

  async extract(req: ExtractRequest): Promise<ExtractedFile> {
    const { store, host, limits } = this.d;
    const stat = await store.stat(req.scope, req.file.fileId);
    const kind = kindOf(stat.mime);
    if (!kind) throw new ParseRefused('unsupported', 'This file has no kind text can be read from.');
    const started = Date.now();
    const note = (outcome: string, pages: number | null = null, redacted = 0) => this.d.audit?.({ actor: 'app', area: 'workflows', action: 'file extracted', detail: `${kind}, ${pages ?? 0} pages, ${redacted} redacted, ${Date.now() - started} ms`, outcome });
    const tmp = await store.tempPath(req.scope, req.file.fileId);
    try {
      let text: string;
      let rest: { json?: unknown; pages: number | null; truncated: boolean; redacted: number };
      if (kind === 'image' || kind === 'audio') {
        if (kind === 'audio' || !req.ocr) throw new ParseRefused('unsupported', kind === 'audio' ? 'A recording is transcribed, not read as text.' : 'An image is read only with OCR on.');
        ({ text, rest } = await this.ocr(tmp.path, stat.mime, req.signal));
      } else {
        const r = await host.parse({ kind, path: tmp.path, format: req.format, ...(req.sheet ? { sheet: req.sheet } : {}), maxChars: limits.chars, maxPages: limits.maxPages, minPageChars: limits.minPageChars, maxInflatedBytes: limits.maxInflatedBytes, maxZipEntries: limits.maxZipEntries }, req.signal);
        if (r.scanned && req.ocr) ({ text, rest } = await this.ocr(tmp.path, stat.mime, req.signal));
        else if (r.scanned) throw new ParseRefused('unsupported', SCANNED);
        else { text = r.text; rest = { pages: r.pages, truncated: r.truncated, redacted: r.redacted, ...(r.json === undefined ? {} : { json: r.json }) }; }
      }
      note('ok', rest.pages, rest.redacted);
      return { text, fenced: fenceUntrusted(text, req.file.name, limits.labelChars), ...rest, untrusted: true, source: { fileId: req.file.fileId, kind } };
    } catch (e) {
      note(e instanceof ParseRefused ? e.why : 'failed');
      throw e;
    } finally {
      await tmp.release();
    }
  }

  private async ocr(path: string, mime: string, signal: AbortSignal): Promise<{ text: string; rest: { pages: null; truncated: boolean; redacted: number } }> {
    const service = this.d.ocr?.() ?? null;
    if (!service) throw new ParseRefused('unsupported', SCANNED);
    if (!service.accepts.some((a) => a === mime || (a.endsWith('/*') && mime.startsWith(a.slice(0, -1))))) throw new ParseRefused('unsupported', `The OCR service does not read ${mime}.`);
    const clean = redactSecrets(await service.toMarkdown({ path, mime }, signal));
    return { text: clean.text.slice(0, this.d.limits.chars), rest: { pages: null, truncated: clean.text.length > this.d.limits.chars, redacted: clean.redacted } };
  }
}
