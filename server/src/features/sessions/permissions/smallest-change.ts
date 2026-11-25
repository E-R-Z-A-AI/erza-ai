import { DATA_GUARD_WARN_WARNING, TIER_WARNING, type DecisionRef, type PersonaDeniable, type SmallestChange } from '../../../../../contracts/api.ts';

export interface ChangeContext { projectId: string; command?: string; higherRefusal?: DecisionRef['layer'] }

const RISKY_PERSONA_TIERS: readonly string[] = ['shell', 'external'];
const screen = (projectId: string, layer: string) => `#/permissions/${encodeURIComponent(projectId)}/layer/${layer}`;

// The one setting that would turn a refusal into an ask or an allow, from data alone; null when nothing may be offered.
export function smallestChange(ref: DecisionRef, ctx: ChangeContext): SmallestChange | null {
  if (ctx.higherRefusal) return null;
  switch (ref.layer) {
    case 'dataGuard': return { layer: 'dataGuard', action: 'Switch the data guard to warn only, in Settings', link: '#/settings', risk: 'loosensRisky', warning: DATA_GUARD_WARN_WARNING };
    case 'persona': {
      const tier = ref.tier as PersonaDeniable | undefined;
      const risky = tier !== undefined && RISKY_PERSONA_TIERS.includes(tier);
      return { layer: 'persona', action: tier ? `Let this persona use ${tier} tools, or use another persona` : 'Use another persona', link: '#/personas', risk: risky ? 'loosensRisky' : 'loosens', ...(risky ? { warning: TIER_WARNING[tier] ?? undefined } : {}) };
    }
    case 'teamScope': return { layer: 'teamScope', action: "Add the path to the step's files", link: '#/workflows', risk: 'loosens' };
    case 'mcp': return { layer: 'mcp', action: 'Set this tool to ask instead of deny', link: `#/mcp/${encodeURIComponent(ctx.projectId)}`, risk: 'loosens' };
    case 'unattended': return { layer: 'unattended', action: 'Run it attended, or add a rule: unattended runs still refuse it', link: '#/schedules', risk: 'none' };
    case 'rule': case 'policy': case 'floor': case 'timeout': case 'error': return null;
  }
}

export const askChange = (ctx: ChangeContext): SmallestChange | null => (ctx.command?.trim() && !ctx.higherRefusal
  ? { layer: 'rule', action: `Allow this exact command always: ${ctx.command.trim()}`, link: screen(ctx.projectId, 'rule'), risk: 'loosens' } : null);

export const FLOOR_CHANGE_TEXT = 'ERZA never runs this. Run it yourself in a terminal.';
