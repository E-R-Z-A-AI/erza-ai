import type { BrowserProfileCreateRequest, BrowserProfileView, BrowserSignInCreateRequest, BrowserSignInView, BrowserSiteDecision, BrowserSiteRule } from '../../../../contracts/browser.ts';
import { api, ApiError, UNREACHABLE } from '../../shared/api.ts';

const root = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/browser`;

export const profilesPath = (projectId: string) => `${root(projectId)}/profiles`;
export const signInsPath = (projectId: string) => `${root(projectId)}/sign-ins`;
export const sitesPath = (projectId: string) => `${root(projectId)}/sites`;

async function remove(path: string): Promise<void> {
  const r = await fetch(path, { method: 'DELETE', credentials: 'same-origin' }).catch(() => { throw new ApiError(UNREACHABLE, 0); });
  if (!r.ok) throw new ApiError(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed with ${r.status}`, r.status);
}

export const savedApi = {
  createProfile: (projectId: string, body: BrowserProfileCreateRequest) => api<BrowserProfileView>(profilesPath(projectId), { method: 'POST', body }),
  removeProfile: (projectId: string, id: string) => remove(`${profilesPath(projectId)}/${encodeURIComponent(id)}`),
  createSignIn: (projectId: string, body: BrowserSignInCreateRequest) => api<BrowserSignInView>(signInsPath(projectId), { method: 'POST', body }),
  removeSignIn: (projectId: string, id: string) => remove(`${signInsPath(projectId)}/${encodeURIComponent(id)}`),
  setSite: (projectId: string, domain: string, decision: BrowserSiteDecision) => api<BrowserSiteRule>(`${sitesPath(projectId)}/${encodeURIComponent(domain)}`, { method: 'PUT', body: { decision } }),
  removeSite: (projectId: string, domain: string) => remove(`${sitesPath(projectId)}/${encodeURIComponent(domain)}`),
};
