import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { APPROVAL_RULES, KNOWLEDGE_STRATEGIES, PROJECT_AUTONOMY, RISK_TIERS, WORK_STATUSES, type ApprovalPolicy, type KnowledgeStrategy, type Project, type ProjectInspection, type ProjectItem, type ProjectAutonomy, type ProjectKind, type ProjectTriggers } from '../../../../contracts/api.ts';
import type { ProjectAgile } from '../../../../contracts/iterations.ts';
import { cleanAliases } from './aliases.ts';
import { refuseUnsafeFolder } from './folder-guard.ts';
import { projectIsolation, unattendedEntries } from './isolation.ts';
import { loadConfig, type Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { hostEntry } from '../../shared/net-guard/index.ts';
import { caseInsensitiveFs, PathError } from '../../shared/paths.ts';
import type { Store } from '../../shared/store.ts';
import type { Workspaces } from '../workspace/index.ts';

export type ProjectRecord = Project;

// The only way a folder enters the registry: absolute, existing, a directory, resolved through links.
export function canonicalFolder(input: unknown): string {
  if (typeof input !== 'string' || input.trim() === '') throw new PathError('Enter the absolute path of a folder.');
  const raw = input.trim();
  if (raw.includes('\0')) throw new PathError('The path contains a NUL character.');
  if (!path.isAbsolute(raw)) throw new PathError('The path must be absolute, for example D:\\work\\my-project or /home/me/my-project.');
  let real: string;
  try { real = fs.realpathSync.native(raw); } catch { throw new PathError(`No folder exists at ${raw}.`); }
  if (!fs.statSync(real).isDirectory()) throw new PathError(`${raw} is a file, not a folder.`);
  return real;
}

export function projectId(canonical: string): string {
  return createHash('sha256').update(caseInsensitiveFs ? canonical.toLowerCase() : canonical).digest('hex').slice(0, 12);
}

// A folder name from a project name: letters and digits of any script, nothing a filesystem treats specially.
export function folderName(name: string, limit = loadConfig().projectFolderChars): string {
  return name.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, limit) || 'project';
}

// A name or address, optionally with :port; an IPv6 address takes a port only in brackets.
const PRIVATE_HOST = /^(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?(?::\d{1,5})?|[0-9a-f:]*:[0-9a-f:.]*|\[[0-9a-f:.]+\](?::\d{1,5})?)$/i;

const itemSchema = z.object({
  id: z.string().min(1), text: z.string(), done: z.boolean(), createdAt: z.string(),
  status: z.enum(WORK_STATUSES).optional().catch(undefined), number: z.number().int().positive().optional().catch(undefined), sessionIds: z.array(z.string()).optional().catch(undefined),
});
const ids = z.array(z.string()).catch([]);
// Fields a later version adds are kept on rewrite; an entry without its essentials is dropped. Everything added
// since the first release has a default, so an older file reads as software projects of the current workspace.
const recordSchema = z.looseObject({
  id: z.string().min(1), path: z.string().min(1), name: z.string(), addedAt: z.string(),
  workspaceId: z.string().optional(), kind: z.enum(['software', 'general']).optional(),
  description: z.string().catch(''), goals: z.string().catch(''),
  items: z.array(itemSchema).catch([]), enabledSkills: ids, enabledMcp: ids, aliases: ids,
  keepRuntimeMcp: z.boolean().optional().catch(undefined),
  area: z.string().optional().catch(undefined),
  retrieval: z.enum(KNOWLEDGE_STRATEGIES).optional().catch(undefined),
  approvalPolicy: z.partialRecord(z.enum(RISK_TIERS), z.enum(APPROVAL_RULES)).optional().catch(undefined),
  personal: z.literal(true).optional().catch(undefined),
  runsAccepted: z.string().nullable().optional().catch(undefined),
  study: z.boolean().optional().catch(undefined),
  itemCounter: z.number().int().nonnegative().optional().catch(undefined),
  boardAdopted: z.literal(true).optional().catch(undefined),
  fullAccess: z.boolean().optional().catch(undefined),
  runUnreadable: z.literal(true).optional().catch(undefined),
  trustedScripts: z.boolean().optional().catch(undefined),
  autonomy: z.enum(PROJECT_AUTONOMY).optional().catch(undefined),
  unattendedWait: z.literal(true).optional().catch(undefined),
  hostChecks: z.literal(true).optional().catch(undefined),
  openStaged: z.literal(true).optional().catch(undefined),
  privateHosts: z.array(z.string()).optional().catch(undefined),
  unattendedAllow: z.array(z.string()).optional().catch(undefined),
  isolation: z.object({ readPaths: z.array(z.string()).optional(), writePaths: z.array(z.string()).optional(), docker: z.literal(true).optional(), privateNetwork: z.array(z.string()).optional(), codexNetwork: z.boolean().optional() }).optional().catch(undefined),
  agile: z.object({ iterations: z.boolean().optional(), reviewLimit: z.number().int().min(0).optional() }).optional().catch(undefined),
  triggers: z.object({ webhooks: z.literal(true).optional(), minuteSchedules: z.literal(true).optional() }).optional().catch(undefined),
});

