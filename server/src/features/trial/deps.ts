import type { AuditRow, ScheduleView, SessionRecord } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { Store } from '../../shared/store.ts';

export interface TrialProject { id: string; name: string; kind: string }
export interface KeptPoint { id: string; projectId: string; at: string; kind: string }

// Read-only views of what other features keep; the composition root supplies each one.
export interface TrialDeps {
  config: Config;
  store: Store;
  projects: () => TrialProject[];
  sessions: () => SessionRecord[];
  audit: () => AuditRow[];
  restorePoints: () => KeptPoint[];
  schedules: () => ScheduleView[];
}
