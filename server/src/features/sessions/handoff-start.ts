import fs from 'node:fs';
import type { SessionRecord } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { ProjectRecord } from '../projects/index.ts';
import { handoffPreamble } from './handoff.ts';
import type { SessionExtras, SessionManager } from './manager.ts';
import type { SessionChoice, SessionRouteDeps } from './routes.ts';

export interface HandoffDeps {
  config: Config;
  sessions: SessionManager;
  extras?: SessionRouteDeps['extras'];
  changedFiles?: SessionRouteDeps['changedFiles'];
  record?: (sessionId: string) => string | null;
}

export interface HandoffStart { runtime: unknown; mode?: unknown; prompt: string; model?: string; confirmDangerous?: boolean; choice?: SessionChoice; more?: SessionExtras }

export async function startHandoff({ config, sessions, extras, changedFiles, record }: HandoffDeps, from: SessionRecord, project: ProjectRecord, o: HandoffStart): Promise<SessionRecord> {
  const descriptor = sessions.descriptorFor(o.runtime);
  const given = descriptor && extras ? await extras(project, descriptor, o.choice ?? {}) : {};
  // An isolated session's changes live only in its copy, so the handoff continues there while the copy exists.
  const copy = from.root !== project.path && fs.existsSync(from.root) ? from.root : undefined;
  const told = handoffPreamble(from, sessions.descriptor(from.provider)?.name ?? from.provider, changedFiles?.(from) ?? [], config, copy, record?.(from.id) ?? undefined);
  try {
    return sessions.create(project, o.runtime, o.prompt, o.mode, {
      ...given, ...(copy ? { cwd: copy } : {}), preamble: [given.preamble, told].filter(Boolean).join('\n\n'), title: from.title, handoffFrom: from.id,
      confirmDangerous: o.confirmDangerous === true, ...(from.study ? { study: true } : {}), ...(from.persona ? { persona: from.persona } : {}), ...(o.model ? { model: o.model } : {}), ...o.more,
    });
  } catch (error) { await given.release?.(); throw error; }
}
