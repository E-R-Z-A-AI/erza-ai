import path from 'node:path';
import { CS_TYPES, type CsFacts, csFacts, csLinks, projectReferences } from './csharp.ts';
import { FileSet, type ImportLinks } from './files.ts';
import { PY_TYPES, type PyImport, pyImports, pyLinks } from './python.ts';
import { type TsConfig, tsConfig, tsLinks, tsSpecifiers, TS_TYPES } from './typescript.ts';

// Static imports, read without a parser or a model: facts per file while the map reads the index, links once all are in.
export class ImportCollector {
  private readonly ts = new Map<string, string[]>();
  private readonly tsConfigs: TsConfig[] = [];
  private readonly cs = new Map<string, CsFacts>();
  private readonly csproj = new Map<string, string[]>();
  private readonly py = new Map<string, PyImport[]>();

  add(file: string, type: string, text: string): void {
    if (TS_TYPES.has(type)) this.ts.set(file, tsSpecifiers(text));
    else if (path.posix.basename(file).toLowerCase() === 'tsconfig.json') { const c = tsConfig(file, text); if (c) this.tsConfigs.push(c); }
    else if (type === 'csproj') this.csproj.set(file, projectReferences(text));
    else if (CS_TYPES.has(type)) this.cs.set(file, csFacts(text));
    else if (PY_TYPES.has(type)) this.py.set(file, pyImports(text));
  }

  links(paths: Iterable<string>): ImportLinks {
    const files = new FileSet(paths);
    const parts = [tsLinks(this.ts, this.tsConfigs, files), csLinks(this.cs, this.csproj, files), pyLinks(this.py, files)];
    const seen = new Set<string>();
    const edges = parts.flatMap((p) => p.edges).filter((e) => !seen.has(`${e.from}\0${e.to}`) && seen.add(`${e.from}\0${e.to}`));
    return { edges, unresolved: parts.reduce((n, p) => n + p.unresolved, 0) };
  }
}
