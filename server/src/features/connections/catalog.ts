import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeAtomic } from '../../shared/atomic-write.ts';
import { HttpError } from '../../shared/http.ts';
import { parseService, ServiceSchema, problemsOf, type ServiceDefinition } from './definition.ts';
import type { CodeConnector } from './sdk/connector.ts';
import { CODE_CONNECTORS } from './sdk/registry.ts';

const BUILT_IN = fileURLToPath(new URL('./services/', import.meta.url));

function readDir(dir: string, codeIds: ReadonlySet<string>): ServiceDefinition[] {
  if (!fs.existsSync(dir)) return [];
  const out: ServiceDefinition[] = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    try {
      const { service, problems } = parseService(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), codeIds);
      if (problems.length) throw new Error(problems.join(' '));
      out.push(service);
    } catch (e) { console.warn(`The service file ${f} was skipped: ${e instanceof Error ? e.message : String(e)}`); }
  }
  return out;
}

// A code connector's definition passes the same schema and checks as a file; one that fails is left out with a warning.
function codeDefinitions(code: readonly CodeConnector[]): ServiceDefinition[] {
  const ids = new Set(code.map((c) => c.definition.id));
  return code.flatMap((c) => {
    try {
      const def = ServiceSchema.parse(c.definition);
      const problems = def.transport === 'code' ? problemsOf(def, ids) : ['a code connector needs transport "code"'];
      if (problems.length) throw new Error(problems.join(' '));
      return [def];
    } catch (e) { console.warn(`The code connector ${c.definition.id} was skipped: ${e instanceof Error ? e.message : String(e)}`); return []; }
  });
}

// Built-in services ship as data files; the ones a person imports live beside their data.
export class ServiceCatalog {
  private readonly userDir: string | null;
  private readonly builtIn: ServiceDefinition[];
  private readonly code: readonly CodeConnector[];
  private readonly codeIds: ReadonlySet<string>;
  private held: { stamp: number; list: ServiceDefinition[] } | null = null;

  constructor(userDir: string | null = null, builtInDir = BUILT_IN, code: readonly CodeConnector[] = CODE_CONNECTORS) {
    this.userDir = userDir;
    const coded = codeDefinitions(code);
    this.code = code.filter((c) => coded.some((d) => d.id === c.definition.id));
    this.codeIds = new Set(this.code.map((c) => c.definition.id));
    const files = readDir(builtInDir, this.codeIds);
    this.builtIn = [...files, ...coded.filter((d) => !files.some((f) => f.id === d.id))];
  }

  connector(id: string): CodeConnector | undefined { return this.code.find((c) => c.definition.id === id); }

  list(): ServiceDefinition[] {
    const mine = this.mine();
    const taken = new Set(this.builtIn.map((s) => s.id));
    return [...this.builtIn, ...mine.filter((s) => !taken.has(s.id))];
  }

  // The imported files are parsed again only when the folder changed, since every poll tick asks for a service.
  private mine(): ServiceDefinition[] {
    if (!this.userDir) return [];
    let stamp = 0;
    try { stamp = fs.statSync(this.userDir).mtimeMs; } catch { /* no folder yet */ }
    if (this.held?.stamp !== stamp) this.held = { stamp, list: readDir(this.userDir, this.codeIds) };
    return this.held.list;
  }

  get(id: string): ServiceDefinition | undefined { return this.list().find((s) => s.id === id); }

  isUser(id: string): boolean { return !this.builtIn.some((s) => s.id === id) && this.get(id) !== undefined; }

  saveUser(def: ServiceDefinition): void {
    if (!this.userDir) throw new HttpError('This install has nowhere to keep imported services.', 409);
    if (this.builtIn.some((s) => s.id === def.id)) throw new HttpError(`"${def.id}" is a built-in service; choose another id.`, 409);
    fs.mkdirSync(this.userDir, { recursive: true });
    writeAtomic(path.join(this.userDir, `${def.id}.json`), JSON.stringify(def, null, 2));
    this.held = null;
  }

  removeUser(id: string): void {
    if (!this.userDir || !this.isUser(id)) throw new HttpError('Only a service you imported can be removed.', 404);
    fs.rmSync(path.join(this.userDir, `${id}.json`), { force: true });
    this.held = null;
  }
}
