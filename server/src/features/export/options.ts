import { HttpError } from '../../shared/http.ts';
import { parseTelegramLines } from './channels/telegram.ts';
import type { EvalCase } from '../workflows/index.ts';

export interface ExportOptions {
  audience?: string;
  documents?: string[];
  confirmPublicPack?: boolean;
  confirmModelEvals?: boolean;
  linkHosts?: string[];
  widget?: Record<string, unknown>;
  embeddingProfileId?: string;
  telegram?: boolean;
  telegramLines?: Record<string, Record<string, string>>;
}

const KINDS = new Set(['run', 'retrieval', 'answer', 'refusal', 'judge']);
const HOST = /^[a-z0-9.-]{1,253}$/i;

export function parseEvals(raw: unknown, max: number): EvalCase[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > max) throw new HttpError(`evals: a list of at most ${max} cases.`);
  for (const c of raw as { name?: unknown; kind?: unknown }[]) {
    if (!c || typeof c !== 'object' || typeof c.name !== 'string' || !c.name.trim() || (c.kind !== undefined && !KINDS.has(String(c.kind)))) throw new HttpError('evals: each case needs a name and a kind of run, retrieval, answer, refusal or judge.');
  }
  return raw as EvalCase[];
}

const strings = (raw: unknown, name: string, max: number, shape?: RegExp): string[] | undefined => {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > max || raw.some((x) => typeof x !== 'string' || (shape && !shape.test(x)))) throw new HttpError(`${name}: a list of at most ${max} texts.`);
  return raw as string[];
};

export function parseOptions(body: Record<string, unknown>, limits: { documents: number }): ExportOptions {
  if (body.audience !== undefined && typeof body.audience !== 'string') throw new HttpError('audience: the deployment name, as text.');
  const flag = (name: string) => { if (body[name] !== undefined && typeof body[name] !== 'boolean') throw new HttpError(`${name}: true or false.`); return body[name] === true; };
  if (body.widget !== undefined && (!body.widget || typeof body.widget !== 'object' || Array.isArray(body.widget))) throw new HttpError('widget: an object of widget settings.');
  if (body.embeddingProfileId !== undefined && (typeof body.embeddingProfileId !== 'string' || !/^[\w.:-]{1,80}$/.test(body.embeddingProfileId))) throw new HttpError('embeddingProfileId: the id of the API profile that embeds questions at the client.');
  return {
    ...(body.audience ? { audience: body.audience as string } : {}),
    ...(strings(body.documents, 'documents', limits.documents) ? { documents: strings(body.documents, 'documents', limits.documents)! } : {}),
    ...(strings(body.linkHosts, 'linkHosts', 50, HOST) ? { linkHosts: strings(body.linkHosts, 'linkHosts', 50, HOST)! } : {}),
    confirmPublicPack: flag('confirmPublicPack'), confirmModelEvals: flag('confirmModelEvals'),
    ...(body.widget ? { widget: body.widget as Record<string, unknown> } : {}),
    ...(typeof body.embeddingProfileId === 'string' && body.embeddingProfileId ? { embeddingProfileId: body.embeddingProfileId } : {}),
    ...(flag('telegram') ? { telegram: true } : {}),
    ...(body.telegramLines !== undefined ? { telegramLines: parseTelegramLines(body.telegramLines)! } : {}),
  };
}