export const isPersonal = (p: { personal?: true } | undefined): boolean => p?.personal === true;
const RESERVED = 'The personal space belongs to ERZA, not a project: it cannot be removed, renamed or changed into a project.';

// Only tiers set to allow-logged are kept: ask is the default and needs no entry.
function approvalPolicy(input: unknown): ApprovalPolicy {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError('approvalPolicy must map risk tiers to ask or allow-logged.');
  const policy: ApprovalPolicy = {};
  for (const [tier, rule] of Object.entries(input)) {
    if (!(RISK_TIERS as readonly string[]).includes(tier)) throw new HttpError(`approvalPolicy has no tier '${tier}'. Tiers: ${RISK_TIERS.join(', ')}.`);
    if (!(APPROVAL_RULES as readonly unknown[]).includes(rule)) throw new HttpError(`approvalPolicy.${tier} must be ${APPROVAL_RULES.join(' or ')}.`);
    if (rule === 'allow-logged') policy[tier as keyof ApprovalPolicy] = rule;
  }
  return policy;
}

// reviewLimit null clears the project's own limit, so the instance default applies again.
function agileSettings(input: unknown, current: ProjectAgile | undefined): ProjectAgile | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError('agile must be an object with iterations and reviewLimit.');
  const { iterations, reviewLimit } = input as Record<string, unknown>;
  const next: ProjectAgile = { ...current };
  if (iterations !== undefined) { if (typeof iterations !== 'boolean') throw new HttpError('agile.iterations must be true or false.'); next.iterations = iterations; }
  if (reviewLimit === null) delete next.reviewLimit;
  else if (reviewLimit !== undefined) { if (!Number.isInteger(reviewLimit) || (reviewLimit as number) < 0) throw new HttpError('agile.reviewLimit must be a whole number, 0 or more.'); next.reviewLimit = reviewLimit as number; }
  return Object.keys(next).length ? next : undefined;
}

interface RegistryFile { projects: ProjectRecord[]; [key: string]: unknown }

const FILE = 'projects.json';
const APP_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');

export interface ProjectPatch { path?: unknown; aliases?: unknown; name?: unknown; description?: unknown; goals?: unknown; kind?: unknown; home?: unknown; keepRuntimeMcp?: unknown; area?: unknown; approvalPolicy?: unknown; retrieval?: unknown; fullAccess?: unknown; runUnreadable?: unknown; trustedScripts?: unknown; autonomy?: unknown; unattendedWait?: unknown; hostChecks?: unknown; openStaged?: unknown; privateHosts?: unknown; isolation?: unknown; unattendedAllow?: unknown; agile?: unknown; triggers?: unknown }

export class ProjectRegistry {
  private readonly store: Store;
  private readonly workspaces: Workspaces;
  private readonly config: Config;
  private file: RegistryFile;
  private readonly mirrored = new Set<string>();
  private readonly rawItems = new Map<string, number>();
  readonly recovered: string | null = null;

