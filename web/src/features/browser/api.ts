import type { BrowserActionsResponse, BrowserControlRequest, BrowserInputEvent, BrowserSessionView, BrowserTabRequest } from '../../../../contracts/browser.ts';
import { api, ApiError, UNREACHABLE } from '../../shared/api.ts';

const base = (id: string) => `/api/browser/sessions/${encodeURIComponent(id)}`;

export const listPath = (projectId: string) => `/api/browser/sessions?projectId=${encodeURIComponent(projectId)}`;

// Routes that answer 204 have no JSON body for the shared helper to read.
async function empty(path: string, method: string, body?: unknown): Promise<void> {
  const r = await fetch(path, { method, credentials: 'same-origin', ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }).catch(() => {
    throw new ApiError(UNREACHABLE, 0);
  });
  if (!r.ok) throw new ApiError(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed with ${r.status}`, r.status);
}

export const browserApi = {
  start: (projectId: string, profileId?: string) => api<BrowserSessionView>('/api/browser/sessions', { method: 'POST', body: { projectId, ...(profileId ? { profileId } : {}) } }),
  get: (id: string) => api<BrowserSessionView>(base(id)),
  close: (id: string) => empty(base(id), 'DELETE'),
  control: (id: string, body: BrowserControlRequest) => api<BrowserSessionView>(`${base(id)}/control`, { method: 'POST', body }),
  tabs: (id: string, body: BrowserTabRequest) => api<BrowserSessionView>(`${base(id)}/tabs`, { method: 'POST', body }),
  input: (id: string, epoch: number, tabId: string, events: BrowserInputEvent[]) => empty(`${base(id)}/input`, 'POST', { epoch, tabId, events }),
  actions: (id: string, after: number) => api<BrowserActionsResponse>(`${base(id)}/actions?after=${after}`),
  streamPath: (id: string) => `${base(id)}/stream`,
};
