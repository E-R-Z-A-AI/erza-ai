import path from 'node:path';
import type { ProviderDescriptor, RiskTier, SessionRecord } from '../../../../contracts/api.ts';
import { withinWrites } from '../board/index.ts';
import { COMMAND_TOOLS } from './danger.ts';
import { isReadOnlyCommand, type ReadOnlyAllowlist } from './read-only-command.ts';

export const shellOutsideScope = (r: Pick<SessionRecord, 'teamWrites'>, tool: string, command: string | undefined, allow: ReadOnlyAllowlist): boolean =>
  !!r.teamWrites?.length && COMMAND_TOOLS.has(tool) && !(command !== undefined && isReadOnlyCommand(command, allow));

export const shellScopeRefusal = (writes: readonly string[]): string => `A scoped task runs only read-only shell commands on its own (it may change only ${writes.join(', ')}). Use the file tools for edits, or tell the lead you need more.`;

// A write with no known path counts as outside: the scope is only ever a reason to ask or refuse.
export function outsideWriteScope(r: Pick<SessionRecord, 'teamWrites' | 'root'>, tier: RiskTier, paths: readonly string[] | undefined): boolean {
  if (!r.teamWrites?.length || tier !== 'write') return false;
  if (!paths?.length) return true;
  return paths.some((p) => !withinWrites(path.isAbsolute(p) ? path.relative(r.root, p) : p, r.teamWrites!));
}

export const modeAsks = (d: ProviderDescriptor | null, mode: string | undefined): boolean => d?.modes.find((m) => m.value === (mode ?? d.defaultMode))?.asks === true;

// A scope holds when the runtime asks ERZA about writes, or ERZA's pre-tool floor can refuse them.
export const scopeHolds = (d: ProviderDescriptor | null, mode: string | undefined): boolean => modeAsks(d, mode) || d?.capabilities.floorsTools === true;

export const scopeRefusal = (writes: readonly string[]): string => `This write is outside the files the lead gave this task (${writes.join(', ')}). Change only those, or tell the lead you need more.`;
