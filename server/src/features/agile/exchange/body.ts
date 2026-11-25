import type { Context } from 'hono';
import { EXCHANGE_FORMATS, type ExchangeFormat } from '../../../../../contracts/exchange.ts';
import { HttpError } from '../../../shared/http.ts';

// Reads at most `max` bytes, counting as it goes, so an oversized upload is refused without being buffered.
async function limited(c: Context, max: number): Promise<Uint8Array> {
  const declared = Number(c.req.header('content-length'));
  const tooBig = () => new HttpError(`The file is larger than ${max} bytes, the most this instance accepts.`, 413);
  if (Number.isFinite(declared) && declared > max) throw tooBig();
  const reader = c.req.raw.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); throw tooBig(); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

const format = (v: unknown): ExchangeFormat => {
  if (typeof v !== 'string' || !(EXCHANGE_FORMATS as readonly string[]).includes(v)) throw new HttpError(`format must be ${EXCHANGE_FORMATS.join(' or ')}.`);
  return v as ExchangeFormat;
};

export const formatOf = format;

const json = (text: string): unknown => { try { return JSON.parse(text); } catch { throw new HttpError('The mapping is not valid JSON.'); } };

export interface UploadBody { format: ExchangeFormat; text: string; mapping?: unknown; mappingName?: string }

// Accepts a multipart file (fields: file, format, mapping as JSON text) or a JSON body ({ format, text, mapping }).
export async function readUpload(c: Context, max: number): Promise<UploadBody> {
  const bytes = await limited(c, max);
  const type = c.req.header('content-type') ?? '';
  const decode = (b: Uint8Array) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { throw new HttpError('The file is not UTF-8 text.'); } };
  if (type.startsWith('multipart/form-data')) {
    const form = await new Response(new Blob([bytes as BlobPart]), { headers: { 'content-type': type } }).formData().catch(() => { throw new HttpError('The upload could not be read.'); });
    const file = form.get('file');
    if (!file || typeof file === 'string') throw new HttpError('Attach the file as the field "file".');
    const mapping = form.get('mapping');
    const name = form.get('mappingName');
    return { format: format(form.get('format')), text: decode(new Uint8Array(await file.arrayBuffer())), ...(typeof mapping === 'string' && mapping ? { mapping: json(mapping) } : {}), ...(typeof name === 'string' && name ? { mappingName: name } : {}) };
  }
  let body: unknown;
  try { body = JSON.parse(decode(bytes) || '{}'); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError('The request body is not valid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError('The request body must be a JSON object.');
  const b = body as Record<string, unknown>;
  if (typeof b.text !== 'string') throw new HttpError('text must be the file contents.');
  return { format: format(b.format), text: b.text, ...(b.mapping === undefined ? {} : { mapping: b.mapping }), ...(typeof b.mappingName === 'string' ? { mappingName: b.mappingName } : {}) };
}
