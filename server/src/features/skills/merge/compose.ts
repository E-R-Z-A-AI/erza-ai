import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SkillDisclosure, SkillMergeDraft, SkillSummary } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { HttpError } from '../../../shared/http.ts';
import { scanText, stripHidden } from '../../../shared/scan.ts';
import type { ChatService } from '../../models/index.ts';
import { disclose, SCRIPT_EXTENSIONS, URL_PATTERN } from '../disclosure.ts';
import { parseSkillHead, type SkillHead } from '../frontmatter.ts';
import type { SkillLibrary } from '../library.ts';
import { allowedToolList, limitsOf } from '../review.ts';
import { mergeBlocker } from './eligibility.ts';
import { renderSkill } from './skill-file.ts';

const NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;
const REMOVED = '[removed]';
const SPEC_FIELDS = new Set(['name', 'description', 'license', 'compatibility']);
const REPLY_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['name', 'description', 'body', 'rationale', 'kept', 'dropped'],
  properties: {
    name: { type: 'string' }, description: { type: 'string' }, body: { type: 'string' }, rationale: { type: 'string' },
    kept: { type: 'array', items: { type: 'string' } }, dropped: { type: 'array', items: { type: 'string' } },
  },
};
const SCRIPT_PATTERN = new RegExp(`[\\w./\\\\-]*[\\w-](?:${SCRIPT_EXTENSIONS.map((e) => e.replace('.', '\\.')).join('|')})\\b`, 'gi');

interface Source { summary: SkillSummary; text: string; head: SkillHead; disclosure: SkillDisclosure }
interface Reply { name: string; description: string; body: string; rationale: string; kept: string[]; dropped: string[] }
interface Allowed { urls: Set<string>; scripts: Set<string>; tools: Set<string> }

const cleanUrl = (url: string) => url.replace(/[.,;:]+$/, '');
const scriptKey = (ref: string) => path.basename(ref.replaceAll('\\', '/')).toLowerCase();
// "Node.js" and the like are names, not scripts.
const isScriptRef = (ref: string) => /[\\/]/.test(ref) || !/^[A-Z][a-z]*\.js$/.test(ref);

export function readSources(library: SkillLibrary, ids: string[]): Source[] {
  const { config } = library;
  const unique = [...new Set(ids)];
  if (unique.length < 2) throw new HttpError('Choose at least two different skills to merge.');
  if (unique.length > config.skillMergeMaxSources) throw new HttpError(`At most ${config.skillMergeMaxSources} skills can be merged at once.`);
  return unique.map((id) => {
    const summary = library.find(id);
    if (!summary) throw new HttpError(`No such skill: ${id}. Rescan the library and try again.`);
    let size: number;
    try { size = fs.statSync(summary.path).size; } catch { throw new HttpError(`The skill file ${summary.path} can no longer be read.`, 410); }
    if (size > config.skillMergeSourceBytes) throw new HttpError(`${summary.name} is ${size} bytes; at most ${config.skillMergeSourceBytes} can be merged.`, 413);
    const text = fs.readFileSync(summary.path, 'utf8');
    return { summary, text, head: parseSkillHead(text), disclosure: disclose(path.dirname(summary.path), limitsOf(config)) };
  });
}

function allowedBy(sources: Source[]): Allowed {
  const allowed: Allowed = { urls: new Set(), scripts: new Set(), tools: new Set() };
  for (const s of sources) {
    for (const url of [...s.disclosure.urls, ...[...s.text.matchAll(URL_PATTERN)].map((m) => m[0])]) allowed.urls.add(cleanUrl(url));
    for (const ref of [...s.disclosure.scripts.map((x) => x.path), ...[...s.text.matchAll(SCRIPT_PATTERN)].map((m) => m[0])]) allowed.scripts.add(scriptKey(ref));
    for (const tool of allowedToolList(s.head.fields['allowed-tools'])) allowed.tools.add(tool);
  }
  return allowed;
}

// Skill text is wrapped so it reads as data; a source cannot close its own wrapper.
function prompt(sources: Source[]): string {
  const fence = (text: string) => text.replace(/<(\/?)skill-source/gi, '<$1skill_source');
  return sources.map((s, i) => [
    `<skill-source n="${i + 1}" name="${fence(s.summary.name).replaceAll('"', "'")}">`,
    'Read from its folder:',
    `- licence: ${s.head.fields.license ?? 'none declared'}`,
    `- allowed-tools: ${s.head.fields['allowed-tools'] ?? 'none'}`,
    `- scripts: ${s.disclosure.scripts.map((x) => x.path).join(', ') || 'none'}`,
    `- links: ${s.disclosure.urls.join(', ') || 'none'}`,
    `- secret mentions: ${s.disclosure.secretPaths.join(', ') || 'none'}`,
    'SKILL.md:',
    fence(s.text),
    '</skill-source>',
  ].join('\n')).join('\n\n');
}

