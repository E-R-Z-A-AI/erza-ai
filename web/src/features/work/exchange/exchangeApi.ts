import type { ExchangeFormat, ImportConfirm, ImportPreview, Mapping, MappingsResponse } from '../../../../../contracts/exchange.ts';
import { api } from '../../../shared/api.ts';

const base = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/work`;

export const formatOfFile = (name: string): ExchangeFormat => (name.toLowerCase().endsWith('.json') ? 'json' : 'csv');
export const exportPath = (projectId: string, format: ExchangeFormat) => `${base(projectId)}/export?format=${format}`;
export const mappingsPath = (projectId: string) => `${base(projectId)}/mappings`;

export const exchangeApi = {
  preview: (projectId: string, body: { format: ExchangeFormat; text: string; mapping?: Mapping; mappingName?: string }) => api<ImportPreview>(`${base(projectId)}/import/preview`, { method: 'POST', body }),
  confirm: (projectId: string, previewId: string, update: string[]) => api<ImportConfirm>(`${base(projectId)}/import/confirm`, { method: 'POST', body: { previewId, update } }),
  saveMapping: (projectId: string, mapping: Mapping) => api<{ mapping: Mapping }>(mappingsPath(projectId), { method: 'PUT', body: { mapping } }),
};
export type { ImportConfirm, ImportPreview, Mapping, MappingsResponse };
