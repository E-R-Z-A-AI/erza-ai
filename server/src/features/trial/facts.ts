import { isActiveSession, type SessionRecord, type SessionStatus } from '../../../../contracts/api.ts';
import { checkedAfterEdit, commandVerdict, ranNoCheck, SHELL_TOOLS, shellCommands } from '../evidence/index.ts';
import { skillsOpened } from '../sessions/index.ts';

// ERZA's own tools as the runtimes name them: mcp__erza-tools__<tool> (Claude) or erza-tools/<tool> (Codex).
const ERZA_TOOL = /^(?:mcp__erza-tools__|erza-tools\/)?(knowledge_search|related_files|session_search|recall_memory|impact|transcribe_file|ocr_file|list_projects|recent_conversations|project_knowledge_search|search_everything|file_outline|hand_to_project)$/;
const ERZA_SERVER = 'erza-tools';
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob']);
const BLOCKED = /"permissionDecision"\s*:\s*"deny"|"decision"\s*:\s*"block"/;
const KIT_COMMAND = /workflow\.ps1/i;

export interface ApprovalFact { asked: boolean; by: string | null; allowed: boolean; expired: boolean; dangerous: boolean }
// Read from another branch's Auto picker when a session carries it; absent in builds without it.
interface AutoStamp { overridden?: unknown }

export interface SessionFact {
  id: string; projectId: string; projectName: string; title: string; status: SessionStatus;
  createdAt: number; endedAt: number;
  fresh: number | null; cached: number | null; output: number | null; costUsd: number | null;
  toolCalls: number; shellCalls: number; readCalls: number; hadErza: boolean; erzaCalls: Map<string, number>;
  approvals: ApprovalFact[]; hookBlocks: number; limited: boolean;
  failedCommand: boolean; unchecked: boolean; kitRuns: number; kitFailed: number; skillsOpened: boolean;
  auto: { overridden: boolean } | null;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const add = (a: number | null, b: number | null) => (b === null ? a : (a ?? 0) + b);

// One pass over a finished session; running sessions are left out until they end.
export function factOf(r: SessionRecord, checkCommands: string[]): SessionFact | null {
  if (isActiveSession(r.status)) return null;
  const ended = r.events.findLast((e) => e.kind === 'status' && e.status === r.status)?.at ?? r.updatedAt;
  const f: SessionFact = {
    id: r.id, projectId: r.projectId, projectName: r.projectName, title: r.title, status: r.status,
    createdAt: Date.parse(r.createdAt), endedAt: Date.parse(ended),
    fresh: null, cached: null, output: null, costUsd: null, toolCalls: 0, shellCalls: 0, readCalls: 0, hadErza: r.capabilities?.mcp.some((m) => m.name === ERZA_SERVER) === true, erzaCalls: new Map(),
    approvals: [], hookBlocks: 0, limited: r.status === 'limited', failedCommand: false, unchecked: false, kitRuns: 0, kitFailed: 0,
    skillsOpened: false, auto: null,
  };
  const approvals = new Map<string, ApprovalFact>();
  for (const e of r.events) {
    if (e.kind === 'tool' && e.phase === 'call') {
      f.toolCalls++;
      if (SHELL_TOOLS.has(e.name)) f.shellCalls++;
      if (READ_TOOLS.has(e.name)) f.readCalls++;
      const erza = ERZA_TOOL.exec(e.name)?.[1];
      if (erza) f.erzaCalls.set(erza, (f.erzaCalls.get(erza) ?? 0) + 1);
    } else if (e.kind === 'hook' && (e.exitCode === 2 || BLOCKED.test(e.output ?? ''))) f.hookBlocks++;
    else if (e.kind === 'result') {
      f.costUsd = add(f.costUsd, num(e.costUsd));
      if (e.limit) f.limited = true;
      const input = num(e.usage?.input_tokens);
      const output = num(e.usage?.output_tokens);
      if (input === null && output === null) continue;
      const cached = num(e.usage?.cached_input_tokens) ?? 0;
      f.cached = add(f.cached, cached);
      f.fresh = add(f.fresh, Math.max(0, (input ?? 0) - cached));
      f.output = add(f.output, output ?? 0);
    } else if (e.kind === 'approval') {
      let a = approvals.get(e.approvalId);
      if (!a) approvals.set(e.approvalId, a = { asked: false, by: null, allowed: false, expired: false, dangerous: false });
      if (e.danger) a.dangerous = true;
      if (e.state === 'pending') { a.asked = true; continue; }
      a.allowed = e.state === 'allowed';
      a.expired = e.state === 'expired';
      a.by = e.decidedBy ?? (a.expired ? 'timeout' : 'person');
    }
  }
  f.approvals = [...approvals.values()];
  if (f.erzaCalls.size) f.hadErza = true;
  f.skillsOpened = skillsOpened(r).length > 0;
  f.failedCommand = commandVerdict(r.events) !== 'pass';
  f.unchecked = ranNoCheck(checkedAfterEdit(r.events, { extra: checkCommands, verification: null }));
  for (const c of shellCommands(r.events)) if (KIT_COMMAND.test(c.command)) { f.kitRuns++; if (c.state === 'failed') f.kitFailed++; }
  const auto = (r as SessionRecord & { auto?: AutoStamp }).auto;
  if (auto && typeof auto === 'object') f.auto = { overridden: auto.overridden === true };
  return f;
}
