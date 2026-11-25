import type { RitualSettings, RitualSettingsPatch } from '../../../../contracts/rituals.ts';
import { api } from '../../shared/api.ts';

const base = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/work`;
const one = (projectId: string, id: string) => `${base(projectId)}/iterations/${encodeURIComponent(id)}`;

export const digestPath = (projectId: string) => `${base(projectId)}/digest`;
export const ritualsPath = (projectId: string) => `${base(projectId)}/rituals`;
export const reviewPath = (projectId: string, id: string) => `${one(projectId, id)}/review`;
export const retroPath = (projectId: string, id: string) => `${one(projectId, id)}/retro`;

export const ritualsApi = {
  save: (projectId: string, patch: RitualSettingsPatch) => api<RitualSettings>(ritualsPath(projectId), { method: 'PUT', body: patch }),
  propose: (projectId: string, id: string, body: { line: string; target: { kind: 'persona-instructions'; personaId: string } }) => api<{ id: string }>(`${retroPath(projectId, id)}/proposals`, { method: 'POST', body }),
};
