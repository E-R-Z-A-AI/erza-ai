import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProjectFileAccess } from '../../server/src/features/files/project-files.ts';
import { isProtected } from '../../server/src/features/sessions/index.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import { nodeInfo } from '../../server/src/features/workflows/registry.ts';
import { tempDir } from '../support/fixture.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const ME = { kind: 'personal' as const, id: 'me' };
const CLIENT = { kind: 'client' as const, id: 'acme' };
const LIMITS = { maxBytes: 1_000, writeDir: 'erza-output', protectedDirs: ['.git', '.agents', '.claude', 'node_modules'] };
// The person's own ACC_PROTECTED_PATHS entry.
const PROTECTED = ['private-notes/'];

function world() {
  const root = tempDir('proj');
  const outside = tempDir('outside');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside');
  for (const [rel, text] of [['docs/brief.md', '# brief'], ['private-notes/plan.md', 'mine'], ['.env', 'KEY=1'], ['keys/id_rsa', 'k'], ['.git/hooks/pre-commit', 'x'], ['.agents/x.md', 'x'], ['docs/big.txt', 'x'.repeat(2_000)]]) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  fs.mkdirSync(path.join(root, 'erza-output'), { recursive: true });
  fs.symlinkSync(outside, path.join(root, 'docs', 'linked'), 'junction');
  fs.symlinkSync(outside, path.join(root, 'erza-output', 'linked'), 'junction');
  const store = memoryFileStore();
  const files = new ProjectFileAccess({ store, projects: { get: (id) => (id === 'p' ? { path: root, kind: 'general' } : undefined) }, limits: LIMITS, protects: (r, f) => isProtected(f, r, PROTECTED) });
  const report = store.add(ME, 'report.md', '# report');
  return { root, outside, store, files, report };
}

const listed = (dir: string) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

