import type { ApprovalPolicy, DecidedBy, DecisionRef, RiskTier } from '../../../../contracts/api.ts';
import { claudeMcpToolName } from './providers/claude.ts';
import { codexServerName } from './providers/codex-app-server.ts';
import type { Danger } from './danger.ts';
import type { McpLaunch, SessionGrant } from './providers/types.ts';
import { ALWAYS_ASK } from './risk.ts';
import { evaluateRequest, refOf, type Decision, type Probe, type Slot, type Step } from './permissions/evaluate.ts';

// Claude names an MCP tool mcp__server__tool; the Codex adapters name it server/tool, both with the server key sanitised.
export function mcpToolRule(tool: string, servers: McpLaunch[]): 'allow' | 'deny' | null {
  let found: 'allow' | 'deny' | null = null;
  for (const s of servers) {
    for (const [name, rule] of Object.entries(s.toolRules ?? {})) {
      const codex = tool === `${codexServerName(s.name)}/${name}`;
      if (!codex && tool !== claudeMcpToolName(s.name, name)) continue;
      if (rule === 'deny') return 'deny';
      // A sanitised Claude name cannot tell my.tool from my_tool, so an allow counts there only for a name that was already clean.
      if (codex || codexServerName(name) === name) found = 'allow';
    }
  }
  return found;
}

// Runtimes key MCP servers by a sanitised name; connections that sanitise alike would share tool names, so later ones get a suffix.
export function uniqueServerNames<T extends { name: string }>(specs: T[]): T[] {
  const seen = new Set<string>();
  return specs.map((s) => {
    let name = s.name;
    for (let n = 2; seen.has(codexServerName(name)); n++) name = `${s.name}_${n}`;
    seen.add(codexServerName(name));
    return name === s.name ? s : { ...s, name };
  });
}

export interface RequestFacts {
  tool: string; tier: RiskTier; command: string | undefined; danger: Danger | null; unattended: boolean; opaque?: boolean;
  // Tiers the session's persona may never use: only ever narrows, before anything that could allow.
  denies?: readonly RiskTier[];
  study?: boolean;
  servers: McpLaunch[]; policy: ApprovalPolicy | undefined;
  rule: (command: string) => { id: string; pattern: string } | null;
  // offer: the session grant the request may be answered by; granted: whether the person already allowed a key of it.
  offer: SessionGrant | undefined; granted: (key: string) => boolean;
  // kind: the kind of command the person allowed for this session that covers this one, if any.
  kind?: (command: string) => string | null;
  // trusted: the project allows soft danger kinds; kit: the command is the project's own kit runner.
  trusted?: boolean; kit?: boolean;
  // mustAsk: a team member's risky operation, which no policy, rule, MCP setting, trusted project or earlier grant answers.
  mustAsk?: boolean;
  // waits: an unattended workflow run whose project lets its requests wait for the person; nothing but the person answers.
  waits?: boolean;
  // auto: the project runs automatically and, unattended, this session is isolated.
  auto?: boolean;
}

export const softGrantKey = (kind: string): string => `danger:${kind}`;
export const KIND_GRANT = 'kind:';
const softOf = (f: RequestFacts): string[] | null => (f.danger && !f.danger.refuse && !f.danger.gate && !f.opaque && f.command !== undefined ? f.danger.soft ?? null : null);
export interface Verdict { allow: boolean; reason: string; decidedBy?: DecidedBy; ref?: DecisionRef; scope?: 'session'; outcome?: string; ruleId?: string }

const verdictOf = ({ step }: Decision): Verdict | null => {
  if (!step) return null;
  const ref = refOf(step);
  return { allow: step.allow, reason: step.reason, ...(step.layer ? { decidedBy: step.layer } : {}), ...(ref ? { ref } : {}), ...(step.scope ? { scope: step.scope } : {}), ...(step.outcome ? { outcome: step.outcome } : {}), ...(step.ruleId ? { ruleId: step.ruleId } : {}) };
};

export const STUDY_REFUSAL: Step = { allow: false, layer: 'floor', reason: 'Study mode only reads: nothing is written or run for this session.', fact: 'the session is in study mode', outcome: 'refused: study mode' };

const floorProbe = (f: RequestFacts): Probe => () => (f.danger?.refuse && !f.danger.gate
  ? { allow: false, layer: 'floor', reason: `ERZA never runs this: ${f.danger.reason}. If you mean it, run it yourself in a terminal.`, fact: f.danger.reason, outcome: 'refused: never allowed' } : f.study && f.tier !== 'read' ? STUDY_REFUSAL : null);

