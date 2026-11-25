import type { WorkflowDefinition, WorkflowNode } from '../../../../../contracts/workflows.ts';

export interface ServiceAccount { connectionId: string; name: string; service: string; actions: { id: string; title: string; risky: boolean; unavailable: boolean }[] }
export interface Match { account: ServiceAccount; action: ServiceAccount['actions'][number] }

const STOP = new Set(['the', 'an', 'to', 'of', 'and', 'step', 'node']);
const words = (s: string) => new Set(s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)));

export const connectionsIn = (d: WorkflowDefinition): Set<string> =>
  new Set(d.nodes.filter((n) => n.type === 'service.action').map((n) => String((n.config as { connection?: unknown }).connection ?? '')));

// An imported step's name against the actions of the accounts the workflow already uses. The service must be named,
// and every other word of the name must name the action; a tie is no match. Risky or unusable actions are never offered.
export function matchPlaceholder(nodeId: string, accounts: readonly ServiceAccount[], used: ReadonlySet<string>): Match | null {
  const want = words(nodeId);
  const scored: (Match & { score: number })[] = [];
  for (const account of accounts.filter((a) => used.has(a.connectionId))) {
    const service = words(`${account.service} ${account.name}`);
    if (![...service].some((w) => want.has(w))) continue;
    const rest = [...want].filter((w) => !service.has(w));
    for (const action of account.actions.filter((a) => !a.risky && !a.unavailable)) {
      const named = words(`${action.id} ${action.title}`);
      if (rest.length && rest.every((w) => named.has(w))) scored.push({ account, action, score: rest.length - named.size });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  if (!scored[0] || scored[1]?.score === scored[0].score) return null;
  return { account: scored[0].account, action: scored[0].action };
}

export const mappedNode = (node: WorkflowNode, key: string, m: Match): WorkflowNode =>
  ({ ...node, type: 'service.action', config: { connection: m.account.connectionId, service: m.account.service, action: m.action.id, output: key } });
