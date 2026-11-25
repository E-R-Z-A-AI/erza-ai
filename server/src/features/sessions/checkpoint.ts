import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionRecord } from '../../../../contracts/api.ts';
import { COMMAND_TOOLS } from './danger.ts';

export interface CheckpointLimits { handoffHashBytes: number; handoffCommandLimit: number; handoffFileLimit: number }

const hashOf = (root: string, file: string, maxBytes: number): string => {
  try {
    const full = path.join(root, file);
    const stat = fs.statSync(full);
    if (!stat.isFile()) return 'not a file';
    if (stat.size > maxBytes) return 'too large to hash';
    return createHash('sha256').update(fs.readFileSync(full)).digest('hex').slice(0, 12);
  } catch { return 'missing'; }
};

export function commandsRun(r: SessionRecord): { command: string; outcome: string }[] {
  const results = new Map(r.events.flatMap((e) => (e.kind === 'tool' && e.phase === 'result' ? [[e.toolId, e.isError === true] as const] : [])));
  return r.events.flatMap((e) => (e.kind === 'tool' && e.phase === 'call' && COMMAND_TOOLS.has(e.name)
    ? [{ command: e.summary, outcome: !results.has(e.toolId) ? 'no result' : results.get(e.toolId) ? 'failed' : 'ok' }] : []));
}

export function checkpoint(r: SessionRecord, files: string[], limits: CheckpointLimits): string {
  const goal = r.events.find((e) => e.kind === 'prompt');
  const lastAsk = r.events.findLast((e) => e.kind === 'prompt');
  const open = [
    ...(r.status !== 'completed' && lastAsk?.kind === 'prompt' ? [`Last request, not finished (session ${r.status}): ${lastAsk.text}`] : []),
    ...r.events.flatMap((e) => (e.kind === 'approval' && (e.state === 'denied' || e.state === 'expired') ? [`Not allowed, so not done: ${e.tool} ${e.summary}`] : [])),
  ];
  const shown = files.slice(0, limits.handoffFileLimit);
  const commands = commandsRun(r).slice(-limits.handoffCommandLimit);
  return [
    'Checkpoint, written by ERZA from the session record:',
    `Goal: ${goal?.kind === 'prompt' ? goal.text : '(not recorded)'}`,
    `Open items:\n${open.length ? open.map((o) => `- ${o}`).join('\n') : '- none recorded'}`,
    `Files changed, with the first 12 characters of the SHA-256 of their content now:\n${shown.length ? shown.map((f) => `- ${f} ${hashOf(r.root, f, limits.handoffHashBytes)}`).join('\n') : '- none that ERZA could trace'}`,
    `Commands run, newest last:\n${commands.length ? commands.map((c) => `- ${c.command} -> ${c.outcome}`).join('\n') : '- none'}`,
    'Before you do anything else, check this checkpoint against the worktree: compare each file with its hash and re-run nothing you have not looked at. Where the worktree differs, trust the worktree and say what differs.',
  ].join('\n\n');
}