export const personaProbe = (tier: RiskTier, denies: readonly RiskTier[] | undefined): Probe => () => (denies?.includes(tier)
  ? { allow: false, layer: 'persona', reason: `This session's persona may not use ${tier} tools.`, fact: `the persona may not use ${tier} tools`, outcome: 'denied by persona', tier } : null);

const mcpProbe = (f: RequestFacts): Probe => () => {
  const mcp = mcpToolRule(f.tool, f.servers);
  if (mcp === 'deny') return { allow: false, layer: 'mcp', reason: 'Denied by your MCP tool policy.', fact: `the tool ${f.tool} is set to deny`, outcome: 'denied by policy' };
  // An allowed MCP tool can still carry a dangerous command; only the person answers that.
  if (mcp === 'allow' && !f.danger && !f.mustAsk) return { allow: true, layer: 'mcp', reason: 'Allowed by your MCP tool policy.', fact: `the tool ${f.tool} is set to allow`, outcome: 'allowed by policy' };
  return null;
};

const policyProbe = (f: RequestFacts): Probe => () => {
  if (f.auto && !f.mustAsk && !f.danger && !f.opaque && !ALWAYS_ASK.has(f.tool) && f.tier !== 'external') return { allow: true, layer: 'policy', reason: 'Allowed: this project runs automatically.', fact: 'the project runs automatically', outcome: 'allowed: automatic project', tier: f.tier };
  // Unattended, a tier policy, a command rule or a session grant could approve an escape nobody sees.
  if (f.unattended && f.waits) return null;
  if (f.unattended) return { allow: false, layer: 'unattended', reason: `unattended run: nobody to ask${f.danger ? ` · ${f.danger.reason}` : ''}`, fact: 'nobody is there to ask' };
  if (f.mustAsk) return null;
  const soft = softOf(f);
  const policy = f.policy;
  if (soft && f.tier === 'shell' && policy?.shell === 'allow-logged' && !ALWAYS_ASK.has(f.tool) && (f.trusted || f.kit)) {
    const why = `${f.trusted ? 'trusted project' : "the project's own kit runner"}, ${soft.join(' + ')}`;
    return { allow: true, layer: 'rule', reason: `Allowed: ${why}`, fact: `${f.trusted ? 'scripts are trusted in this project' : "the project's own kit runner"}: ${soft.join(' + ')}`, outcome: `allowed: ${why}` };
  }
  if (soft && !ALWAYS_ASK.has(f.tool) && soft.every((k) => f.granted(softGrantKey(k)))) return { allow: true, reason: `Allowed for this session earlier in ERZA: ${soft.join(' + ')}`, fact: 'allowed for this session', scope: 'session', outcome: 'allowed: session grant, ' + soft.join(' + ') };
  const rule = f.danger || f.opaque || f.command === undefined ? null : f.rule(f.command);
  if (rule) return { allow: true, layer: 'rule', reason: `Allowed by your rule: ${rule.pattern}`, fact: `your rule ${rule.pattern}`, outcome: 'allowed by your rule', ruleId: rule.id, passed: [{ layer: 'policy', said: 'pass', fact: '' }] };
  if (policy?.[f.tier] === 'allow-logged' && !ALWAYS_ASK.has(f.tool) && !f.danger && !f.opaque) return { allow: true, layer: 'policy', reason: `Allowed by your policy for ${f.tier}.`, fact: `${f.tier} is set to allow and log`, outcome: 'allowed by policy', tier: f.tier };
  const kind = f.danger || f.opaque || f.command === undefined || ALWAYS_ASK.has(f.tool) ? null : f.kind?.(f.command) ?? null;
  if (kind) return { allow: true, reason: `Allowed for this session earlier in ERZA: commands that start ${kind}`, fact: 'allowed for this session', scope: 'session', outcome: `allowed: session grant, ${kind}` };
  if (!f.danger && !f.opaque && f.offer?.keys.length && f.offer.keys.every(f.granted)) return { allow: true, reason: `Allowed for this session earlier in ERZA: ${f.offer.covers}`, fact: 'allowed for this session', scope: 'session' };
  return null;
};

export const requestProbes = (f: RequestFacts): Partial<Record<Slot, Probe>> => ({ floor: floorProbe(f), persona: personaProbe(f.tier, f.denies), mcp: mcpProbe(f), policy: policyProbe(f) });

// What was decided in advance for this request, or null when a person has to be asked.
export const decideRequest = (f: RequestFacts): Verdict | null => verdictOf(evaluateRequest(requestProbes(f), 'request'));
