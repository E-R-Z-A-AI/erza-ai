import type { z } from 'zod';
import { HttpError } from '../../../shared/http.ts';
import { fenceUntrusted, withUntrustedNotice } from '../../../shared/untrusted.ts';

export type SmartRole = 'writer' | 'breakdown';
// One tool-free model call through the agent profile set for the role; the composition root holds the spend gate.
export interface BoardModel { ask(role: SmartRole, prompt: string, o: { signal: AbortSignal; projectId: string }): Promise<{ text: string; costUsd: number | null }> }
export interface SmartDeps {
  model: BoardModel;
  // The profile id per role; empty refuses the action before any call.
  profile: (role: SmartRole) => string;
  timeoutMs: number;
  labelChars: number;
}

export const fenced = (d: SmartDeps, text: string, source: string): string => fenceUntrusted(text, source, d.labelChars);

const SETTING: Record<SmartRole, string> = { writer: 'ACC_BOARD_WRITER_PROFILE', breakdown: 'ACC_BOARD_BREAKDOWN_PROFILE' };

// The answer must fit the schema; anything else proposes nothing.
export async function askFor<T>(d: SmartDeps, role: SmartRole, projectId: string, prompt: string, schema: z.ZodType<T>, read: (text: string) => unknown): Promise<T> {
  if (!d.profile(role)) throw new HttpError(`No agent profile is set for this (${SETTING[role]}), so ERZA cannot do it. Set one in Settings.`, 409);
  let text: string;
  try {
    text = (await d.model.ask(role, withUntrustedNotice(prompt), { signal: AbortSignal.timeout(d.timeoutMs), projectId })).text;
  } catch (e) {
    throw new HttpError(`The model call did not finish, so nothing was proposed: ${(e as Error).message}`, 502);
  }
  let raw: unknown;
  try { raw = read(text); } catch { raw = undefined; }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new HttpError('The model answered in a shape ERZA could not use, so nothing was proposed. Try again.', 502);
  return parsed.data;
}

// The last JSON object in the answer, since earlier ones may be quoted.
export function lastObject(text: string): unknown {
  const fencedBlocks = [...text.matchAll(/```(?:json)?\s*\r?\n([\s\S]*?)```/gi)];
  const body = fencedBlocks.at(-1)?.[1] ?? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return JSON.parse(body);
}
