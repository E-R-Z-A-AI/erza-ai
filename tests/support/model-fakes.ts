import type { ChatMessage, ChatService, EmbeddingService, OcrService, Transcriber, TranscribeOptions, TranscriptSegment } from '../../server/src/features/models/types.ts';

// Replies in order; a function reply sees the call, an Error reply is thrown.
export class ScriptedChat implements ChatService {
  readonly id = 'fake-chat';
  readonly calls: { messages: ChatMessage[]; json?: Record<string, unknown> }[] = [];
  replies: (string | Error | ((messages: ChatMessage[]) => string))[];
  constructor(...replies: (string | Error | ((messages: ChatMessage[]) => string))[]) { this.replies = replies; }
  async complete(messages: ChatMessage[], options: { json?: Record<string, unknown> } = {}): Promise<string> {
    this.calls.push({ messages, json: options.json });
    const next = this.replies.shift() ?? '';
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(messages) : next;
  }
}

const AXES = [['car', 'automobile', 'vehicle'], ['fruit', 'apple', 'banana'], ['budget', 'invoice', 'payment']];

// Three topic axes; a text's vector counts the words of each topic it contains, so synonyms land together.
export class FakeEmbeddings implements EmbeddingService {
  readonly dimensions = AXES.length;
  readonly calls: { texts: string[]; purpose: 'query' | 'document' }[] = [];
  failWhen: (call: number) => boolean = () => false;
  id: string;
  private gate: Promise<void> | null = null;
  constructor(id = 'fake:a') { this.id = id; }
  // Every call waits until release, so a test can search before the background job has stored any vector.
  hold(): () => void {
    let release!: () => void;
    this.gate = new Promise((resolve) => { release = resolve; });
    return release;
  }
  async embed(texts: string[], purpose: 'query' | 'document'): Promise<Float32Array[]> {
    await this.gate;
    this.calls.push({ texts, purpose });
    if (this.failWhen(this.calls.length)) throw new Error('embedding service down');
    return texts.map((t) => Float32Array.from(AXES.map((words) => words.filter((w) => t.toLowerCase().includes(w)).length)));
  }
}

export class FakeChat implements ChatService {
  readonly calls: { messages: ChatMessage[]; options?: { json?: Record<string, unknown>; maxTokens?: number } }[] = [];
  reply: string;
  id: string;
  constructor(reply: unknown, id = 'fake-chat') { this.reply = typeof reply === 'string' ? reply : JSON.stringify(reply); this.id = id; }
  async complete(messages: ChatMessage[], options?: { json?: Record<string, unknown>; maxTokens?: number }): Promise<string> {
    this.calls.push({ messages, options });
    return this.reply;
  }
}

export class FakeOcr implements OcrService {
  readonly calls: { path: string; mime: string }[] = [];
  readonly options: (TranscribeOptions | undefined)[] = [];
  fail: string | null = null;
  accepts: readonly string[];
  markdown: string;
  id: string;
  constructor(accepts: readonly string[] = ['image/png', 'application/pdf'], markdown = 'scanned words', id = 'fake-ocr') { this.accepts = accepts; this.markdown = markdown; this.id = id; }
  async toMarkdown(file: { path: string; mime: string }): Promise<string> {
    this.calls.push(file);
    if (this.fail) throw new Error(this.fail);
    return this.markdown;
  }
}

export class FakeTranscriber implements Transcriber {
  readonly calls: { path: string; mime: string }[] = [];
  readonly options: (TranscribeOptions | undefined)[] = [];
  segments: TranscriptSegment[];
  accepts: readonly string[];
  id: string;
  language: string | null = null;
  constructor(segments: TranscriptSegment[], accepts: readonly string[] = ['audio/mpeg'], id = 'fake-asr') { this.segments = segments; this.accepts = accepts; this.id = id; }
  async transcribe(file: { path: string; mime: string }, _signal?: AbortSignal, options?: TranscribeOptions) {
    this.calls.push(file);
    this.options.push(options);
    return { text: this.segments.map((s) => s.text).join(' '), segments: this.segments, language: this.language };
  }
}

// A valid one-or-more-page PDF; null is a page with no text, as in a scan with no text layer.
export function pdf(pages: (string | null)[]): Buffer {
  const objects: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((text, i) => {
    const stream = text === null ? '' : `BT /F1 12 Tf 72 700 Td (${text.replace(/[\\()]/g, '\\$&')}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
