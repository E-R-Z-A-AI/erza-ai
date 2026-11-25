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
import type { Extractor } from './extract/service.ts';
import { cleanName } from './name.ts';
import type { FileStore } from './port.ts';

export interface IngestRequest { scope: Scope; projectId: string; file: FileRef; as: 'markdown' | 'original'; wait?: boolean; signal: AbortSignal }
export interface IngestResult { path: string; bytes: number; indexed: 'queued' | 'done' | 'failed'; reason?: string }
export interface IngestProject { id: string; name: string; path: string; kind: ProjectKind }
export interface IngestDeps {
  store: FileStore;
  extractor: Extractor;
  projects: { get(id: string): IngestProject | undefined };
  index: (p: IngestProject) => Promise<unknown>;
  limits: { dir: string; waitMs: number; documentTypes: string[]; maxDocumentBytes: number };
  audit?: Audit;
}

const SUFFIX_TRIES = 1_000;
const base = (name: string) => cleanName(name).replace(/[<>:"|?*]/g, '_').replace(/\.[^.]*$/, '') || 'document';

// Writes into a non-code project's documents folder and asks the document index to read it; it never overwrites and never writes into a repository.
export class DocumentIngest {
  private readonly d: IngestDeps;
  constructor(deps: IngestDeps) { this.d = deps; }

  async ingest(req: IngestRequest): Promise<IngestResult> {
    if (req.scope.kind !== 'personal') throw new Error('Documents are added only by your own workflows, not a client\'s.');
    const project = this.d.projects.get(req.projectId);
    if (!project) throw new Error(`There is no project "${req.projectId}".`);
    if (project.kind === 'software') throw new Error('A software project is a repository; documents are added only to other projects.');
    const { limits } = this.d;
    const root = fs.realpathSync.native(project.path);
    let ext: string;
    let body: () => Promise<ReadableStream<Uint8Array> | string>;
    if (req.as === 'markdown') {
      const text = (await this.d.extractor.extract({ scope: req.scope, file: req.file, format: 'markdown', signal: req.signal })).text;
      ext = 'md';
      body = async () => text;
    } else {
      const stat = await this.d.store.stat(req.scope, req.file.fileId);
      ext = path.extname(stat.name).slice(1).toLowerCase();
      if (stat.size > limits.maxDocumentBytes) throw new Error(`The document is larger than ${limits.maxDocumentBytes} bytes, which the document index reads.`);
      body = () => this.d.store.open(req.scope, req.file.fileId);
    }
    if (!limits.documentTypes.includes(ext)) throw new Error(`The document index does not read .${ext} files.`);
    const folder = resolveInside(root, limits.dir);
    fs.mkdirSync(folder, { recursive: true });
    if (!isWithin(root, fs.realpathSync.native(folder))) throw new Error('Only paths inside the project are allowed.');
    const target = this.freeName(folder, base(req.file.name), ext);
    const temp = path.join(folder, `.erza-${randomUUID()}.part`);
    try {
      const content = await body();
      if (typeof content === 'string') fs.writeFileSync(temp, content, { flag: 'wx' });
      else await pipeline(Readable.fromWeb(content as never), fs.createWriteStream(temp, { flags: 'wx' }));
      fs.linkSync(temp, target);
    } finally { fs.rmSync(temp, { force: true }); }
    const bytes = fs.statSync(target).size;
    const relative = path.relative(root, target).split(path.sep).join('/');
    this.d.audit?.({ actor: 'app', area: 'workflows', action: 'knowledge ingested', detail: `${project.id}, ${ext}, ${bytes} bytes`, outcome: 'ok' });
    const indexing = this.d.index(project);
    if (!req.wait) { indexing.catch(() => {}); return { path: relative, bytes, indexed: 'queued' }; }
    let timer: NodeJS.Timeout | undefined;
    const waited = await Promise.race([
      indexing.then(() => ({ indexed: 'done' as const }), (e: unknown) => ({ indexed: 'failed' as const, reason: e instanceof Error ? e.message : String(e) })),
      new Promise<{ indexed: 'queued' }>((r) => { timer = setTimeout(() => r({ indexed: 'queued' }), limits.waitMs); }),
    ]).finally(() => clearTimeout(timer));
    return { path: relative, bytes, ...waited };
  }

  // An existing name gets a number: ingest never replaces a document.
  private freeName(folder: string, name: string, ext: string): string {
    for (let i = 1; i <= SUFFIX_TRIES; i++) {
      const candidate = path.join(folder, `${name}${i === 1 ? '' : `-${i}`}.${ext}`);
      if (!fs.existsSync(candidate)) return candidate;
    }
    throw new Error('Too many documents carry this name already.');
  }
}