  constructor(store: Store, workspaces: Workspaces, config: Config) {
    this.store = store;
    this.workspaces = workspaces;
    this.config = config;
    let raw: unknown;
    try { raw = store.readJson<unknown>(FILE, { projects: [] }); } catch {
      this.recovered = store.quarantine(FILE);
      raw = { projects: [] };
    }
    const top = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    const entries = top && Array.isArray(top.projects) ? top.projects : null;
    const valid = (entries ?? []).flatMap((entry) => {
      const r = recordSchema.safeParse(entry);
      if (!r.success) return [];
      const raw = (entry as { items?: unknown }).items;
      this.rawItems.set(r.data.id, Array.isArray(raw) ? raw.length : 0);
      // A project of a workspace this installation no longer has is adopted, never orphaned out of sight.
      const workspaceId = workspaces.has(r.data.workspaceId) ? r.data.workspaceId! : workspaces.current().id;
      return [{ ...r.data, workspaceId, kind: r.data.kind ?? 'software' } as ProjectRecord];
    });
    this.file = { ...(top ?? {}), projects: valid };
    // A file of the wrong shape, or with entries this version cannot read, is kept aside before anything rewrites it.
    if (!this.recovered && (!entries || valid.length !== entries.length)) {
      this.recovered = store.quarantine(FILE);
      if (valid.length) this.save();
    }
  }

  // Every record of the workspace, the personal space included, for the machinery that works the same for both.
  list(workspaceId = this.workspaces.current().id): ProjectRecord[] { return this.file.projects.filter((p) => p.workspaceId === workspaceId); }

  // The projects the person registered or created: what any list or picker of projects shows.
  projects(): ProjectRecord[] { return this.list().filter((p) => !isPersonal(p)); }

  personalId(): string | null { return this.list().find(isPersonal)?.id ?? null; }

  // Made on first use in a folder of its own under the projects home, never over an existing folder.
  personal(): ProjectRecord {
    const found = this.list().find(isPersonal);
    if (found && fs.existsSync(found.path)) return found;
    if (found) this.file.projects = this.file.projects.filter((p) => p !== found);
    const home = this.workspaces.projectsHome(this.config.projectsHome);
    const base = folderName(this.config.personalFolder, this.config.projectFolderChars);
    let folder = path.join(home, base);
    try {
      fs.mkdirSync(home, { recursive: true });
      for (let n = 2; fs.existsSync(folder); n++) folder = path.join(home, `${base}-${n}`);
      fs.mkdirSync(folder);
    } catch { throw new PathError(`The folder of the personal space cannot be created in ${home}.`); }
    const canonical = canonicalFolder(folder);
    const record: ProjectRecord = {
      id: projectId(canonical), path: canonical, name: this.config.personalFolder, addedAt: new Date().toISOString(), workspaceId: this.workspaces.current().id,
      kind: 'general', description: '', goals: '', items: [], enabledSkills: [], enabledMcp: [], aliases: [], personal: true,
    };
    this.file.projects.push(record);
    this.save();
    return record;
  }

  private registrable(input: unknown): string {
    const canonical = canonicalFolder(input);
    refuseUnsafeFolder(canonical, this.config);
    return canonical;
  }

  get(id: string): ProjectRecord | undefined { return this.list().find((p) => p.id === id); }

  // A registered project whose folder still exists, or an error the API answers with.
  require(id: string | undefined): ProjectRecord {
    const found = this.known(id);
    if (!fs.existsSync(found.path)) throw new HttpError(`The folder ${found.path} no longer exists.`, 410);
    return found;
  }

  known(id: string | undefined): ProjectRecord {
    const found = this.get(id ?? '');
    if (!found) throw new HttpError('No such registered project. Register the folder on the Projects screen first.', 404);
    return found;
  }

  // What registering this folder would do, decided by the same rules as add and without changing anything.
  inspect(input: unknown): ProjectInspection {
    const canonical = this.registrable(input);
    const existing = this.get(projectId(canonical)) ?? this.byFolder(canonical);
    if (isPersonal(existing)) throw new HttpError(RESERVED, 409);
    const git = fs.existsSync(path.join(canonical, '.git'));
    return { path: canonical, name: path.basename(canonical), git, kind: git ? 'software' : 'general', registered: existing ? { id: existing.id, name: existing.name } : null };
  }

