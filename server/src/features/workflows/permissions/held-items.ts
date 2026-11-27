import type { InboxItem } from '../../../../../contracts/inbox.ts';
import type { HeldVersion } from '../../../../../contracts/permissions.ts';

export const HELD_VERSION_ID = 'workflow-version:';

const word = (x: unknown): string => {
  if (typeof x === 'string') return x;
  const o = x as { connectionId?: string; scopes?: string[]; nodeId?: string; risk?: string; key?: string };
  return o.connectionId ? `${o.connectionId} (${(o.scopes ?? []).join(', ')})` : o.nodeId ? `step ${o.nodeId} can ${o.risk}` : o.key ?? String(x);
};

export const widenedWords = (diff: HeldVersion['diff']): string =>
  diff.widened.map((k) => { const v = diff.added[k]; return Array.isArray(v) ? `${k}: ${v.map(word).join(', ')}` : `${k}${typeof v === 'number' ? ` up to $${v}` : ''}`; }).join('; ');

// Approving goes through the builder's own route, so its rules apply; a request to turn off the three-way check is never sent from here.
export function heldVersionItems(held: HeldVersion[]): InboxItem[] {
  return held.map((h): InboxItem => ({
    id: `${HELD_VERSION_ID}${h.versionId}:${h.hash}`, kind: 'approval', projectId: null, projectName: null,
    title: `${h.workflowName}: version ${h.number} waits for your approval`,
    detail: `It is saved but not live; the last approved version keeps running. It now reaches more than that one: ${widenedWords(h.diff)}.`,
    since: h.since, tone: 'warn',
    open: { label: 'Review in the builder', view: 'workflows', projectId: null, workflowId: h.workflowId },
    action: { label: 'Approve and make live', done: 'Approved', method: 'POST', path: `/api/workflows/${encodeURIComponent(h.workflowId)}/versions/${encodeURIComponent(h.versionId)}/approve`, body: { manifestHash: h.hash }, confirm: true },
    dismiss: null,
  }));
}
