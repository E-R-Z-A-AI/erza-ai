import { PERSONA_DENIABLE, PERSONA_MAY_NOT, RISK_TIERS, TIER_PLAIN, type LayerView, type PersonaDeniable, type ProjectPermissions, type RuntimeSandbox, type SandboxStatus } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import type { ProjectRecord } from '../../projects/index.ts';
import type { CommandRules } from '../command-rules.ts';

export interface Personas { list(): { id: string; name: string; denies: readonly PersonaDeniable[] }[] }
export interface ViewSources { config: Config; rules: Pick<CommandRules, 'list'>; personas: Personas; sandbox?: SandboxStatus | null }

export function sandboxItem({ mode, scope, claude, codex }: SandboxStatus): LayerView['items'][number] {
  const state = (name: string, r: RuntimeSandbox) => (r.available ? `${name} runs sandboxed` : `${name} is not sandboxed (${r.reason.replace(/.$/, '')})`);
  const text = mode === 'off' ? "Agent sandbox: off. A script an agent runs can read ERZA's keys and data." : `Agent sandbox (${mode}, ${mode === 'preferred' && scope === 'risky' ? 'for bypass, full access and unattended runs' : 'for every session'}): ${state('Claude Code', claude)}; ${state('Codex', codex)}.`;
  return { text, key: 'sandbox', link: '#/settings', loose: mode === 'off' || (mode === 'preferred' && !(claude.available && codex.available)) };
}

const here = (projectId: string, layer: string) => `#/permissions/${encodeURIComponent(projectId)}/layer/${layer}`;
// Each line is tied to a real refusal by tests/unit/permissions-floor.test.ts.
export const FLOOR_RULES = [
  'Deleting your whole disk or home folder',
  'A fork bomb',
  'Formatting or overwriting a disk',
  'Piping a download straight into a shell',
  'Shutting down or restarting the computer',
  'Removing every scheduled job (crontab -r)',
  "Reaching ERZA's own bridge, token or data folder",
  'In a run nobody is watching: any command outside the allowed list',
];

export function permissionsOf(p: ProjectRecord, { config, rules, personas, sandbox }: ViewSources): ProjectPermissions {
  const policy = p.approvalPolicy ?? {};
  const guardLoose = !config.dataGuard || config.dataGuardMode === 'warn';
  const tiers = RISK_TIERS.map((tier) => {
    const on = policy[tier] === 'allow-logged';
    return { text: `${TIER_PLAIN[tier]}: ${on ? 'allowed without asking, and logged' : 'asks you first'}`, key: tier, link: here(p.id, 'policy'), loose: on && config.defaultApprovalPolicy[tier] !== 'allow-logged' };
  });
  const policyItems: LayerView['items'] = [
    ...tiers,
    { text: `Codex full access: ${p.fullAccess ? 'allowed in this project' : 'off'}`, key: 'fullAccess', link: here(p.id, 'policy'), loose: p.fullAccess === true },
    { text: `Commands ERZA cannot read: ${p.runUnreadable ? 'run in bypass mode' : 'refused (recommended)'}; unattended runs always refuse them. You can change this any time. It does nothing under Codex full access.`, key: 'runUnreadable', link: here(p.id, 'policy'), loose: p.runUnreadable === true },
    ...(sandbox ? [sandboxItem(sandbox)] : []),
    { text: p.autonomy === 'bypass' ? 'Bypass while isolated: in sessions that run inside the sandbox approvals are off, so ERZA cannot ask before a command runs, dangerous ones included; it still refuses what it never runs and records dangerous commands. Anywhere else the session works as Automatic.' : p.autonomy ? 'Automatic: agents here work without asking, and it is logged. Dangerous commands, unknown tools, questions and team steps that must ask still come to you. In unattended runs (workflow steps, schedules) only while the session is isolated.' : 'Automatic: off. Agents ask as set above.', key: 'autonomy', link: `#/project-settings/${encodeURIComponent(p.id)}`, loose: p.autonomy !== undefined },
    { text: 'Per-tool rules for MCP servers are set on the MCP screen', link: `#/mcp/${encodeURIComponent(p.id)}` },
  ];
  const kept = rules.list(p.id);
  const ruleItems: LayerView['items'] = [
    { text: `Scripts an agent writes: ${p.trustedScripts ? 'trusted when their text reads clean' : 'ask first'}`, key: 'trustedScripts', link: here(p.id, 'rule'), loose: p.trustedScripts === true },
    ...(kept.length ? kept.map((r) => ({ text: `Allowed without asking: ${r.pattern}`, key: r.id, link: here(p.id, 'rule') })) : [{ text: 'No command is allowed by a rule yet' }]),
  ];
  const limited = PERSONA_DENIABLE.map((tier) => ({ tier, names: personas.list().filter((x) => x.denies.includes(tier)).map((x) => x.name) })).filter((x) => x.names.length);
  const view = (layer: LayerView['layer'], order: number, editable: boolean, summary: string, items: LayerView['items']): LayerView => {
    const loose = items.some((i) => i.loose);
    return { layer, order, editable, summary, items, ...(loose ? { risk: 'loosens' as const } : {}) };
  };
  return {
    projectId: p.id,
    layers: [
      view('floor', 1, false, 'ERZA never allows these. They cannot be changed. Other risky steps, such as writing to a protected place, always ask you.', FLOOR_RULES.map((text) => ({ text }))),
      view('dataGuard', 2, true, 'Stops a session that has seen a secret or a protected file from sending data off this computer.', [
        { text: config.dataGuard ? (config.dataGuardMode === 'block' ? 'On: it blocks the send' : 'On: it only warns') : 'Off', link: '#/settings', loose: guardLoose },
      ]),
      view('persona', 3, true, 'A persona can refuse a whole kind of step, whatever the project allows.', limited.length
        ? limited.map((x) => ({ text: `${PERSONA_MAY_NOT[x.tier]} is refused for ${x.names.join(', ')}`, key: x.tier, link: '#/personas' }))
        : [{ text: 'No persona limits a kind of step', link: '#/personas' }]),
      view('teamScope', 4, false, 'A workflow step that hands out work limits each helper to the files it may change.', [{ text: 'Set on the step, in Workflows', link: '#/workflows' }]),
      view('policy', 5, true, 'For each kind of step: ask you first, or allow it at once and log it.', policyItems),
      view('rule', 6, true, 'Commands and scripts this project allows without asking.', ruleItems),
    ],
    closing: {
      summary: 'When nobody is there, anything that would ask you is refused instead.',
      items: [
        { text: 'Scheduled runs and team members refuse whatever is set to ask', link: '#/schedules' },
        { text: 'Where approvals reach you when you are away', link: '#/settings' },
        { text: 'Workflows in this project are approved when published', link: `#/workflows/${encodeURIComponent(p.id)}` },
      ],
    },
  };
}