  // A registered folder with a .git entry is a software project; anything else starts as general work.
  add(input: unknown, fields: ProjectPatch = {}): ProjectRecord {
    const canonical = this.registrable(input);
    const id = projectId(canonical);
    const existing = this.get(id) ?? this.byFolder(canonical);
    if (isPersonal(existing)) throw new HttpError(RESERVED, 409);
    if (existing) return existing;
    const kind: ProjectKind = fields.kind === 'software' || fields.kind === 'general' ? fields.kind : this.inspect(canonical).kind;
    const record: ProjectRecord = {
      id, path: canonical, name: this.text(fields.name, 'name', this.config.projectNameChars) || path.basename(canonical), addedAt: new Date().toISOString(),
      workspaceId: this.workspaces.current().id, kind, description: this.text(fields.description, 'description'), goals: this.text(fields.goals, 'goals'),
      items: [], enabledSkills: [], enabledMcp: [], aliases: fields.aliases === undefined ? [] : cleanAliases(fields.aliases, this.aliasLimits()),
      runsAccepted: null,
    };
    const allowed = Object.entries(this.config.defaultApprovalPolicy).filter(([, rule]) => rule !== 'ask');
    if (allowed.length) record.approvalPolicy = Object.fromEntries(allowed);
    this.file.projects.push(record);
    this.save();
    return record;
  }

  // A project that starts as a name: its folder is created in the chosen location, never over an existing one.
  create(fields: ProjectPatch): ProjectRecord {
    const name = this.text(fields.name, 'name', this.config.projectNameChars);
    if (!name) throw new HttpError('Give the project a name, or the absolute path of an existing folder.');
    if (fields.home !== undefined && typeof fields.home !== 'string') throw new HttpError('home must be the absolute path of a folder.');
    const chosen = fields.home?.trim() ?? '';
    const home = chosen || this.workspaces.projectsHome(this.config.projectsHome);
    if (home.includes('\0') || !path.isAbsolute(home)) throw new PathError('The location must be an absolute path, for example E:\\work or /home/me/work.');
    const base = folderName(name, this.config.projectFolderChars);
    let folder = path.join(home, base);
    try {
      fs.mkdirSync(home, { recursive: true });
      for (let n = 2; fs.existsSync(folder); n++) folder = path.join(home, `${base}-${n}`);
      fs.mkdirSync(folder);
    } catch { throw new PathError(`A folder cannot be created in ${home}.`); }
    const record = this.add(folder, { ...fields, kind: 'general' });
    if (chosen) this.workspaces.rememberProjectsHome(path.dirname(record.path));
    return record;
  }

