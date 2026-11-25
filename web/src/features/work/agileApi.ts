import type { EpicProposal, EpicResponse, EpicsResponse } from '../../../../contracts/agile.ts';
import { api } from '../../shared/api.ts';

const work = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/work`;
export const queuePath = (projectId: string) => `${work(projectId)}/review-queue`;
export const epicsPath = (projectId: string) => `${work(projectId)}/epics`;
export const epicPath = (projectId: string, id: string) => `${epicsPath(projectId)}/${encodeURIComponent(id)}`;

export const agileApi = {
  proposal: (projectId: string, path: string) => api<EpicProposal>(`${epicsPath(projectId)}/from-spec`, { method: 'POST', body: { path } }),
};
export type { EpicProposal, EpicResponse, EpicsResponse };
