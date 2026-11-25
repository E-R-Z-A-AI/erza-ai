import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The boundaries the code is organised by, checked on every test run so they stay true as features are added.
const ROOT = path.resolve(import.meta.dirname, '../..');
const SIDES = [path.join(ROOT, 'server/src'), path.join(ROOT, 'web/src')];

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? files(full) : /\.tsx?$/.test(e.name) ? [full] : [];
  });
}

function imports(file: string): string[] {
  const text = fs.readFileSync(file, 'utf8');
  return [...text.matchAll(/(?:from|import)\s+'(\.[^']+)'/g)].map((m) => path.resolve(path.dirname(file), m[1]));
}

const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join('/');
// "server/src/features/sessions/x.ts" -> "server:sessions"
function featureOf(p: string): string | null {
  const m = /^(server|web)\/src\/features\/([^/]+)\//.exec(rel(p));
  return m ? `${m[1]}:${m[2]}` : null;
}

const all = SIDES.flatMap(files);
const edges = all.flatMap((from) => imports(from).map((to) => ({ from, to })));

describe('architecture boundaries', () => {
  it('a feature reaches another feature only through its index', () => {
    const violations = edges.filter(({ from, to }) => {
      const a = featureOf(from);
      const b = featureOf(to);
      return a && b && a !== b && path.basename(to) !== 'index.ts';
    }).map(({ from, to }) => `${rel(from)} -> ${rel(to)}`);
    expect(violations).toEqual([]);
  });

  it('code outside the features, the composition roots included, reaches a feature only through its index', () => {
    const violations = edges.filter(({ from, to }) => !featureOf(from) && featureOf(to) && path.basename(to) !== 'index.ts')
      .map(({ from, to }) => `${rel(from)} -> ${rel(to)}`);
    expect(violations).toEqual([]);
  });

  it('features do not depend on each other in a cycle', () => {
    const graph = new Map<string, Set<string>>();
    for (const { from, to } of edges) {
      const a = featureOf(from);
      const b = featureOf(to);
      if (a && b && a !== b) graph.set(a, (graph.get(a) ?? new Set()).add(b));
    }
    const cycles: string[] = [];
    const visit = (node: string, trail: string[]) => {
      if (trail.includes(node)) { cycles.push([...trail.slice(trail.indexOf(node)), node].join(' -> ')); return; }
      for (const next of graph.get(node) ?? []) visit(next, [...trail, node]);
    };
    for (const node of graph.keys()) visit(node, []);
    expect(cycles).toEqual([]);
  });

  it('shared code and contracts depend on no feature and no composition root', () => {
    const shared = edges.filter(({ from }) => /^(server|web)\/src\/shared\//.test(rel(from)));
    expect(shared.filter(({ to }) => /\/(features|app)\/|\/app\.ts$|\/main\.ts$/.test(rel(to))).map(({ from, to }) => `${rel(from)} -> ${rel(to)}`)).toEqual([]);
    const dir = path.join(ROOT, 'contracts');
    const contracts = files(dir).flatMap((f) => imports(f)).filter((to) => path.dirname(to) !== dir);
    expect(contracts).toEqual([]);
  });

  it('the CLI and the MCP servers reach a feature only through its index or a declared light entry', () => {
    // local.ts: what the CLI runs while the bridge is stopped; contract.ts: types and constants with no server code behind them.
    const LIGHT = new Set(['index.ts', 'local.ts', 'contract.ts']);
    const clients = [path.join(ROOT, 'cli'), path.join(ROOT, 'mcp-server')].flatMap(files);
    const violations = clients.flatMap((from) => imports(from).filter((to) => featureOf(to) && !LIGHT.has(path.basename(to))).map((to) => `${rel(from)} -> ${rel(to)}`));
    expect(violations).toEqual([]);
  });

  it('features never import the web app shell or the bridge composition root', () => {
    const upward = edges.filter(({ from, to }) => featureOf(from) && /^web\/src\/app\/|^server\/src\/(app|main)\.ts$/.test(rel(to)));
    expect(upward.map(({ from, to }) => `${rel(from)} -> ${rel(to)}`)).toEqual([]);
  });

  it('runtime names stay inside their adapters: the session manager and the web app know no provider by id', () => {
    const generic = all.filter((f) => /^web\/src\/|^server\/src\/features\/sessions\/(?!providers\/(claude|codex|codex-app-server|index)\.ts)/.test(rel(f)));
    const named = generic.filter((f) => /['"](claude|codex)['"]/.test(fs.readFileSync(f, 'utf8'))).map(rel);
    expect(named).toEqual([]);
  });
});
