import type { GateResponse } from '../../../../contracts/agile.ts';
import type { BoardActivity, BoardCard, BoardCardDetail, BoardCardPatch, BoardListResponse, BoardQuery, CardStatus, KitCardResponse, KitScopeResponse, NeedsFirstResponse, NewCard } from '../../../../contracts/board.ts';
import type { BoardProposal, ProposalResponse } from '../../../../contracts/board-proposals.ts';
import { api } from '../../shared/api.ts';

const base = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/board`;
export const kitSuggestionsPath = (projectId: string) => `${base(projectId)}/kit/suggestions`;
export const proposalsPath = (projectId: string) => `${base(projectId)}/proposals?state=open`;
const proposalPath = (projectId: string, id: string) => `${base(projectId)}/proposals/${encodeURIComponent(id)}`;
export const cardPath = (projectId: string, id: string) => `${base(projectId)}/cards/${encodeURIComponent(id)}`;

export function queryString(q: BoardQuery): string {
  const p = new URLSearchParams();
  if (q.status?.length) p.set('status', q.status.join(','));
  if (q.priority?.length) p.set('priority', q.priority.join(','));
  for (const key of ['assignee', 'label', 'parent', 'q', 'sort', 'after'] as const) if (q[key]) p.set(key, q[key]!);
  if (q.blocked !== undefined) p.set('blocked', String(q.blocked));
  if (q.limit) p.set('limit', String(q.limit));
  return p.toString();
}

export const boardApi = {
  list: (projectId: string, q: BoardQuery, signal?: AbortSignal) => api<BoardListResponse>(`${base(projectId)}/cards?${queryString(q)}`, { signal }),
  detail: (projectId: string, id: string) => api<BoardCardDetail>(cardPath(projectId, id)),
  create: (projectId: string, card: NewCard) => api<{ card: BoardCard }>(`${base(projectId)}/cards`, { method: 'POST', body: card }),
  patch: (projectId: string, id: string, patch: BoardCardPatch) => api<{ card: BoardCard }>(cardPath(projectId, id), { method: 'PATCH', body: patch }),
  remove: (projectId: string, id: string, confirmDependents = false) => api<{ removed: true }>(`${cardPath(projectId, id)}${confirmDependents ? '?confirmDependents=1' : ''}`, { method: 'DELETE' }),
  move: (projectId: string, id: string, status: CardStatus, beforeId?: string) => api<{ card: BoardCard }>(`${cardPath(projectId, id)}/move`, { method: 'POST', body: { status, ...(beforeId ? { beforeId } : {}) } }),
  comment: (projectId: string, id: string, text: string) => api<{ activity: BoardActivity }>(`${cardPath(projectId, id)}/comments`, { method: 'POST', body: { text } }),
  fromKit: (projectId: string, ref: string) => api<KitCardResponse>(`${base(projectId)}/kit/cards`, { method: 'POST', body: { ref } }),
  fromKitScope: (projectId: string, scope: string) => api<KitScopeResponse>(`${base(projectId)}/kit/scopes`, { method: 'POST', body: { scope } }),
  needsFirst: (projectId: string, id: string, body: { cardId: string } | { title: string }) => api<NeedsFirstResponse>(`${cardPath(projectId, id)}/needs-first`, { method: 'POST', body }),
  done: (projectId: string, id: string, confirmOpen = false) => api<{ card: BoardCard }>(`${cardPath(projectId, id)}/done`, { method: 'POST', body: confirmOpen ? { confirmOpen: true } : {} }),
  gate: (projectId: string, id: string) => api<GateResponse>(`${cardPath(projectId, id)}/gate`),
  check: (projectId: string, id: string) => api<GateResponse>(`${cardPath(projectId, id)}/check`, { method: 'POST', body: {} }),
  approve: (projectId: string, id: string, anyway?: string) => api<{ card: BoardCard }>(`${cardPath(projectId, id)}/review/approve`, { method: 'POST', body: anyway ? { anyway: { reason: anyway } } : {} }),
  waive: (projectId: string, id: string, criterionId: string, reason: string) => api<{ card: BoardCard }>(`${cardPath(projectId, id)}/criteria/${encodeURIComponent(criterionId)}/waive`, { method: 'PUT', body: { reason } }),
  writeUp: (projectId: string, id: string) => api<ProposalResponse>(`${cardPath(projectId, id)}/write`, { method: 'POST', body: {} }),
  breakdown: (projectId: string, goal: string, cardId?: string) => api<ProposalResponse>(`${base(projectId)}/breakdown`, { method: 'POST', body: { goal, ...(cardId ? { cardId } : {}) } }),
  answer: (projectId: string, id: string, answers: string[]) => api<ProposalResponse>(`${proposalPath(projectId, id)}/answer`, { method: 'POST', body: { answers } }),
  apply: (projectId: string, id: string, payload?: BoardProposal['payload']) => api<{ proposal: BoardProposal; cards: BoardCard[] }>(`${proposalPath(projectId, id)}/apply`, { method: 'POST', body: payload ? { payload } : {} }),
  dismiss: (projectId: string, id: string) => api<ProposalResponse>(`${proposalPath(projectId, id)}/dismiss`, { method: 'POST', body: {} }),
  // A line of text may be longer than a title; the saved-items route keeps the rest as the description.
  addText: (projectId: string, text: string) => api(`/api/projects/${encodeURIComponent(projectId)}/items`, { method: 'POST', body: { text } }),
  attach: (projectId: string, id: string, sessionId: string) => api(`/api/projects/${encodeURIComponent(projectId)}/items/${encodeURIComponent(id)}`, { method: 'PATCH', body: { session: sessionId } }),
};
