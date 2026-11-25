import type { Config } from '../../../shared/config.ts';
import type { Audit } from '../../../shared/audit.ts';
import type { Scope } from '../../access/index.ts';
import { manifestOf, workflowCel, type WorkflowStore } from '../../workflows/index.ts';
import type { DataImprovement, ImprovementService } from '../service.ts';
import { DataSignals, type SignalDeps } from './signals.ts';
import { DataTargets } from './targets.ts';

export interface ImprovementDataDeps extends Pick<SignalDeps, 'background' | 'runs' | 'sessions' | 'accounts' | 'on' | 'warn'> {
  config: Config;
  workflows: WorkflowStore;
  audit: Audit;
  // Whose workflows and proposals these are.
  scope: Scope;
  // Read when a signal fires, after the service exists.
  improvement: () => ImprovementService;
}

export type ImprovementData = DataImprovement & { signals: DataSignals };

export function improvementDataOf(d: ImprovementDataDeps): ImprovementData {
  const { config, scope } = d;
  const targets = new DataTargets({
    workflows: d.workflows, scope, nameChars: config.workflowNameChars,
    checks: { lang: workflowCel(config), check: (def) => d.workflows.validate(def), manifest: (def) => manifestOf(def, {}, { maxEntries: config.workflowManifestMaxEntries, depth: config.workflowManifestDepth }) },
    audit: (action, outcome, detail) => d.audit({ actor: 'person', area: 'workflows', action, outcome, detail }),
  });
  const signals = new DataSignals({
    ...d, scope,
    offer: (o) => d.improvement().offer(o),
    declined: (t, before) => d.improvement().declined(t, before),
  });
  return { targets, start: () => signals.start(), stop: () => signals.stop(), idle: () => signals.idle(), signals };
}
