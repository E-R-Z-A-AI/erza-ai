import { randomUUID } from 'node:crypto';
import type { SessionRecord, SkillMergeDraft } from '../../../../../contracts/api.ts';
import { HttpError } from '../../../shared/http.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import { shellCommands } from '../../evidence/index.ts';
import type { ChatService } from '../../models/index.ts';
import { parseSkillHead } from '../frontmatter.ts';
import type { SkillLibrary } from '../library.ts';
import { screenDraft, slugName } from '../merge/compose.ts';
import { renderSkill } from '../merge/skill-file.ts';
import { specWarnings } from '../spec.ts';
import { digestOf } from './digest.ts';

const REPLY_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['name', 'description', 'body', 'rationale', 'updates'],
  properties: { name: { type: 'string' }, description: { type: 'string' }, body: { type: 'string' }, rationale: { type: 'string' }, updates: { type: 'boolean' } },
};
const WHEN = /\b(use|when)\b/i;
const NOT_WHEN = /do not use|don't use|not for/i;
const STEPS = /^\s*(?:\d+[.)]|[-*])\s/m;
const UNUSABLE = 'The chat model did not reply with a usable skill. Try again, or choose a stronger model in Models.';

export interface Closest { id: string; name: string; path: string; owned: boolean; text: string }
interface Reply { name: string; description: string; body: string; rationale: string; updates: boolean }

const fence = (text: string) => text.replace(/<(\/?)existing-skill/gi, '<$1existing_skill');

function parseReply(raw: string): Reply {
  let parsed: unknown;
  try { parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { parsed = null; }
  const r = parsed as Partial<Reply> | null;
  if (!r || typeof r.name !== 'string' || typeof r.description !== 'string' || typeof r.body !== 'string' || typeof r.rationale !== 'string') throw new HttpError(UNUSABLE, 502);
  return { ...(r as Reply), updates: r.updates === true };
}

function checked(reply: Reply, closest: Closest | null, suffix: string): { name: string; description: string; body: string } {
  const head = parseSkillHead(reply.body);
  const description = (reply.description || head.fields.description || '').replace(/\s+/g, ' ').trim();
  const improving = closest !== null && reply.updates;
  const name = improving ? slugName(closest.owned ? closest.name : `${closest.name}${suffix}`) : slugName(reply.name || head.fields.name || '');
  const missing: string[] = [];
  if (!name || specWarnings({ name, description }, name).length) missing.push('a valid name and description');
  if (!WHEN.test(description)) missing.push('a description that says when to use it');
  if (!STEPS.test(head.body)) missing.push('steps');
  if (!NOT_WHEN.test(head.body)) missing.push('a "do not use when" line');
  if (missing.length) throw new HttpError(`${UNUSABLE} The draft was missing ${missing.join(', ')}.`, 502);
  return { name, description, body: renderSkill({ name, description }, {}, head.body) };
}

const cutter = (chars: number) => (text: string) => redactSecrets(text).text.slice(0, chars);

export async function draftFromSession(library: SkillLibrary, chat: ChatService, record: SessionRecord, closest: Closest | null, signal?: AbortSignal): Promise<SkillMergeDraft> {
  const { config } = library;
  const d = digestOf(record);
  const cut = cutter(Math.floor(config.skillGrowInputChars / 2));
  const data = JSON.stringify({ personAsked: cut(d.prompts.join('\n\n')), assistantFinalReply: cut(d.reply), toolsUsed: d.tools });
  return compose(library, chat, { prompt: config.skillGrowPrompt, closest, data, sessionId: record.id, signal });
}

// Failed command lines are sent here, unlike a session saved as a skill: they are what went wrong.
export async function draftFromFailures(library: SkillLibrary, chat: ChatService, skill: Closest, records: SessionRecord[], signal?: AbortSignal): Promise<SkillMergeDraft> {
  const { config } = library;
  const cut = cutter(Math.floor(config.skillGrowInputChars / (2 * Math.max(1, records.length))));
  const data = JSON.stringify({ sessions: records.map((r) => {
    const d = digestOf(r);
    return { personAsked: cut(d.prompts.join('\n\n')), ended: r.status, failedCommands: shellCommands(r.events).filter((c) => c.state === 'failed').map((c) => cut(c.command)), assistantFinalReply: cut(d.reply) };
  }) });
  const draft = await compose(library, chat, { prompt: config.skillRepairPrompt, closest: skill, data, sessionId: records[0]?.id, signal });
  if (!draft.updates) throw new HttpError(`${UNUSABLE} It wrote a new skill instead of improving ${skill.name}.`, 502);
  return draft;
}

async function compose(library: SkillLibrary, chat: ChatService, o: { prompt: string; closest: Closest | null; data: string; sessionId?: string; signal?: AbortSignal }): Promise<SkillMergeDraft> {
  const { config } = library;
  const { closest } = o;
  const cut = cutter(Math.floor(config.skillGrowInputChars / 2));
  const existing = closest ? `<existing-skill name="${closest.name.replaceAll('"', "'")}">\n${fence(cut(closest.text))}\n</existing-skill>\n\n` : '';
  const raw = await chat.complete(
    [{ role: 'system', content: o.prompt }, { role: 'user', content: existing + o.data }],
    { json: REPLY_SCHEMA, maxTokens: config.skillGrowMaxTokens, ...(o.signal ? { signal: o.signal } : {}) },
  );
  const reply = parseReply(raw);
  const skill = screenDraft({ ...checked(reply, closest, config.skillGrowCopySuffix), rationale: reply.rationale.trim() }, config);
  return {
    id: randomUUID(), ...skill, kept: [], dropped: [], sources: [], model: chat.id, createdAt: new Date().toISOString(), ...(o.sessionId ? { sessionId: o.sessionId } : {}),
    ...(closest && reply.updates ? { updates: { id: closest.id, name: closest.name, path: closest.path, owned: closest.owned, before: closest.text } } : {}),
  };
}
