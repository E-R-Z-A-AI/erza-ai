import { createHmac, randomBytes } from 'node:crypto';

const salt = randomBytes(16);

export const keyedHash = (value: string): string => createHmac('sha256', salt).update(value).digest('hex').slice(0, 8);

export type LogKind = 'telegram.started' | 'telegram.conflict' | 'telegram.refused' | 'telegram.left' | 'telegram.error' | 'handoff.asked' | 'handoff.taken' | 'handoff.ended' | 'handoff.timeout' | 'handoff.unavailable' | 'staff.paired' | 'staff.unpaired' | 'staff.refused' | 'bundle.verified' | 'bundle.refused' | 'chat.started' | 'chat.message' | 'chat.replied' | 'chat.refused' | 'chat.limited' | 'chat.expired' | 'guard' | 'egress.refused' | 'admin.read' | 'admin.deleted' | 'admin.evals' | 'admin.staff' | 'usage.read' | 'hook.accepted' | 'hook.refused';

// A line holds ids, names, durations and outcomes; message text, tokens, keys and addresses never reach it.
export const logLine = (kind: LogKind, fields: Record<string, string | number | boolean | null> = {}): void => {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), kind, ...fields })}\n`);
};
