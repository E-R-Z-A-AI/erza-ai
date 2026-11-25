import { createHash } from 'node:crypto';
import { MCP_TOOL_RULES, type McpProjectTools, type McpToolChange, type McpToolRule } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';

// Per tool: hashes of its description and of its input schema, so a change can be named without keeping the text.
export interface ToolPrint { hash: string; tools: Record<string, { d: string; s: string }> }
interface Pin extends ToolPrint { approvedAt: string }
// seeded: the connection's starting rules were written once; after that they are the person's.
interface Entry { rules: Record<string, 'allow' | 'deny'>; pin?: Pin; seeded?: true }
type PolicyFile = Record<string, Record<string, Entry>>;

const FILE = 'mcp-policy.json';
// The MCP specification's limit on a tool name.
const TOOL_NAME_CHARS = 128;

type Loose = Record<string, unknown>;
const record = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
// Key order is sorted, so a server that reorders the same schema is not reported as changed.
const stable = (v: unknown): string => (Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Loose)[k])}`).join(',')}}`
    : JSON.stringify(v) ?? 'null');

export function toolPrint(tools: { name: string; description?: string; inputSchema?: unknown }[]): ToolPrint {
  const entries = Object.fromEntries(tools.map((t) => [t.name, { d: sha(t.description ?? ''), s: sha(stable(t.inputSchema ?? null)) }]));
  return { hash: sha(stable(entries)), tools: entries };
}

export function toolChanges(approved: ToolPrint, current: ToolPrint): McpToolChange[] {
  const changes: McpToolChange[] = [];
  for (const [tool, now] of Object.entries(current.tools)) {
    const then = approved.tools[tool];
    if (!then) changes.push({ tool, change: 'added' });
    else if (then.d !== now.d) changes.push({ tool, change: 'description changed' });
    else if (then.s !== now.s) changes.push({ tool, change: 'input changed' });
  }
  for (const tool of Object.keys(approved.tools)) if (!current.tools[tool]) changes.push({ tool, change: 'removed' });
  return changes.sort((a, b) => a.tool.localeCompare(b.tool));
}

// Per project and connection: the person's allow and deny rules for single tools, and the tool list they approved.
export class McpPolicy {
  private readonly store: Store;
  private readonly ruleLimit: number;
  private file: PolicyFile;

  constructor(store: Store, ruleLimit: number) {
    this.store = store;
    this.ruleLimit = ruleLimit;
    let raw: Loose = {};
    try { raw = record(store.readJson<unknown>(FILE, {})); } catch { store.quarantine(FILE); }
    this.file = Object.fromEntries(Object.entries(raw).map(([project, connections]) => [project, Object.fromEntries(Object.entries(record(connections)).map(([id, e]) => {
      const entry = record(e);
      const rules = Object.fromEntries(Object.entries(record(entry.rules)).filter((r): r is [string, 'allow' | 'deny'] => r[1] === 'allow' || r[1] === 'deny'));
      const pin = record(entry.pin);
      return [id, { rules, ...(entry.seeded === true ? { seeded: true as const } : {}), ...(typeof pin.hash === 'string' && typeof pin.approvedAt === 'string' ? { pin: { hash: pin.hash, approvedAt: pin.approvedAt, tools: record(pin.tools) as ToolPrint['tools'] } } : {}) }];
    }))]));
  }

  rules(projectId: string, connectionId: string): Record<string, 'allow' | 'deny'> { return { ...this.file[projectId]?.[connectionId]?.rules }; }

  setRule(projectId: string, connectionId: string, tool: unknown, rule: unknown): void {
    if (typeof tool !== 'string' || !tool || tool.length > TOOL_NAME_CHARS || /[\u0000-\u001f]/.test(tool)) throw new HttpError(`A tool name is 1 to ${TOOL_NAME_CHARS} characters.`);
    if (!MCP_TOOL_RULES.includes(rule as McpToolRule)) throw new HttpError(`rule must be ${MCP_TOOL_RULES.join(', ')}.`);
    const entry = this.entry(projectId, connectionId);
    const { [tool]: _old, ...rest } = entry.rules;
    if (rule !== 'ask' && Object.keys(rest).length >= this.ruleLimit) throw new HttpError(`A connection holds at most ${this.ruleLimit} tool rules.`);
    entry.rules = rule === 'ask' ? rest : { ...rest, [tool]: rule as 'allow' | 'deny' };
    this.save();
  }

  // Once per project and connection; false when it was done before.
  seed(projectId: string, connectionId: string, allow: string[]): boolean {
    const entry = this.entry(projectId, connectionId);
    if (entry.seeded) return false;
    entry.rules = { ...Object.fromEntries(allow.map((tool) => [tool, 'allow' as const])), ...entry.rules };
    entry.seeded = true;
    this.save();
    return true;
  }

  // Returns whether a different tool list had been approved before.
  pin(projectId: string, connectionId: string, print: ToolPrint): boolean {
    const entry = this.entry(projectId, connectionId);
    const again = entry.pin !== undefined && entry.pin.hash !== print.hash;
    entry.pin = { ...print, approvedAt: new Date().toISOString() };
    this.save();
    return again;
  }

  unpin(projectId: string, connectionId: string): void {
    const entry = this.file[projectId]?.[connectionId];
    if (!entry?.pin) return;
    delete entry.pin;
    this.save();
  }

  status(projectId: string, connectionId: string, current: ToolPrint | null): McpProjectTools {
    const entry = this.file[projectId]?.[connectionId];
    const pin = entry?.pin;
    const changes = pin && current && pin.hash !== current.hash ? toolChanges(pin, current) : [];
    const state = !current ? 'not-checked' : !pin ? 'unpinned' : pin.hash === current.hash ? 'approved' : 'changed';
    return { rules: { ...entry?.rules }, pin: { state, approvedAt: pin?.approvedAt ?? null, changes } };
  }

  forgetProject(projectId: string): void {
    if (!this.file[projectId]) return;
    delete this.file[projectId];
    this.save();
  }

  private entry(projectId: string, connectionId: string): Entry {
    const project = (this.file[projectId] ??= {});
    return (project[connectionId] ??= { rules: {} });
  }

  private save(): void { this.store.writeJson(FILE, this.file); }
}
