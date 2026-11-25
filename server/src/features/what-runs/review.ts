import type { RunsResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { ProjectRecord, ProjectRegistry } from '../projects/index.ts';
import { countPerf } from '../../shared/perf-counters.ts';
import { scanProject, scanSignature, type RunScan } from './scan.ts';

// Whether a folder's own startup code has been looked at by the person, and the study mode that avoids the question.
export class LaunchReview {
  private readonly config: Config;
  private readonly registry: ProjectRegistry;
  private readonly audit: Audit;
  private readonly scans = new Map<string, { at: number; signature: string; scan: RunScan }>();

  constructor(config: Config, registry: ProjectRegistry, audit: Audit = () => {}) {
    this.config = config;
    this.registry = registry;
    this.audit = audit;
    // A project registered before this existed already ran here: it is taken as accepted as it stands, once, so reading never writes.
    for (const p of registry.list()) if (p.runsAccepted === undefined) registry.setRunsAccepted(p.id, scanProject(config, p.path).fingerprint);
  }

  // reuse: the Inbox polls, so the last scan is read instead of the folder until a file it reads moves or inboxRunsCacheMs passes; a gate never reuses.
  state(project: ProjectRecord, reuse = false): RunsResponse {
    const kept = reuse ? this.scans.get(project.path) : undefined;
    const signature = reuse ? scanSignature(project.path) : '';
    const fresh = kept && kept.signature === signature && Date.now() - kept.at < this.config.inboxRunsCacheMs;
    const scan = fresh && kept ? kept.scan : this.scanned(project.path);
    if (reuse && !fresh) this.scans.set(project.path, { at: Date.now(), signature, scan });
    const reviewed = project.runsAccepted === scan.fingerprint || scan.pending.length === 0;
    const study = project.study === true;
    return { state: study ? 'study' : reviewed ? 'reviewed' : 'not-reviewed', study, entries: scan.entries, pending: reviewed ? [] : scan.pending, fingerprint: scan.fingerprint, truncated: scan.truncated };
  }

  private scanned(root: string): RunScan {
    countPerf('runs-scan');
    return scanProject(this.config, root);
  }

  accept(projectId: string): RunsResponse {
    const project = this.registry.known(projectId);
    const { fingerprint } = scanProject(this.config, project.path);
    const next = this.registry.setRunsAccepted(projectId, fingerprint);
    this.audit({ actor: 'person', area: 'projects', action: 'startup code accepted', projectId, detail: `fingerprint ${fingerprint}`, outcome: 'accepted' });
    return this.state(next);
  }

  setStudy(projectId: string, on: boolean): RunsResponse {
    const next = this.registry.setStudy(projectId, on);
    this.audit({ actor: 'person', area: 'projects', action: on ? 'study mode on' : 'study mode off', projectId, outcome: on ? 'study' : 'normal' });
    return this.state(next);
  }

  // Whether a session may start in the folder, and whether it starts in study mode.
  gate(projectId: string, asked: boolean): { study: boolean } {
    const project = this.registry.get(projectId);
    if (!project) return { study: asked };
    if (asked || project.study) return { study: true };
    const { pending } = this.state(project);
    if (pending.length) {
      const names = pending.map((e) => `${e.where}${e.detail ? ` (${e.detail})` : ''}`).join('; ');
      const shown = names.length > this.config.projectRunsTextChars ? `${names.slice(0, this.config.projectRunsTextChars)}…` : names;
      throw new HttpError(`This project runs tools of its own: ${shown}. Choose first: trust this folder on its Overview, or start the session in study mode, where agents only read.`, 409);
    }
    return { study: false };
  }
}
