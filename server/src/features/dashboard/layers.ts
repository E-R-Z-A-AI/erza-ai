import type { DashboardFix, DashboardLayer, DashboardLayerId } from '../../../../contracts/api.ts';
import { verificationStatus } from '../harness/index.ts';
import { plural } from '../../shared/text.ts';
import { DAY_MS } from '../../shared/time.ts';
import type { DashboardDeps } from './deps.ts';
import type { SessionDigest } from './digest.ts';

const fix = (label: string, view: string, projectId: string | null = null): DashboardFix => ({ label, view, projectId });
const names = (list: string[], shown = 3) => (list.length > shown ? `${list.slice(0, shown).join(', ')} and ${list.length - shown} more` : list.join(', '));

type Layer = Omit<DashboardLayer, 'id'>;

function identity({ config, memory }: DashboardDeps): Layer {
  const text = memory.identity().trim();
  const budget = config.memoryIdentityChars;
  const paused = memory.settings().paused;
  const facts = [{ label: 'Profile', value: `${text.length} of ${budget} characters` }, { label: 'Memory', value: paused ? 'paused' : 'active' }];
  if (!text) return { state: 'empty', summary: 'Profile is empty', facts, missing: 'Sessions start without knowing who you are or how you work.', fix: fix('Write your profile', 'memory') };
  if (paused) return { state: 'attention', summary: 'Profile filled, memory paused', facts, missing: 'Memory is paused, so sessions are not told your profile.', fix: fix('Resume memory', 'memory') };
  if (text.length > budget) return { state: 'attention', summary: 'Profile is over its budget', facts, missing: `Only the first ${budget} characters reach a session.`, fix: fix('Shorten your profile', 'memory') };
  const changed = memory.identityChangedAt();
  const age = changed === null ? 0 : Math.floor((Date.now() - changed) / DAY_MS);
  if (age >= config.dashboardProfileStaleDays) return { state: 'attention', summary: `Profile unchanged for ${plural(age, 'day')}`, facts, missing: 'Your priorities and work may have moved on since; sessions still read the old version.', fix: fix('Review your profile', 'memory') };
  return { state: 'ready', summary: 'Profile filled', facts, missing: null, fix: null };
}

function context({ projects }: DashboardDeps): Layer {
  const all = projects();
  const lacking = all.filter((p) => !p.description.trim() && !p.goals.trim());
  const facts = [{ label: 'Described', value: `${all.length - lacking.length} of ${all.length}` }];
  if (!all.length) return { state: 'empty', summary: 'No projects yet', facts, missing: 'Agents need a project folder to work in.', fix: fix('Add a project', 'projects') };
  if (lacking.length) return { state: 'attention', summary: `${all.length - lacking.length} of ${plural(all.length, 'project')} described`, facts, missing: `No description or goals: ${names(lacking.map((p) => p.name))}.`, fix: fix('Describe it', 'overview', lacking[0].id) };
  return { state: 'ready', summary: `${plural(all.length, 'project')} described`, facts, missing: null, fix: null };
}

function skills({ skills: read, projects }: DashboardDeps): Layer {
  const h = read();
  const facts = [{ label: 'Enabled', value: String(h.enabled) }, { label: 'Changed since enabled', value: String(h.changed.length) }, { label: 'Spec warnings', value: String(h.specWarnings.length) }];
  const issues = [
    h.changed.length && `changed since enabled: ${names(h.changed.map((c) => c.skill))}`,
    h.missing.length && `${plural(h.missing.length, 'enabled skill')} no longer found`,
    h.specWarnings.length && `departs from the skill spec: ${names(h.specWarnings.map((w) => w.skill))}`,
  ].filter(Boolean);
  const project = h.changed[0]?.projectId ?? h.missing[0]?.projectId ?? projects()[0]?.id ?? null;
  if (issues.length) return { state: 'attention', summary: `${plural(h.enabled, 'skill')} enabled, ${plural(issues.length, 'warning')}`, facts, missing: `${issues.join('; ')}.`, fix: fix('Review skills', 'skills', project) };
  if (!h.enabled) return { state: 'empty', summary: 'No skill enabled', facts, missing: 'No project has a skill turned on, so agents work from the prompt alone.', fix: fix('Enable a skill', 'skills', project) };
  return { state: 'ready', summary: `${plural(h.enabled, 'skill')} enabled`, facts, missing: null, fix: null };
}

