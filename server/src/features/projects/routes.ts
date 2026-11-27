import fs from 'node:fs';
import { PROJECT_AUTONOMY } from '../../../../contracts/api.ts';
import { Hono } from 'hono';
import type { DiscoverResponse, FoldersResponse, ProjectInspection, ProjectListItem, ProjectsResponse, ProjectSummary } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import { viaSuffix } from '../../shared/via.ts';
import { discoverProjects } from './discover.ts';
import { listFolders } from './folders.ts';
import { addedEntries, describeIsolation, loosened } from './isolation.ts';
import { projectId, type ProjectRecord, type ProjectRegistry } from './registry.ts';

export interface ProjectRouteDeps {
  config: Config;
  registry: ProjectRegistry;
  // Supplied by the composition root, so this feature does not reach into the harness or sessions features.
  summarize: (project: ProjectRecord, exists: boolean) => Promise<Omit<ProjectSummary, 'exists'>>;
  removalBlocker: (projectId: string) => string | null;
  onRemoved?: (projectId: string) => void;
  onAdded?: (project: ProjectRecord) => void;
  onTriggersChanged?: (projectId: string) => void;
  audit?: Audit;
}

export function projectRoutes({ config, registry, summarize, removalBlocker, onRemoved, onAdded, onTriggersChanged, audit = () => {} }: ProjectRouteDeps): Hono {
  const app = new Hono();

  app.get('/api/folders', (c) => c.json(listFolders(c.req.query('path'), config.folderListLimit) satisfies FoldersResponse));

  app.get('/api/projects', async (c) => {
    const projects = await Promise.all(registry.projects().map(async (p): Promise<ProjectListItem> => {
      const exists = fs.existsSync(p.path);
      return { ...p, exists, ...(await summarize(p, exists)) };
    }));
    return c.json({ projects, personalId: registry.personalId() } satisfies ProjectsResponse);
  });

  app.post('/api/projects/discover', async (c) => {
    const { roots } = await readBody(c);
    if (!Array.isArray(roots) || roots.length === 0 || roots.some((r) => typeof r !== 'string')) throw new HttpError('roots must be a list of folders to look in.');
    const known = new Set(registry.list().map((p) => projectId(p.path)));
    return c.json(discoverProjects(roots as string[], known, { depth: config.projectDiscoverDepth, limit: config.projectDiscoverLimit, roots: config.projectDiscoverRoots }) satisfies DiscoverResponse);
  });

  // With a path: registers an existing folder. Without one: creates a folder for a new general project.
  app.post('/api/projects', async (c) => {
    const b = await readBody(c);
    const before = registry.list().length;
    const project = b.path !== undefined ? registry.add(b.path, b) : registry.create(b);
    const existing = registry.list().length === before;
    if (!existing) onAdded?.(project);
    audit({ actor: 'person', area: 'projects', action: 'project registered', projectId: project.id, detail: `${project.name}, ${project.kind}`, outcome: existing ? 'already registered' : b.path !== undefined ? 'registered' : 'created' });
    return c.json({ project, existing }, existing ? 200 : 201);
  });

  app.post('/api/projects/inspect', async (c) => c.json(registry.inspect((await readBody(c)).path) satisfies ProjectInspection));

  app.patch('/api/projects/:id', async (c) => {
    const found = registry.get(c.req.param('id'));
    const before = found?.kind;
    const was = found?.path;
    const body = await readBody(c);
    const isolated = found?.isolation;
    // A loosening is the person's own act at this computer: never a phone, the token file or an agent.
    const allowedBefore = found?.unattendedAllow;
    const opens = [
      ...(body.isolation === undefined ? [] : loosened(isolated, registry.isolationFor(c.req.param('id'), body.isolation), config.codexWorkspaceNetwork)),
      ...(body.unattendedAllow === undefined ? [] : addedEntries(allowedBefore, registry.unattendedFor(body.unattendedAllow)).map((e) => `run ${e} unattended`)),
      ...(body.privateHosts === undefined ? [] : addedEntries(found?.privateHosts, registry.privateHostsFor(body.privateHosts)).map((h) => `reach ${h} from workflow steps`)),
    ];
    if (opens.length && !byPersonHere(c, config)) throw new HttpError("A project's agent isolation, unattended commands and private hosts are loosened only on this computer, from the ERZA page.", 403);
    const triggersBefore = found?.triggers;
    const turnedOn = body.triggers === undefined ? [] : Object.keys(registry.triggersFor(c.req.param('id'), body.triggers) ?? {}).filter((k) => !triggersBefore?.[k as keyof typeof triggersBefore]);
    if (turnedOn.length && !byPersonHere(c, config)) throw new HttpError('Webhooks, schedules every few minutes and runs started by changes are turned on for a project only on this computer, from the ERZA page.', 403);
    if (turnedOn.length && body.confirmDangerous !== true) throw new HttpError(`Turning on ${turnedOn.join(' and ')} lets calls from outside, frequent schedules or changes to its board and files start runs in this project. Confirm to turn it on.`, 409);
    const autonomyBefore = found?.autonomy;
    if ((PROJECT_AUTONOMY as readonly unknown[]).includes(body.autonomy) && body.autonomy !== autonomyBefore) {
      if (!byPersonHere(c, config)) throw new HttpError('How agents work in a project is loosened only on this computer, from the ERZA page.', 403);
      if (body.confirmDangerous !== true) throw new HttpError(body.autonomy === 'bypass'
        ? 'Agents in this project will start with approvals off whenever they are isolated: ERZA records but cannot stop what they run, dangerous commands included. Confirm to turn it on.'
        : 'Agents in this project will read, change files, run commands and use the network without asking; in workflow steps only while isolated. Dangerous commands still ask. Confirm to turn it on.', 409);
    }
    const policyOpened = body.approvalPolicy && typeof body.approvalPolicy === 'object' ? Object.entries(body.approvalPolicy).filter(([tier, rule]) => rule === 'allow-logged' && found?.approvalPolicy?.[tier as keyof typeof found.approvalPolicy] !== 'allow-logged').map(([tier]) => `${tier} without asking`) : [];
    const switched = [
      ...policyOpened,
      ...(body.fullAccess === true && !found?.fullAccess ? ['Codex full access'] : []),
      ...(body.runUnreadable === true && !found?.runUnreadable ? ['commands ERZA cannot read in bypass mode'] : []),
      ...(body.trustedScripts === true && !found?.trustedScripts ? ['trusted agent scripts'] : []),
      ...(body.keepRuntimeMcp === true && !found?.keepRuntimeMcp ? ["the runtime's own MCP servers"] : []),
    ];
    if (switched.length && !byPersonHere(c, config)) throw new HttpError('What a project lets agents do without asking is loosened only on this computer, from the ERZA page.', 403);
    if (switched.length && body.confirmDangerous !== true) throw new HttpError(`Turning on ${switched.join(', ')} lets agents in this project act with fewer checks. Confirm to turn it on.`, 409);
    if (body.unattendedWait !== undefined && !byPersonHere(c, config)) throw new HttpError('Whether requests in unattended runs wait for you is changed only on this computer, from the ERZA page.', 403);
    if (body.unattendedWait === true && !found?.unattendedWait && body.confirmDangerous !== true) throw new HttpError('Requests from runs nobody started by hand will wait in the Inbox and Telegram for your answer. Nothing is allowed without you. Confirm to turn it on.', 409);
    const hostChecksOn = body.hostChecks === true && !found?.hostChecks;
    if (hostChecksOn && !byPersonHere(c, config)) throw new HttpError("Running a project's own tests on this computer, outside the sandbox, is turned on only on this computer, from the ERZA page.", 403);
    if (hostChecksOn && body.confirmDangerous !== true) throw new HttpError("The project's own tests and the code the agents wrote will run on this computer, outside the sandbox, with your user's access. Confirm to turn it on.", 409);
    if (body.openStaged === true && !found?.openStaged && !byPersonHere(c, config)) throw new HttpError('ERZA opens staged kit tasks by committing to the project folder only when the person turns it on, only on this computer, from the ERZA page.', 403);
    const project = registry.update(c.req.param('id'), body);
    if (before && before !== project.kind) audit({ actor: 'person', area: 'projects', action: 'kind changed', projectId: project.id, detail: `${before} to ${project.kind}`, outcome: project.kind });
    if (was && project.path !== was) {
      audit({ actor: 'person', area: 'projects', action: 'folder changed', projectId: project.id, detail: `${was} to ${project.path}`, outcome: 'moved' });
      onAdded?.(project);
    }
    if (body.approvalPolicy !== undefined) {
      const allowed = Object.keys(project.approvalPolicy ?? {});
      audit({ actor: 'person', area: 'approvals', action: 'approval policy changed', projectId: project.id, detail: (allowed.length ? `allowed and logged: ${allowed.join(', ')}` : 'every tier asks') + viaSuffix(c), outcome: allowed.length ? 'allow-logged' : 'ask' });
    }
    if (body.fullAccess !== undefined) audit({ actor: 'person', area: 'approvals', action: 'codex full access changed', projectId: project.id, detail: (project.fullAccess ? 'Codex may run without a sandbox or approvals in this project' : 'Codex runs only inside its sandbox here') + viaSuffix(c), outcome: project.fullAccess ? 'allowed' : 'off' });
    if (body.runUnreadable !== undefined) audit({ actor: 'person', area: 'approvals', action: 'unreadable commands changed', projectId: project.id, detail: (project.runUnreadable ? 'bypass mode may run a command ERZA cannot read; unattended runs still refuse it' : 'a command ERZA cannot read is refused in bypass mode and unattended runs') + viaSuffix(c), outcome: project.runUnreadable ? 'allowed' : 'refused' });
    if (body.trustedScripts !== undefined) audit({ actor: 'person', area: 'approvals', action: 'trusted scripts changed', projectId: project.id, detail: (project.trustedScripts ? 'a script a command wrote and runs, whose text reads clean, is allowed when the shell tier is allow-logged' : 'those commands ask again') + viaSuffix(c), outcome: project.trustedScripts ? 'trusted' : 'not trusted' });
    if (body.autonomy !== undefined) audit({ actor: 'person', area: 'approvals', action: 'project autonomy changed', projectId: project.id, detail: `${autonomyBefore ?? 'ask'} -> ${project.autonomy ?? 'ask'}` + viaSuffix(c), outcome: project.autonomy ?? 'ask' });
    if (body.hostChecks !== undefined) audit({ actor: 'person', area: 'approvals', action: 'host checks changed', projectId: project.id, detail: (project.hostChecks ? "each kit card's acceptance commands run on this computer, outside the sandbox" : 'acceptance commands are no longer run on this computer by workflows') + viaSuffix(c), outcome: project.hostChecks ? 'on' : 'off' });
    if (body.openStaged !== undefined) audit({ actor: 'person', area: 'board', action: 'open staged tasks changed', projectId: project.id, detail: (project.openStaged ? 'a staged kit task whose needs are all done is renamed to CONTRACT.md and committed on the base branch, only on a clean tree' : 'staged kit tasks are opened by hand again') + viaSuffix(c), outcome: project.openStaged ? 'on' : 'off' });
    if (body.unattendedWait !== undefined) audit({ actor: 'person', area: 'approvals', action: 'unattended wait switched', projectId: project.id, detail: project.unattendedWait ? "a workflow run nobody started by hand asks you instead of refusing; nothing is allowed by itself" : 'requests in unattended runs are refused at once', outcome: project.unattendedWait ? 'on' : 'off' });
    if (body.privateHosts !== undefined) audit({ actor: 'person', area: 'approvals', action: 'private hosts changed', projectId: project.id, detail: (project.privateHosts?.length ? `a workflow step that names it may reach ${project.privateHosts.join(', ')}, never on ERZA's own ports` : 'no private address is reachable from this project') + viaSuffix(c), outcome: project.privateHosts?.length ? 'allowed' : 'none' });
    if (body.isolation !== undefined) audit({ actor: 'person', area: 'approvals', action: 'agent isolation changed', projectId: project.id, detail: (`${describeIsolation(isolated)} -> ${describeIsolation(project.isolation)}` + viaSuffix(c)).slice(0, config.auditDetailChars), outcome: opens.length ? `loosened: ${opens.length}` : 'narrowed or unchanged' });
    if (body.unattendedAllow !== undefined) audit({ actor: 'person', area: 'approvals', action: 'unattended commands changed', projectId: project.id, detail: (`${allowedBefore?.join(', ') || 'none'} -> ${project.unattendedAllow?.join(', ') || 'none'}` + viaSuffix(c)).slice(0, config.auditDetailChars), outcome: addedEntries(allowedBefore, project.unattendedAllow).length ? 'loosened' : 'narrowed or unchanged' });
    if (body.triggers !== undefined) onTriggersChanged?.(project.id);
    if (body.triggers !== undefined) audit({ actor: 'person', area: 'approvals', action: 'project triggers changed', projectId: project.id, detail: `webhooks ${project.triggers?.webhooks ? 'on' : 'off'}; schedules every few minutes ${project.triggers?.minuteSchedules ? 'on' : 'off'}; runs started by board and file changes ${project.triggers?.changes ? 'on' : 'off'}` + viaSuffix(c), outcome: turnedOn.length ? `turned on: ${turnedOn.join(', ')}` : 'narrowed or unchanged' });
    if (body.agile !== undefined) audit({ actor: 'person', area: 'agile', action: 'agile settings changed', projectId: project.id, detail: `iterations ${project.agile?.iterations === undefined ? 'follow the instance default' : project.agile.iterations ? 'on' : 'off'}; review limit ${project.agile?.reviewLimit ?? 'follows the instance default'}`, outcome: 'changed' });
    return c.json({ project });
  });

  app.delete('/api/projects/:id', (c) => {
    const id = c.req.param('id');
    if (registry.get(id)?.sample) throw new HttpError('This is the sample project; remove it with Remove the sample project.', 409);
    const blocker = removalBlocker(id);
    if (blocker) throw new HttpError(blocker, 409);
    if (!registry.remove(id)) throw new HttpError('No such registered project.', 404);
    onRemoved?.(id);
    audit({ actor: 'person', area: 'projects', action: 'project removed', projectId: id, outcome: 'removed' });
    return c.json({ removed: true });
  });

  return app;
}