  update(id: string, patch: ProjectPatch): ProjectRecord {
    const p = this.known(id);
    if (isPersonal(p) && (patch.name !== undefined || patch.kind !== undefined)) throw new HttpError(RESERVED, 409);
    if (patch.path !== undefined) this.relocate(p, patch.path);
    if (patch.name !== undefined) {
      const name = this.text(patch.name, 'name', this.config.projectNameChars);
      if (!name) throw new HttpError('A project needs a name.');
      p.name = name;
    }
    if (patch.aliases !== undefined) p.aliases = cleanAliases(patch.aliases, this.aliasLimits());
    if (patch.description !== undefined) p.description = this.text(patch.description, 'description');
    if (patch.goals !== undefined) p.goals = this.text(patch.goals, 'goals');
    if (patch.kind !== undefined) {
      if (patch.kind !== 'software' && patch.kind !== 'general') throw new HttpError('kind must be software or general.');
      p.kind = patch.kind;
    }
    if (patch.area !== undefined) p.area = this.text(patch.area, 'area', this.config.projectNameChars) || undefined;
    if (patch.keepRuntimeMcp !== undefined) {
      if (typeof patch.keepRuntimeMcp !== 'boolean') throw new HttpError('keepRuntimeMcp must be true or false.');
      p.keepRuntimeMcp = patch.keepRuntimeMcp;
    }
    if (patch.fullAccess !== undefined) {
      if (typeof patch.fullAccess !== 'boolean') throw new HttpError('fullAccess must be true or false.');
      p.fullAccess = patch.fullAccess || undefined;
    }
    if (patch.runUnreadable !== undefined) {
      if (typeof patch.runUnreadable !== 'boolean') throw new HttpError('runUnreadable must be true or false.');
      p.runUnreadable = patch.runUnreadable || undefined;
    }
    if (patch.trustedScripts !== undefined) {
      if (typeof patch.trustedScripts !== 'boolean') throw new HttpError('trustedScripts must be true or false.');
      p.trustedScripts = patch.trustedScripts || undefined;
    }
    if (patch.autonomy !== undefined) {
      if (patch.autonomy !== null && !(PROJECT_AUTONOMY as readonly unknown[]).includes(patch.autonomy)) throw new HttpError(`autonomy must be ${PROJECT_AUTONOMY.join(', ')} or null.`);
      p.autonomy = (patch.autonomy as ProjectAutonomy | null) ?? undefined;
    }
    if (patch.unattendedWait !== undefined) {
      if (typeof patch.unattendedWait !== 'boolean') throw new HttpError('unattendedWait must be true or false.');
      p.unattendedWait = patch.unattendedWait || undefined;
    }
    if (patch.hostChecks !== undefined) {
      if (typeof patch.hostChecks !== 'boolean') throw new HttpError('hostChecks must be true or false.');
      p.hostChecks = patch.hostChecks || undefined;
    }
    if (patch.openStaged !== undefined) {
      if (typeof patch.openStaged !== 'boolean') throw new HttpError('openStaged must be true or false.');
      p.openStaged = patch.openStaged || undefined;
    }
    if (patch.privateHosts !== undefined) p.privateHosts = this.privateHostsFor(patch.privateHosts);
    if (patch.isolation !== undefined) p.isolation = this.isolationFor(id, patch.isolation);
    if (patch.unattendedAllow !== undefined) p.unattendedAllow = this.unattendedFor(patch.unattendedAllow);
    if (patch.agile !== undefined) p.agile = agileSettings(patch.agile, p.agile);
    if (patch.triggers !== undefined) p.triggers = this.triggersFor(id, patch.triggers);
    if (patch.approvalPolicy !== undefined) p.approvalPolicy = approvalPolicy(patch.approvalPolicy);
    if (patch.retrieval !== undefined) {
      if (!(KNOWLEDGE_STRATEGIES as readonly unknown[]).includes(patch.retrieval)) throw new HttpError(`retrieval must be ${KNOWLEDGE_STRATEGIES.join(' or ')}.`);
      p.retrieval = patch.retrieval as KnowledgeStrategy;
    }
    this.save();
    return p;
  }

  // The isolation a patch would set, checked against what no project may open; nothing is saved.
  isolationFor(id: string, input: unknown) {
    const p = this.known(id);
    return projectIsolation(input, {
      secrets: this.config.homeSecretPaths, dataDir: this.config.dataDir, appRoot: APP_ROOT, reservedPorts: [this.config.port, this.config.runnerAdminPort],
      others: this.file.projects.filter((q) => q.id !== p.id).map((q) => q.path), limit: this.config.projectItemLimit, folder: canonicalFolder,
    });
  }

  // The private hosts a patch would set; nothing is saved.
  privateHostsFor(input: unknown): string[] | undefined {
    const port = (h: string) => hostEntry(h).port;
    if (!Array.isArray(input) || input.some((h) => typeof h !== 'string' || !PRIVATE_HOST.test(h.trim()) || (port(h) !== undefined && (port(h)! < 1 || port(h)! > 65_535)))) throw new HttpError('privateHosts must be a list of host names or addresses, each with an optional :port from 1 to 65535, without a scheme or path.');
    const hosts = [...new Set((input as string[]).map((h) => h.trim().toLowerCase().replace(/\.+(?=:\d+$|$)/, '')))];
    if (hosts.length > this.config.projectItemLimit) throw new HttpError(`A project can list at most ${this.config.projectItemLimit} private hosts.`);
    return hosts.length ? hosts : undefined;
  }

  // The opt-ins a patch would set, merged over the project's own; nothing is saved.
  triggersFor(id: string, input: unknown): ProjectTriggers | undefined {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError('triggers must be an object with webhooks, minuteSchedules and changes.');
    const next: ProjectTriggers = { ...this.known(id).triggers };
    for (const [k, v] of Object.entries(input)) {
      if (k !== 'webhooks' && k !== 'minuteSchedules' && k !== 'changes') throw new HttpError(`triggers has no '${k}'. It takes webhooks, minuteSchedules and changes.`);
      if (typeof v !== 'boolean') throw new HttpError(`triggers.${k} must be true or false.`);
      if (v) next[k] = true; else delete next[k];
    }
    return Object.keys(next).length ? next : undefined;
  }