function memory({ memory: m, projects }: DashboardDeps): Layer {
  const known = new Set(projects().map((p) => p.id));
  const entries = m.list();
  const orphans = entries.filter((e) => e.projectId && !known.has(e.projectId)).length;
  const facts = [{ label: 'Remembered', value: String(entries.length) }, { label: 'From removed projects', value: String(orphans) }];
  if (!entries.length) return { state: 'empty', summary: 'Nothing remembered yet', facts, missing: 'Save facts, decisions and preferences you want every session to keep.', fix: fix('Add a memory', 'memory') };
  if (orphans) return { state: 'attention', summary: `${plural(entries.length, 'entry')} remembered`, facts, missing: `Kept from a removed project and never used: ${plural(orphans, 'entry')}.`, fix: fix('Clean up memory', 'memory') };
  return { state: 'ready', summary: `${plural(entries.length, 'entry')} remembered`, facts, missing: null, fix: null };
}

async function connections({ connections: c, models, projects }: DashboardDeps): Promise<Layer> {
  const mine = (await c.list()).connections.filter((x) => !x.builtin);
  const count = (...states: string[]) => mine.filter((x) => states.includes(x.health.state)).length;
  const failing = mine.filter((x) => x.health.state === 'failed' || x.health.state === 'needs-auth');
  const changed = projects().flatMap((p) => p.enabledMcp.filter((id) => c.tools(p.id, id).pin.state === 'changed').map((id) => ({ project: p, name: mine.find((x) => x.id === id)?.name ?? id })));
  const services = models();
  const notReady = services.filter((s) => s.problem !== null);
  const modelFailed = services.filter((s) => s.problem === null && s.health.state === 'failed');
  const facts = [
    { label: 'Connections', value: `${count('connected')} healthy, ${failing.length} failing, ${count('untested')} not tested` },
    { label: 'Changed since approved', value: String(changed.length) },
    { label: 'Model services', value: `${services.length - notReady.length} of ${services.length} ready` },
  ];
  const issues = [
    failing.length && `failing: ${names(failing.map((x) => x.name))}`,
    changed.length && `tools changed since you approved them: ${names(changed.map((x) => x.name))}`,
    modelFailed.length && `last test failed: ${names(modelFailed.map((s) => s.category))}`,
  ].filter(Boolean);
  if (issues.length) {
    const onlyModels = !failing.length && !changed.length;
    return { state: 'attention', summary: `${plural(mine.length, 'connection')}, ${plural(issues.length, 'problem')}`, facts, missing: `${issues.join('; ')}.`, fix: onlyModels ? fix('Test model services', 'models') : fix('Open connections', 'mcp', changed[0]?.project.id ?? null) };
  }
  if (!mine.length && notReady.length === services.length) return { state: 'empty', summary: 'No connections or model services', facts, missing: 'Nothing outside this machine is connected, and no model service is set up.', fix: fix('Set up a connection', 'mcp') };
  const optional = notReady.length ? `Model services not ready: ${names(notReady.map((s) => s.category))}.` : null;
  return { state: 'ready', summary: `${plural(mine.length, 'connection')}, none failing`, facts, missing: optional, fix: optional ? fix('Set up model services', 'models') : null };
}

