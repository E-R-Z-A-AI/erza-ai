import type { EstimateInput, EstimateResponse, ProposeResponse, Velocity } from '../../../../contracts/estimate.ts';
import { api } from '../../shared/api.ts';

const work = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/work`;
export const estimatePath = (projectId: string, cardId: string) => `${work(projectId)}/cards/${encodeURIComponent(cardId)}/estimate`;
export const velocityPath = (projectId: string) => `${work(projectId)}/velocity`;

export const estimateApi = {
  set: (projectId: string, cardId: string, body: EstimateInput) => api<{ estimate: EstimateResponse['estimate'] }>(estimatePath(projectId, cardId), { method: 'PUT', body }),
  propose: (projectId: string, cardId: string) => api<ProposeResponse>(`${estimatePath(projectId, cardId)}/propose`, { method: 'POST', body: {} }),
};
export type { EstimateResponse, ProposeResponse, Velocity };
export const estimatesPath = (projectId: string) => `${work(projectId)}/estimates`;