  unattendedFor(input: unknown): string[] | undefined { return unattendedEntries(input, this.config.projectItemLimit, this.config.approvalRuleChars); }

  // A project that moved: same id, so its sessions and history stay linked, at the folder it lives in now.
  private relocate(p: ProjectRecord, folder: unknown): void {
    if (isPersonal(p)) throw new HttpError(RESERVED, 409);
    const canonical = this.registrable(folder);
    const taken = this.byFolder(canonical);
    if (taken && taken.id !== p.id) throw new HttpError(`That folder is already registered as ${taken.name}.`, 409);
    p.path = canonical;
  }

  private byFolder(canonical: string): ProjectRecord | undefined {
    const id = projectId(canonical);
    return this.list().find((q) => projectId(q.path) === id);
  }

  setEnabled(id: string, list: 'enabledSkills' | 'enabledMcp', entry: string, enabled: boolean): ProjectRecord {
    const p = this.known(id);
    const without = p[list].filter((e) => e !== entry);
    if (enabled && without.length >= this.config.projectItemLimit) throw new HttpError(`A project can have at most ${this.config.projectItemLimit} of these enabled.`);
    p[list] = enabled ? [...without, entry] : without;
    this.save();
    return p;
  }

  setRunsAccepted(id: string, fingerprint: string): ProjectRecord {
    const p = this.known(id);
    p.runsAccepted = fingerprint;
    this.save();
    return p;
  }

  markSample(id: string): void {
    this.known(id).sample = true;
    this.save();
  }

  setStudy(id: string, on: boolean): ProjectRecord {
    const p = this.known(id);
    p.study = on || undefined;
    this.save();
    return p;
  }

  // The board owns the cards from here: the file stops holding them, and the record carries a copy for the screens that read items.
  adopt(id: string): void {
    this.known(id).boardAdopted = true;
    this.mirrored.add(id);
    this.save();
  }

  setItems(id: string, items: ProjectItem[]): void {
    const p = this.get(id);
    if (!p) return;
    p.items = items;
    this.mirrored.add(id);
  }

  // What the file held for a project before parsing dropped anything unreadable.
  rawItemCount(id: string): number { return this.rawItems.get(id) ?? 0; }

  // Once, before the first card leaves the file: written aside, flushed, renamed, and read back against the source.
  // An existing copy is kept (it holds the first, pre-move items) but must parse as a registry, or nothing is moved.
  backupBeforeBoard(): void {
    const from = path.join(this.store.dir, FILE);
    const to = `${from}.pre-board`;
    if (!fs.existsSync(from)) return;
    if (fs.existsSync(to)) {
      const kept = JSON.parse(fs.readFileSync(to, 'utf8')) as { projects?: unknown };
      if (!kept || !Array.isArray(kept.projects)) throw new Error(`${path.basename(to)} exists but is not a readable copy; move it aside first.`);
      return;
    }
    const source = fs.readFileSync(from);
    const tmp = `${to}.tmp`;
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, source); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    const digest = (b: Buffer) => createHash('sha256').update(b).digest('hex');
    if (digest(fs.readFileSync(tmp)) !== digest(source)) { fs.rmSync(tmp, { force: true }); throw new Error('The copy of the project file does not match it.'); }
    fs.renameSync(tmp, to);
  }

  remove(id: string): boolean {
    const found = this.get(id);
    if (!found) return false;
    if (isPersonal(found)) throw new HttpError(RESERVED, 409);
    this.file.projects = this.file.projects.filter((p) => p.id !== id);
    this.save();
    return true;
  }

  private aliasLimits() { return { count: this.config.projectAliasLimit, chars: this.config.projectAliasChars }; }

  private text(value: unknown, field: string, limit = this.config.projectFieldChars): string {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw new HttpError(`${field} must be text.`);
    const trimmed = value.trim();
    if (trimmed.length > limit) throw new HttpError(`${field} is longer than ${limit} characters.`);
    return trimmed;
  }

  private save(): void { this.store.writeJson(FILE, { ...this.file, projects: this.file.projects.map((p) => (this.mirrored.has(p.id) ? { ...p, items: [] } : p)) }); }
}
