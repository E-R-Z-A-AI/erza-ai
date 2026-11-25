import type { CarryOver, CarryProposal, Iteration, IterationPatch, IterationPlan, IterationsResponse, AgileSettings } from '../../../../contracts/iterations.ts';
import { api } from '../../shared/api.ts';

const project = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`;
const base = (projectId: string) => `${project(projectId)}/work/iterations`;
const one = (projectId: string, id: string) => `${base(projectId)}/${encodeURIComponent(id)}`;

export const settingsPath = (projectId: string) => `${project(projectId)}/work/settings`;
export const iterationsPath = base;
export const planPath = (projectId: string, id: string) => `${one(projectId, id)}/plan`;
export const progressPath = (projectId: string, id: string) => `${one(projectId, id)}/progress`;
export const carryPath = (projectId: string, id: string) => `${one(projectId, id)}/carry-over`;

export const iterationsApi = {
  turn: (projectId: string, iterations: boolean) => api<unknown>(project(projectId), { method: 'PATCH', body: { agile: { iterations } } }),
  create: (projectId: string, body: { name: string; goal: string }) => api<{ iteration: Iteration }>(base(projectId), { method: 'POST', body }),
  patch: (projectId: string, id: string, body: IterationPatch) => api<{ iteration: Iteration }>(one(projectId, id), { method: 'PATCH', body }),
  commit: (projectId: string, id: string, confirmOver: boolean) => api<{ iteration: Iteration }>(`${one(projectId, id)}/commit`, { method: 'POST', body: confirmOver ? { confirmOver: true } : {} }),
  close: (projectId: string, id: string, carryOver: CarryOver) => api<{ iteration: Iteration }>(`${one(projectId, id)}/close`, { method: 'POST', body: { carryOver } }),
};
export type { AgileSettings, CarryOver, CarryProposal, Iteration, IterationPlan, IterationsResponse };
