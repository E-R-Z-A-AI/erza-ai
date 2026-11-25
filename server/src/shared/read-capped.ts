import { HttpError } from './http.ts';

export async function readCapped(body: ReadableStream<Uint8Array> | null, maxBytes: number, timeoutMs: number): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new HttpError('The body took too long to arrive.', 408)), timeoutMs); });
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), late]);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new HttpError('The body is too large.', 413);
      chunks.push(value);
    }
  } catch (error) {
    reader.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export async function readOrRefuse(body: ReadableStream<Uint8Array> | null, maxBytes: number, timeoutMs: number, refuse: (message: string, status: number) => never): Promise<string> {
  try { return await readCapped(body, maxBytes, timeoutMs); } catch (e) { return e instanceof HttpError ? refuse(e.message, e.status) : refuse('The body could not be read.', 400); }
}

export async function readTruncated(body: ReadableStream<Uint8Array> | null, maxChars: number, timeoutMs: number): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const timer = setTimeout(() => { reader.cancel().catch(() => {}); }, timeoutMs);
  try {
    while (text.length < maxChars) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(() => {});
  }
  return text.slice(0, maxChars);
}
