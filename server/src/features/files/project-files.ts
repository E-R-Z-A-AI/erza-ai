import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FileRef } from '../../../../contracts/files.ts';
import type { ProjectKind } from '../../../../contracts/projects.ts';
import type { Audit } from '../../shared/audit.ts';
import { isWithin, resolveInside } from '../../shared/paths.ts';
import type { Scope } from '../access/index.ts';
import { isSensitiveOnDisk } from '../artifacts/index.ts';
import { isAgentConfigPath } from '../what-runs/index.ts';
import type { FileStore } from './port.ts';

export interface ProjectFileRequest { scope: Scope; projectId: string; folder: string; name: string; allowOutsideOutput?: boolean }
export interface ProjectFileWrite extends ProjectFileRequest { file: FileRef; overwrite: boolean; attended?: boolean }
export interface ProjectFiles {
  // Copies the project file into the file store (a snapshot) and returns its reference.
  read(req: ProjectFileRequest, runId: string, nodeId: string): Promise<FileRef>;
  write(req: ProjectFileWrite): Promise<{ path: string; bytes: number }>;
}
export interface ProjectFilesDeps {
  store: FileStore;
  projects: { get(id: string): { path: string; kind: ProjectKind } | undefined };
  limits: { maxBytes: number; writeDir: string; protectedDirs: string[] };
  // The person's protected places (ACC_PROTECTED_PATHS and the built-in list).
  protects: (root: string, file: string) => boolean;
  audit?: Audit;
}

const refuse = (message: string): never => { throw new Error(message); };
const posix = (p: string) => p.replace(/\\/g, '/');

// Personal runs only; the resolved path stays inside the step's folder and the project, never a credential file, never a link out.
export class ProjectFileAccess implements ProjectFiles {
  private readonly d: ProjectFilesDeps;
  constructor(deps: ProjectFilesDeps) { this.d = deps; }

  private resolve(req: ProjectFileRequest): { root: string; full: string; relative: string } {
    if (req.scope.kind !== 'personal') refuse('Project files are reached only by your own workflows, not a client\'s.');
    const project = this.d.projects.get(req.projectId) ?? refuse(`There is no project "${req.projectId}".`);
    const root = fs.realpathSync.native(project.path);
    const folder = resolveInside(root, posix(req.folder || '.') === '.' ? '.' : posix(req.folder));
    if (/[\\/]/.test(req.name) || req.name === '..' || req.name === '.' || !req.name) refuse('The file name must be a plain name inside the folder.');
    const full = resolveInside(root, path.relative(root, path.join(folder, req.name)) || refuse('The file name must be a plain name inside the folder.'));
    if (!isWithin(folder, full)) refuse('The file must stay inside the step\'s folder.');
    const relative = posix(path.relative(root, full));
    if (isSensitiveOnDisk(root, relative)) refuse('This file holds credentials, so a workflow may not touch it.');
    if (this.d.protects(root, full)) refuse('This file is in a protected place, so a workflow may not touch it.');
    const parts = relative.split('/').slice(0, -1).map((p) => p.toLowerCase());
    const guarded = this.d.limits.protectedDirs.find((d) => parts.includes(d.toLowerCase()));
    if (guarded) refuse(`A workflow never touches files in ${guarded}/.`);
    return { root, full, relative };
  }

  async read(req: ProjectFileRequest, runId: string, nodeId: string): Promise<FileRef> {
    const { full } = this.resolve(req);
    const stat = fs.statSync(full, { throwIfNoEntry: false }) ?? refuse('There is no such file in the project.');
    if (!stat.isFile()) refuse('Only a plain file can be read.');
    if (stat.size > this.d.limits.maxBytes) refuse(`The file is larger than ${this.d.limits.maxBytes} bytes.`);
    return this.d.store.put(req.scope, req.name, '', Readable.toWeb(fs.createReadStream(full)) as ReadableStream<Uint8Array>, { source: 'step', runId, nodeId });
  }

  async write(req: ProjectFileWrite): Promise<{ path: string; bytes: number }> {
    const { root, full, relative } = this.resolve(req);
    if (!req.allowOutsideOutput && !isWithin(path.join(root, this.d.limits.writeDir), full)) refuse(`A workflow writes inside ${this.d.limits.writeDir}/ unless the step allows writing outside it.`);
    const existing = fs.lstatSync(full, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) refuse('Only a plain file can be replaced.');
    if (existing && !req.overwrite) refuse('The file already exists; the step does not overwrite.');
    // A runtime loads these on its own, so nobody watching means nobody saw it appear.
    if (!existing && !req.attended && isAgentConfigPath(relative)) refuse(`An unattended run does not create ${relative}: agents load it on their own. Run the workflow by hand to create it.`);
    const stat = await this.d.store.stat(req.scope, req.file.fileId);
    if (stat.size > this.d.limits.maxBytes) refuse(`The file is larger than ${this.d.limits.maxBytes} bytes.`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    // The folder may have been swapped for a link since the check: judged again on its real path before writing.
    if (!isWithin(root, fs.realpathSync.native(path.dirname(full)))) refuse('Only paths inside the project are allowed.');
    const temp = path.join(path.dirname(full), `.erza-${randomUUID()}.part`);
    try {
      await pipeline(Readable.fromWeb(await this.d.store.open(req.scope, req.file.fileId) as never), fs.createWriteStream(temp, { flags: 'wx' }));
      fs.renameSync(temp, full);
    } finally { fs.rmSync(temp, { force: true }); }
    this.d.audit?.({ actor: 'app', area: 'workflows', action: 'file written to project', detail: `${req.projectId}, ${stat.size} bytes, overwrite ${existing ? 'yes' : 'no'}`, outcome: 'ok' });
    return { path: relative, bytes: stat.size };
  }
}
