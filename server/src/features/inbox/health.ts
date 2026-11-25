import fs from 'node:fs';
import type { InboxItem, KitProject, Project } from '../../../../contracts/api.ts';
import { detectHarness, type ReportSource } from '../harness/index.ts';
import type { McpConnections } from '../mcp/index.ts';
import { wiringStatus } from '../overview/index.ts';
import { DISMISS } from './sources.ts';

const RUNTIMES = [['claude', 'Claude Code', 'claudeWiring'], ['codex', 'Codex', 'codexWiring']] as const;
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

// A guard that is off, a check that failed, a kit setup problem: read from the last report, never by running anything.
export function kitHealth(projects: Project[], reports: ReportSource): InboxItem[] {
  return projects.filter((p) => fs.existsSync(p.path)).flatMap((p): InboxItem[] => {
    const detection = detectHarness(p.path);
    if (detection.layout === 'none') return [];
    const { report, at } = reports.report(p.id);
    const base = { kind: 'health' as const, projectId: p.id, projectName: p.name, action: null };
    const kit = { label: 'Open Kit', view: 'kit' as const, projectId: p.id };
    const items: InboxItem[] = [];
    for (const [runtime, label, wired] of RUNTIMES) {
      if (wiringStatus(detection[wired], report, runtime, false) !== 'not-configured') continue;
      const id = `guard:${p.id}:${runtime}`;
      items.push({ ...base, id, title: `Safety checks are off for ${label}`, detail: `${label} can change files here outside the task it was given.`, since: at ?? p.addedAt, tone: 'warn', open: kit, dismiss: DISMISS(id) });
    }
    if (report?.verification && !report.verification.passed) {
      const id = `check:${p.id}:${report.verification.started}`;
      items.push({ ...base, id, title: 'The last build-and-test check failed', detail: "The project's own checks did not pass, so work marked finished here is not proven yet.", since: report.verification.started, tone: 'bad', open: kit, dismiss: DISMISS(id) });
    }
    const errors = report?.doctor.errors.length ?? 0;
    if (errors > 0) {
      const id = `doctor:${p.id}:${errors}`;
      items.push({ ...base, id, title: `The kit found ${many(errors, 'problem', 'problems')} with its setup`, detail: 'Each one is listed on the project page with what it means.', since: at ?? p.addedAt, tone: 'bad', open: { label: 'See them', view: 'overview', projectId: p.id }, dismiss: DISMISS(id) });
    }
    return items;
  });
}

// One item for every project the kit moved ahead of; its id changes when the set or a count does, so a dismissal ends with the next change.
export function kitUpdateItems(updates: KitProject[]): InboxItem[] {
  const behind = updates.filter((u) => u.behind);
  if (!behind.length) return [];
  const id = `update:${behind.map((u) => `${u.id}:${u.behind}`).sort().join(',')}`;
  const since = behind.map((u) => u.since[0]?.date ?? u.installedOn ?? '').sort().pop() || new Date().toISOString();
  const single = behind.length === 1 ? behind[0] : null;
  return [{
    id, kind: 'health', projectId: single?.id ?? null, projectName: single?.name ?? null, title: `The newer kit is ready for ${many(behind.length, 'project', 'projects')}`,
    detail: 'The kit has changed since it was put in each of them.', since, tone: 'neutral',
    open: single ? { label: 'Open Kit', view: 'kit', projectId: single.id } : { label: 'Open Projects', view: 'projects', projectId: null }, action: null, dismiss: DISMISS(id),
    members: behind.map((u) => ({ projectId: u.id, projectName: u.name, detail: `${many(u.behind!, 'change', 'changes')} behind` })),
  }];
}

// A connection whose tools differ from the ones approved is withheld from sessions until approved again.
export async function changedConnections(projects: Project[], connections: Pick<McpConnections, 'list' | 'tools'>): Promise<InboxItem[]> {
  const pending = projects.flatMap((p) => p.enabledMcp.map((id) => ({ p, id, pin: connections.tools(p.id, id).pin })).filter((x) => x.pin.state === 'changed'));
  if (!pending.length) return [];
  const names = new Map((await connections.list()).connections.map((c) => [c.id, c.name]));
  return pending.map(({ p, id, pin }) => {
    const itemId = `mcp:${p.id}:${id}:${pin.changes.map((c) => `${c.tool}/${c.change}`).join(',')}`;
    return {
      id: itemId, kind: 'health', projectId: p.id, projectName: p.name, title: `${names.get(id) ?? id} changed what it can do`,
      detail: 'Since you approved this connection, the actions it offers changed. Sessions here go without it until you look and approve again.',
      since: pin.approvedAt ?? p.addedAt, tone: 'warn', open: { label: 'Review', view: 'mcp', projectId: p.id }, action: null, dismiss: DISMISS(itemId),
    };
  });
}