describe('project files for workflows', () => {
  it('reads a project file into the store as a snapshot', async () => {
    const { files, store } = world();
    const ref = await files.read({ scope: ME, projectId: 'p', folder: 'docs', name: 'brief.md' }, 'run', 'node');
    expect(ref).toMatchObject({ name: 'brief.md', mime: 'text/markdown' });
    expect(store.files.get(ref.fileId)?.origin).toEqual({ source: 'step', runId: 'run', nodeId: 'node' });
  });

  it('refuses every way out: traversal, absolute and drive paths, NUL, links, credentials, protected folders, folders and oversized files (AC-16)', async () => {
    const { files, root, report, outside } = world();
    const before = listed(root);
    const tries: [string, string][] = [
      ['docs', '../.env'], ['docs', '..'], ['/etc', 'passwd'], ['C:\\Windows', 'win.ini'], ['docs', 'a\0b'], ['docs/linked', 'secret.txt'], ['.', '.env'], ['keys', 'id_rsa'],
      ['.git/hooks', 'pre-commit'], ['.agents', 'x.md'], ['private-notes', 'plan.md'], ['.', 'docs'], ['docs', 'big.txt'], ['..', 'x'],
    ];
    for (const [folder, name] of tries) await expect(files.read({ scope: ME, projectId: 'p', folder, name }, 'r', 'n'), `${folder}/${name}`).rejects.toThrow();
    for (const [folder, name] of [...tries.filter(([, n]) => n !== 'big.txt'), ['erza-output/linked', 'new.txt'], ['erza-output/linked/deeper', 'new.txt']]) {
      await expect(files.write({ scope: ME, projectId: 'p', folder, name, file: report, overwrite: true, allowOutsideOutput: true }), `${folder}/${name}`).rejects.toThrow();
    }
    expect(listed(root)).toEqual(before);
    expect(fs.readdirSync(outside)).toEqual(['secret.txt']);
  });

  it('an unattended run never creates an agent-config file at the root; an attended run may', async () => {
    const { files, root, report } = world();
    for (const name of ['.mcp.json', 'AGENTS.md', 'CLAUDE.md']) {
      await expect(files.write({ scope: ME, projectId: 'p', folder: '.', name, file: report, overwrite: false, allowOutsideOutput: true }), name).rejects.toThrow('unattended run does not create');
    }
    await expect(files.write({ scope: ME, projectId: 'p', folder: '.codex', name: 'config.toml', file: report, overwrite: false, allowOutsideOutput: true })).rejects.toThrow('unattended');
    expect(fs.existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);
    expect(await files.write({ scope: ME, projectId: 'p', folder: '.', name: 'CLAUDE.md', file: report, overwrite: false, allowOutsideOutput: true, attended: true })).toEqual({ path: 'CLAUDE.md', bytes: 8 });
    expect(await files.write({ scope: ME, projectId: 'p', folder: '.', name: 'notes.md', file: report, overwrite: false, allowOutsideOutput: true })).toEqual({ path: 'notes.md', bytes: 8 });
  });

  it('writes inside erza-output, never replaces without overwrite, and overwrite is risky (AC-17)', async () => {
    const { files, root, report } = world();
    expect(await files.write({ scope: ME, projectId: 'p', folder: 'erza-output', name: 'r.md', file: report, overwrite: false })).toEqual({ path: 'erza-output/r.md', bytes: 8 });
    await expect(files.write({ scope: ME, projectId: 'p', folder: 'erza-output', name: 'r.md', file: report, overwrite: false })).rejects.toThrow('already exists');
    await expect(files.write({ scope: ME, projectId: 'p', folder: 'docs', name: 'r.md', file: report, overwrite: false })).rejects.toThrow('erza-output');
    fs.writeFileSync(path.join(root, 'erza-output', 'r.md'), 'old');
    await files.write({ scope: ME, projectId: 'p', folder: 'erza-output', name: 'r.md', file: report, overwrite: true });
    expect(fs.readFileSync(path.join(root, 'erza-output', 'r.md'), 'utf8')).toBe('# report');
    const write = ALL_MODULES.find((m) => m.spec.type === 'file.write')!;
    expect(write.traits.riskFor?.({ overwrite: true })).toBe('delete');
    expect(write.traits.riskFor?.({ overwrite: false })).toBeNull();
  });

  it('a client-scope run is refused, and an unknown project too (AC-18)', async () => {
    const { files, store } = world();
    const theirs = store.add(CLIENT, 'r.md', '# r');
    await expect(files.read({ scope: CLIENT, projectId: 'p', folder: 'docs', name: 'brief.md' }, 'r', 'n')).rejects.toThrow('not a client');
    await expect(files.write({ scope: CLIENT, projectId: 'p', folder: 'erza-output', name: 'x.md', file: theirs, overwrite: false })).rejects.toThrow('not a client');
    await expect(files.read({ scope: ME, projectId: 'nope', folder: 'docs', name: 'brief.md' }, 'r', 'n')).rejects.toThrow('no project');
  });

  it('the palette leaves the file steps out while files are off', () => {
    expect(nodeInfo(false).filter((n) => n.type.startsWith('file.'))).toEqual([]);
    expect(nodeInfo(true).filter((n) => n.type.startsWith('file.')).map((n) => n.type).sort()).toEqual(['file.convert', 'file.extract', 'file.read', 'file.write']);
    expect(nodeInfo(false).some((n) => n.type === 'http.request')).toBe(true);
  });

  it('file steps that bring text in are marked untrusted and none is exportable (AC-31)', () => {
    const traits = Object.fromEntries(ALL_MODULES.filter((m) => m.spec.type.startsWith('file.')).map((m) => [m.spec.type, m.traits]));
    expect(Object.keys(traits).sort()).toEqual(['file.convert', 'file.extract', 'file.read', 'file.write']);
    for (const t of ['file.extract', 'file.convert', 'file.read']) expect(traits[t].untrusted).toBe(true);
    for (const t of Object.values(traits)) { expect(t.exportable).toBe(false); expect(t.needs).toContain('files'); }
  });
});
