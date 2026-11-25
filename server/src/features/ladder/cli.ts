import type { SessionRecord } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { ProjectRecord } from '../projects/index.ts';
import type { SessionManager } from '../sessions/index.ts';

export interface CliAnswer { text: string; costUsd: number | null }
export type CliRun = (prompt: string) => Promise<CliAnswer>;
export type CliGate = { run: CliRun } | { code: string; reason: string };
type Sessions = Pick<SessionManager, 'create' | 'cancel' | 'descriptor' | 'onTurnSettled'>;

export function sessionAnswer(record: SessionRecord): CliAnswer {
  const result = record.events.findLast((e) => e.kind === 'result');
  if (record.status !== 'completed' || !result?.ok) throw new Error(`the agent session ended ${record.status}${result && !result.ok ? ` (${result.subtype})` : ''} without an answer`);
  const text = result.text ?? record.events.findLast((e) => e.kind === 'text')?.text ?? '';
  return { text, costUsd: result.costUsd ?? null };
}

export class CliSessions {
  private readonly config: Config;
  private readonly sessions: Sessions;
  private readonly project: (id: string) => ProjectRecord | undefined;
  private readonly waiting = new Map<string, (record: SessionRecord) => void>();

  constructor(config: Config, sessions: Sessions, project: (id: string) => ProjectRecord | undefined) {
    this.config = config;
    this.sessions = sessions;
    this.project = project;
    sessions.onTurnSettled((record) => this.waiting.get(record.id)?.(record));
  }

  gate(projectId: string): CliGate {
    const project = this.project(projectId);
    if (!project) return { code: 'no-project', reason: 'The project is not known, so no agent session was started for it.' };
    if (project.study) return { code: 'study-mode', reason: 'The project is in study mode, so the cli rung did not start an agent session.' };
    const runtime = this.config.ladderCliRuntime;
    const readOnly = this.sessions.descriptor(runtime)?.study?.mode;
    if (!readOnly) return { code: 'runtime-missing', reason: `The cli rung's runtime '${runtime}' is missing or has no read-only mode, so it was skipped.` };
    return { run: (prompt) => this.run(project, runtime, readOnly, prompt) };
  }

  private async run(project: ProjectRecord, runtime: string, mode: string, prompt: string): Promise<CliAnswer> {
    const { id } = this.sessions.create(project, runtime, prompt, mode, { unattended: true, actor: 'app', title: 'Doc draft (escalation ladder)' });
    const settled = new Promise<SessionRecord>((resolve) => this.waiting.set(id, resolve));
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        try { this.sessions.cancel(id, 'app', 'The ladder time limit passed'); } catch { /* already over */ }
        reject(new Error(`the agent session did not answer within ${this.config.ladderCliTimeoutMs} ms`));
      }, this.config.ladderCliTimeoutMs);
    });
    try { return sessionAnswer(await Promise.race([settled, late])); } finally { clearTimeout(timer); this.waiting.delete(id); }
  }
}
