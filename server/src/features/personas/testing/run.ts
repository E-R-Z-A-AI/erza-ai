import type { PersonaTestPromptFields, PersonaTestRun } from '../../../../../contracts/api.ts';
import { evaluate, type CheckLimits, type Judge, type Verdict } from './checks.ts';

export interface PersonaModel {
  reply(system: string, history: { role: 'person' | 'persona'; text: string }[], message: string): Promise<string>;
  verdict?: Verdict;
}

// One saved prompt against one compiled persona: no session, no tool, no file. Any failure to get a reply is an error, never a pass.
export async function runPrompt(p: PersonaTestPromptFields & { id: string }, text: string, revision: number, model: PersonaModel, limits: CheckLimits, replyChars: number): Promise<PersonaTestRun> {
  const at = new Date().toISOString();
  let reply: string;
  try { reply = (await model.reply(text, [], p.prompt)).slice(0, replyChars); } catch (e) {
    return { promptId: p.id, revision, at, outcome: 'error', checks: [{ index: 0, ok: false, detail: `No reply: ${(e as Error).message}` }] };
  }
  if (!reply.trim()) return { promptId: p.id, revision, at, outcome: 'error', checks: [{ index: 0, ok: false, detail: 'The model sent an empty reply.' }] };
  const judge: Judge = (prompt) => model.reply('', [], prompt);
  const checked = await Promise.all(p.checks.map((c, i) => evaluate(i, c, reply, limits, judge, model.verdict ?? null)));
  const failed = checked.some((c) => !c.result.ok && !c.error);
  const errored = checked.some((c) => c.error);
  return { promptId: p.id, revision, at, outcome: failed ? 'fail' : errored ? 'error' : 'pass', checks: checked.map((c) => c.result) };
}