function verification({ config, reports, harness, projects }: DashboardDeps, digests: SessionDigest[]): Layer {
  const since = Date.now() - config.dashboardEvidenceDays * DAY_MS;
  const finished = digests.filter((d) => d.endedAt !== null && d.endedAt >= since).sort((a, z) => z.endedAt! - a.endedAt!);
  const blocked = finished.filter((d) => d.commands === 'block').map((s) => ({ s }));
  const warned = finished.filter((d) => d.commands === 'warn');
  const harnessed = projects().filter((p) => harness(p.path).layout !== 'none').map((p) => ({ p, status: verificationStatus(reports.report(p.id).report?.verification ?? null) }));
  const unverified = harnessed.filter((h) => h.status !== 'verified');
  const facts = [
    { label: `Sessions, last ${plural(config.dashboardEvidenceDays, 'day')}`, value: `${finished.length} finished, ${blocked.length} blocked, ${warned.length} with warnings` },
    { label: 'Harness projects', value: harnessed.length ? `${harnessed.length - unverified.length} of ${harnessed.length} verified` : 'none' },
  ];
  const issues = [
    blocked.length && `${plural(blocked.length, 'session')} ended with a failing command: ${names(blocked.map((v) => v.s.title))}`,
    unverified.length && `verification not current: ${names(unverified.map((h) => `${h.p.name} (${h.status})`))}`,
  ].filter(Boolean);
  if (issues.length) return { state: 'attention', summary: blocked.length ? `${plural(blocked.length, 'session')} blocked` : `${plural(unverified.length, 'project')} not verified`, facts, missing: `${issues.join('; ')}.`, fix: blocked.length ? fix('Open the session', 'sessions', blocked[0].s.projectId) : fix('Run verification', 'overview', unverified[0].p.id) };
  if (!finished.length && !harnessed.length) return { state: 'empty', summary: 'Nothing to verify yet', facts, missing: 'No finished session in the window and no project with the harness kit.', fix: fix('Open projects', 'projects') };
  return { state: 'ready', summary: warned.length ? `${plural(warned.length, 'session')} with warnings` : 'No blocking evidence', facts, missing: null, fix: null };
}

function automations({ schedules }: DashboardDeps): Layer {
  const all = schedules();
  const on = all.filter((s) => s.enabled);
  const disabled = all.filter((s) => s.disabledReason);
  const needsRun = all.filter((s) => !s.enabled && !s.trust && !s.disabledReason);
  const next = on.map((s) => s.nextDue).filter((d): d is string => !!d).sort()[0] ?? null;
  const facts = [{ label: 'On', value: `${on.length} of ${all.length}` }, { label: 'Need a manual run', value: String(needsRun.length) }, { label: 'Turned off after failures', value: String(disabled.length) }, { label: 'Next run', value: next ?? 'none' }];
  if (!all.length) return { state: 'empty', summary: 'No schedules', facts, missing: 'Nothing runs on its own, such as a morning brief.', fix: fix('Create a schedule', 'schedules') };
  const issues = [
    disabled.length && `turned off after failures: ${names(disabled.map((s) => s.title))}`,
    needsRun.length && `needs a manual run before it can be turned on: ${names(needsRun.map((s) => s.title))}`,
    !on.length && 'none is switched on',
  ].filter(Boolean);
  const summary = `${on.length} of ${plural(all.length, 'schedule')} on`;
  if (issues.length) return { state: 'attention', summary, facts, missing: `${issues.join('; ')}.`, fix: fix('Open schedules', 'schedules') };
  return { state: 'ready', summary, facts, missing: null, fix: null };
}

export async function buildLayers(deps: DashboardDeps, digests: SessionDigest[]): Promise<DashboardLayer[]> {
  const built: Record<DashboardLayerId, Layer> = {
    identity: identity(deps), context: context(deps), skills: skills(deps), memory: memory(deps),
    connections: await connections(deps), verification: verification(deps, digests), automations: automations(deps),
  };
  return (Object.keys(built) as DashboardLayerId[]).map((id) => ({ id, ...built[id] }));
}
