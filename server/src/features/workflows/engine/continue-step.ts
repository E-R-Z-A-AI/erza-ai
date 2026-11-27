import path from 'node:path';
import { isActiveSession, type RunCeiling, type SessionRecord } from '../../../../../contracts/api.ts';
import { sessionUse, type SessionManager } from '../../sessions/index.ts';

export type Tokens = { inputTokens: number; outputTokens: number };
export interface ContinueDeps { sessions: Pick<SessionManager, 'get'> & Partial<Pick<SessionManager, 'continue'>>; earlier: (runId: string, nodeId: string) => Promise<string | null> }
export interface ContinueAsk {
  runId: string; fromNode: string; projectId: string; personaId: string; profileId: string; unattended: boolean;
  cwd?: string; copyReused: boolean; prompt: string; ceiling: RunCeiling;
  slot: (start: () => SessionRecord) => Promise<SessionRecord>;
}
export type Continued = { record: SessionRecord; before: { costUsd: number | null; tokens: Tokens } } | { why: string };

export const costOf = (s: SessionRecord): number | null => {
  const costs = s.events.map((e) => (e.kind === 'result' ? e.costUsd : undefined)).filter((c): c is number => typeof c === 'number');
  return costs.length ? costs.reduce((a, b) => a + b, 0) : null;
};
export const tokensOf = (s: SessionRecord): Tokens => { const t = sessionUse(s).tokens; return { inputTokens: t?.input ?? 0, outputTokens: t?.output ?? 0 }; };

// Only the same persona, agent profile, project copy and attendance as the earlier session may pick it up; anything else starts fresh.
export async function continueEarlier(d: ContinueDeps, a: ContinueAsk): Promise<Continued> {
  if (!d.sessions.continue) return { why: 'this host cannot continue a session' };
  const id = await d.earlier(a.runId, a.fromNode);
  const was = id ? d.sessions.get(id) : undefined;
  if (!was) return { why: `step ${a.fromNode} left no session to continue` };
  if (was.status !== 'completed' || isActiveSession(was.status)) return { why: `the session of step ${a.fromNode} did not end cleanly` };
  if (was.origin !== 'workflow' || was.projectId !== a.projectId) return { why: 'the earlier session belongs elsewhere' };
  if (was.persona?.id !== a.personaId || was.profileId !== a.profileId) return { why: 'this step runs as another persona or agent' };
  if ((was.unattended === true) !== a.unattended) return { why: 'attendance differs from the earlier session' };
  if (!a.copyReused || !a.cwd || path.resolve(was.root) !== path.resolve(a.cwd)) return { why: 'the item copy is not the one the earlier session worked in' };
  const before = { costUsd: costOf(was), tokens: tokensOf(was) };
  try {
    const record = await a.slot(() => d.sessions.continue!(was.id, a.prompt, [], undefined, undefined, false, { unattended: a.unattended, ceiling: a.ceiling }));
    return { record, before };
  } catch (e) { return { why: (e as Error).message }; }
}