function parseReply(raw: string): Reply {
  let parsed: unknown;
  try { parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { parsed = null; }
  const r = parsed as Partial<Reply> | null;
  const strings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (!r || typeof r.name !== 'string' || typeof r.description !== 'string' || typeof r.body !== 'string' || typeof r.rationale !== 'string' || !strings(r.kept) || !strings(r.dropped)) {
    throw new HttpError('The chat model did not reply with a usable merged skill. Try again, or choose a stronger model in Models.', 502);
  }
  return r as Reply;
}

export function slugName(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, NAME_MAX).replace(/-+$/, '');
}

// The model is not trusted to follow the rules: anything it brought in that no source had is taken out and reported.
export function verify(reply: Reply, sources: Source[]): Omit<Reply, 'kept' | 'dropped'> {
  const allowed = allowedBy(sources);
  const notes: string[] = [];
  const strip = (text: string) => text
    .replace(URL_PATTERN, (url) => {
      if (allowed.urls.has(cleanUrl(url))) return url;
      notes.push(`Removed a link no source had: ${cleanUrl(url)}`);
      return REMOVED;
    })
    .replace(SCRIPT_PATTERN, (ref) => {
      if (!isScriptRef(ref) || allowed.scripts.has(scriptKey(ref))) return ref;
      notes.push(`Removed a script no source had: ${ref}`);
      return REMOVED;
    });

  const head = parseSkillHead(strip(reply.body));
  if (Object.keys(head.fields).length === 0) notes.push('The reply had no usable frontmatter; it was rebuilt.');
  const asked = reply.name || head.fields.name || sources[0].summary.name;
  const name = slugName(asked) || slugName(sources[0].summary.name);
  if (name !== asked) notes.push(`The name "${asked}" was not valid for the Agent Skills spec; it became "${name}".`);
  let description = strip(reply.description || head.fields.description || '').replace(/\s+/g, ' ').trim();
  if (description.length > DESCRIPTION_MAX) {
    notes.push(`The description was ${description.length} characters; it was cut to ${DESCRIPTION_MAX}.`);
    description = description.slice(0, DESCRIPTION_MAX).trim();
  }
  const tools = allowedToolList(head.fields['allowed-tools']);
  for (const tool of tools.filter((t) => !allowed.tools.has(t))) notes.push(`Removed an allowed tool no source had: ${tool}`);
  const kept = tools.filter((t) => allowed.tools.has(t));

  const extra = Object.keys(head.fields).filter((k) => !SPEC_FIELDS.has(k) && k !== 'allowed-tools');
  if (extra.length) notes.push(`Dropped frontmatter fields the Agent Skills spec does not define: ${extra.join(', ')}`);
  const fields = Object.fromEntries(Object.entries({ ...head.fields, name, description }).filter(([k]) => SPEC_FIELDS.has(k)));
  if (kept.length) fields['allowed-tools'] = kept.join(' ');
  if (!head.body.trim()) notes.push('The merged skill has no instructions below its frontmatter; edit the body before saving.');
  const rationale = notes.length ? `${reply.rationale.trim()}\n\nChecked after the model replied:\n${notes.map((n) => `- ${n}`).join('\n')}` : reply.rationale.trim();
  return { name, description, body: renderSkill(fields, head.metadata, head.body), rationale };
}

// Before a model's draft is shown: hidden characters are taken out, and what the text check finds is pointed out.
export function screenDraft<T extends { description: string; body: string; rationale: string }>(draft: T, config: Pick<Config, 'scanMaxChars' | 'scanPhrases'>): T {
  const [description, body] = [stripHidden(draft.description), stripHidden(draft.body)];
  const notes = scanText(body.text, config).filter((f) => f.kind === 'steering' || f.kind === 'homoglyph')
    .map((f) => `Check line ${f.line}: ${f.kind === 'steering' ? `${f.reason} This is a phrase heuristic, so read it before saving.` : 'a word mixes look-alike letters from another alphabet.'}`);
  const removed = body.removed + description.removed;
  if (removed) notes.unshift(`Removed ${removed} hidden character${removed === 1 ? '' : 's'} the model wrote.`);
  return notes.length ? { ...draft, description: description.text, body: body.text, rationale: `${draft.rationale}\n\nText check:\n${notes.map((n) => `- ${n}`).join('\n')}` } : draft;
}

export async function draftMerge(library: SkillLibrary, chat: ChatService, ids: string[], signal?: AbortSignal): Promise<SkillMergeDraft> {
  const { config } = library;
  const sources = readSources(library, ids);
  const blocker = mergeBlocker(sources.map((s) => s.summary), 0);
  if (blocker) throw new HttpError(`Not merged. ${blocker}`, 422);
  const raw = await chat.complete(
    [{ role: 'system', content: config.skillMergePrompt }, { role: 'user', content: prompt(sources) }],
    { json: REPLY_SCHEMA, maxTokens: config.skillMergeMaxTokens, ...(signal ? { signal } : {}) },
  );
  const reply = parseReply(raw);
  return {
    id: randomUUID(), ...screenDraft(verify(reply, sources), config), kept: reply.kept, dropped: reply.dropped,
    sources: sources.map((s) => ({ id: s.summary.id, name: s.summary.name, path: s.summary.path })),
    model: chat.id, createdAt: new Date().toISOString(),
  };
}
