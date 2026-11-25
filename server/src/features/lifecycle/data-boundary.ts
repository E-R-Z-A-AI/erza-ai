import type { DataBoundaryReport, DataBoundaryService } from '../../../../contracts/api.ts';
import { hostOf, isLocal } from '../../shared/place.ts';

export interface BoundaryConfig {
  dataGuard: boolean;
  dataGuardMode: 'block' | 'warn';
  modelRedactCloud: boolean;
  remoteHosts: string[];
  memoryProposalsCloud: boolean;
  skillDraftRefineCloud: boolean;
}
export interface BoundaryModel { category: string; url: string; enabled: boolean; viaProvider?: boolean }
export interface BoundaryProvider { id: string; label: string; baseUrl: string; keyPresent: boolean }

// Config and key presence only; no content is read and nothing is called.
export function dataBoundary(config: BoundaryConfig, models: BoundaryModel[], providers: BoundaryProvider[]): DataBoundaryReport {
  const services: DataBoundaryService[] = [];
  const host = (url: string) => hostOf(url) ?? url;
  for (const p of providers) if (p.keyPresent && !isLocal(p.baseUrl)) services.push({ id: `provider-${p.id}`, kind: 'provider', label: p.label, destination: host(p.baseUrl), detail: 'API key present; requests go to this provider' });
  for (const m of models) if (m.enabled && !m.viaProvider && m.url && !isLocal(m.url)) services.push({ id: `model-${m.category}`, kind: 'model', label: `Model service: ${m.category}`, destination: host(m.url), detail: config.modelRedactCloud ? 'keys and tokens are hidden before sending' : 'nothing is hidden before sending' });
  if (config.remoteHosts.length) services.push({ id: 'remote-access', kind: 'remote-access', label: 'Remote access', destination: config.remoteHosts.join(', '), detail: 'ERZA answers requests that arrive from outside this computer' });
  if (config.memoryProposalsCloud) services.push({ id: 'memory-proposals', kind: 'memory', label: 'Memory proposals', destination: 'the cloud chat model', detail: 'finished turns may be read by a cloud model' });
  if (config.skillDraftRefineCloud) services.push({ id: 'skill-drafts', kind: 'memory', label: 'Skill draft refinement', destination: 'the cloud chat model', detail: 'an unsent draft may be read by a cloud model' });
  return { guard: { on: config.dataGuard, mode: config.dataGuardMode }, services, checkedAt: new Date().toISOString() };
}

export function boundarySummary(report: DataBoundaryReport): string {
  if (!report.services.length) return 'nothing is set to leave this computer';
  return report.services.map((s) => `${s.label} to ${s.destination}`).join('; ');
}
