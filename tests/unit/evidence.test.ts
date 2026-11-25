import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EvidenceCommand, EvidenceFile, SessionEvent, VerificationRun } from '../../contracts/api.ts';
import { checkedAfterEdit, isCheck, ranNoCheck } from '../../server/src/features/evidence/checked.ts';
import { runChecks, watched } from '../../server/src/features/evidence/checks.ts';
import { shellCommands } from '../../server/src/features/evidence/commands.ts';
import { readWorkingDiff } from '../../server/src/features/evidence/diff.ts';
import { mapClaudeMessage } from '../../server/src/features/sessions/providers/claude.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';

const config = loadConfig({ ACC_DATA_DIR: tempDir('evidence-data') });
const put = (root: string, file: string, text: string | Buffer) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };

describe('reading the working diff', () => {
  it('counts added and removed lines per hunk and tracks the line numbers of what was added', async () => {
    const root = plainRepo('diff');
    put(root, 'a.txt', 'one\ntwo\nthree\nfour\nfive\nsix\n');
    git(root, 'add', '-A'); git(root, 'commit', '-qm', 'a');
    put(root, 'a.txt', 'one\nTWO\nthree\nfour\nfive\nsix\nseven\neight\n');
    const diff = (await readWorkingDiff(config, root, ['a.txt']))!;
    expect(diff.stats.get('a.txt')).toEqual({ added: 3, removed: 1 });
    expect(diff.added).toEqual([{ path: 'a.txt', line: 2, text: 'TWO' }, { path: 'a.txt', line: 7, text: 'seven' }, { path: 'a.txt', line: 8, text: 'eight' }]);
    expect(diff.untracked.size).toBe(0);
  });

  it('counts an added line that starts with ++ as an addition, not as a file header', async () => {
    const root = plainRepo('diff');
    put(root, 'b.txt', 'keep\n');
    git(root, 'add', '-A'); git(root, 'commit', '-qm', 'b');
    put(root, 'b.txt', 'keep\n++ b/evil\n-- gone\n');
    const diff = (await readWorkingDiff(config, root, ['b.txt']))!;
    expect(diff.stats.get('b.txt')).toEqual({ added: 2, removed: 0 });
    expect(diff.added.map((l) => l.text)).toEqual(['++ b/evil', '-- gone']);
  });

  it('reads an untracked text file as all added lines, and skips a binary one', async () => {
    const root = plainRepo('diff');
    put(root, 'new.txt', 'x\ny\nz\n');
    put(root, 'new.bin', Buffer.from([0, 1, 2, 0, 255]));
    const diff = (await readWorkingDiff(config, root, ['new.txt', 'new.bin']))!;
    expect([...diff.untracked].sort()).toEqual(['new.bin', 'new.txt']);
    expect(diff.stats.get('new.txt')).toEqual({ added: 3, removed: 0 });
    expect(diff.added.map((l) => `${l.path}:${l.line}`)).toEqual(['new.txt:1', 'new.txt:2', 'new.txt:3']);
    expect(diff.stats.has('new.bin')).toBe(false);
  });

  it('reports a changed binary file as changed without line counts, and does not misread its neighbours', async () => {
    const root = plainRepo('diff');
    put(root, 'img.bin', Buffer.from([0, 1, 2, 3]));
    put(root, 'c.txt', 'c\n');
    git(root, 'add', '-A'); git(root, 'commit', '-qm', 'c');
    put(root, 'img.bin', Buffer.from([0, 9, 9, 9, 9]));
    put(root, 'c.txt', 'c\nd\n');
    const diff = (await readWorkingDiff(config, root, ['img.bin', 'c.txt']))!;
    expect(diff.stats.get('c.txt')).toEqual({ added: 1, removed: 0 });
    expect(diff.stats.get('img.bin')).toBeUndefined();
    expect(diff.binary.has('img.bin')).toBe(true);
    expect(diff.added).toEqual([{ path: 'c.txt', line: 2, text: 'd' }]);
  });

  it('is null outside a repository and an empty diff when no file is asked about', async () => {
    expect(await readWorkingDiff(config, tempDir('norepo'), ['a.txt'])).toBeNull();
    expect((await readWorkingDiff(config, tempDir('norepo'), []))!.added).toEqual([]);
  });
});

const file = (p: string, added = 0, removed = 0): EvidenceFile => ({ path: p, bytes: 1, state: 'modified', added, removed });
const input = (over: Partial<Parameters<typeof runChecks>[0]> = {}) => ({ files: [file('a.txt')], commands: [], diff: { stats: new Map(), untracked: new Set<string>(), binary: new Set<string>(), added: [], truncated: false }, watchPatterns: config.evidenceWatchPatterns, diffLimitLines: 10, shown: 3, ...over });
const verdict = (checks: ReturnType<typeof runChecks>, id: string) => checks.find((c) => c.id === id)!;

describe('secret detection', () => {
  const secret = 'AKIAIOSFODNN7EXAMPLE';
  it('reports file and line only, never the value', () => {
    const checks = runChecks(input({ diff: { stats: new Map(), untracked: new Set(), binary: new Set(), truncated: false, added: [{ path: 'src/k.ts', line: 12, text: `const key = '${secret}';` }, { path: 'src/ok.ts', line: 1, text: 'const x = 1' }] } }));
    const c = verdict(checks, 'secrets');
    expect(c.verdict).toBe('block');
    expect(c.reason).toContain('src/k.ts:12');
    expect(c.reason).not.toContain(secret);
    expect(c.reason).not.toContain('src/ok.ts');
  });

  it('detects a PRIVATE KEY header that sits alone on one added line', () => {
    const c = verdict(runChecks(input({ diff: { stats: new Map(), untracked: new Set(), binary: new Set(), truncated: false, added: [{ path: 'id_rsa', line: 1, text: '-----BEGIN OPENSSH PRIVATE KEY-----' }] } })), 'secrets');
    expect(c).toMatchObject({ verdict: 'block' });
    expect(c.reason).toContain('id_rsa:1');
  });

  it('passes clean lines, warns on a truncated diff and when there is no repository', () => {
    expect(verdict(runChecks(input()), 'secrets').verdict).toBe('pass');
    expect(verdict(runChecks(input({ diff: { stats: new Map(), untracked: new Set(), binary: new Set(), added: [], truncated: true } })), 'secrets').verdict).toBe('warn');
    expect(verdict(runChecks(input({ diff: null })), 'secrets').verdict).toBe('warn');
  });

  it('lists the first few hits and counts the rest', () => {
    const added = [1, 2, 3, 4, 5].map((line) => ({ path: 'k.env', line, text: `k=${secret}` }));
    const c = verdict(runChecks(input({ diff: { stats: new Map(), untracked: new Set(), binary: new Set(), truncated: false, added } })), 'secrets');
    expect(c.reason).toContain('k.env:1, k.env:2, k.env:3 and 2 more');
  });
});

describe('watched files', () => {
  it('matches build configuration and lockfiles at the root or nested, and nothing else', () => {
    const hits = watched(['tsconfig.json', 'tsconfig.build.json', 'packages/web/vite.config.ts', 'vite.config.mjs', '.github/workflows/ci.yml', 'services/api/package-lock.json', 'package-lock.json', 'Dockerfile', 'src/tsconfig-notes.md', 'src/vite.ts', '.github/other/ci.yml', 'docs/package-lock.json.bak'], config.evidenceWatchPatterns);
    expect(hits).toEqual(['tsconfig.json', 'tsconfig.build.json', 'packages/web/vite.config.ts', 'vite.config.mjs', '.github/workflows/ci.yml', 'services/api/package-lock.json', 'package-lock.json', 'Dockerfile']);
  });

  it('warns in the check when one was edited', () => {
    expect(verdict(runChecks(input({ files: [file('web/vite.config.ts')] })), 'config')).toMatchObject({ verdict: 'warn' });
    expect(verdict(runChecks(input()), 'config').verdict).toBe('pass');
  });
});

describe('size and files checks', () => {
  it('warns over the threshold and passes at it', () => {
    expect(verdict(runChecks(input({ files: [file('a', 6, 4)] })), 'size').verdict).toBe('pass');
    expect(verdict(runChecks(input({ files: [file('a', 6, 5)] })), 'size')).toMatchObject({ verdict: 'warn', reason: '11 lines changed, over the limit of 10.' });
  });
  it('warns when the session left no file in the project', () => {
    expect(verdict(runChecks(input({ files: [] })), 'files').verdict).toBe('warn');
  });
});

const tool = (seq: number, body: Record<string, unknown>) => ({ seq, at: 'a', turn: 1, kind: 'tool', ...body }) as unknown as SessionEvent;

describe('commands the session ran', () => {
  it('pairs a result with its call, marking failed and done, and leaves an unanswered call running', () => {
    const out = shellCommands([
      tool(1, { phase: 'call', toolId: 'a', name: 'Bash', summary: 'npm test' }),
      tool(2, { phase: 'call', toolId: 'b', name: 'PowerShell', summary: 'git status' }),
      tool(3, { phase: 'result', toolId: 'a', name: 'Bash', summary: '', isError: true }),
      tool(4, { phase: 'result', toolId: 'b', name: 'PowerShell', summary: '' }),
      tool(5, { phase: 'call', toolId: 'c', name: 'Bash', summary: 'sleep 9' }),
      tool(6, { phase: 'call', toolId: 'd', name: 'Write', summary: 'f.txt' }),
      tool(7, { phase: 'result', toolId: 'd', name: 'Write', summary: 'f.txt', isError: true }),
    ]);
    expect(out).toEqual([{ command: 'npm test', state: 'failed' }, { command: 'git status', state: 'done' }, { command: 'sleep 9', state: 'running' }] satisfies EvidenceCommand[]);
  });

  it('keeps a result that arrives without a call, and does not pair across turns', () => {
    const out = shellCommands([
      tool(1, { phase: 'result', toolId: 'x', name: 'command', summary: 'ls', isError: false }),
      { ...tool(2, { phase: 'call', toolId: 'same', name: 'Bash', summary: 'one' }), turn: 1 },
      { ...tool(3, { phase: 'result', toolId: 'same', name: 'Bash', summary: '', isError: true }), turn: 2 },
    ]);
    expect(out[0]).toEqual({ command: 'ls', state: 'done' });
    expect(out[1]).toEqual({ command: 'one', state: 'running' });
  });

  it('redacts secrets in a command', () => {
    const [c] = shellCommands([tool(1, { phase: 'call', toolId: 'a', name: 'Bash', summary: 'curl -H "x: AKIAIOSFODNN7EXAMPLE" host' })]);
    expect(c.command).not.toContain('AKIAIOSFODNN7EXAMPLE');
  });

  it('blocks when the last command failed, warns when an earlier one did, and passes otherwise', () => {
    const c = (...states: EvidenceCommand['state'][]) => verdict(runChecks(input({ commands: states.map((state) => ({ command: 'x', state })) })), 'commands');
    expect(c('done', 'failed').verdict).toBe('block');
    expect(c('failed', 'done')).toMatchObject({ verdict: 'warn', reason: '1 of 2 commands failed; the last one did not.' });
    expect(c('done').verdict).toBe('pass');
    expect(c().reason).toBe('The session ran no command.');
  });
});

describe('a check after the last change', () => {
  let seq = 0;
  const at = (minute: number) => `2026-11-11T10:${String(minute).padStart(2, '0')}:00.000Z`;
  const tool = (name: string, summary: string, o: { paths?: string[]; isError?: boolean; minute?: number } = {}): SessionEvent[] => {
    const toolId = `t${seq++}`;
    const base = { turn: 1, at: at(o.minute ?? seq % 60), toolId, name, summary };
    return [{ ...base, seq: seq++, kind: 'tool', phase: 'call', ...(o.paths ? { paths: o.paths } : {}) }, { ...base, seq: seq++, kind: 'tool', phase: 'result', isError: o.isError }] as SessionEvent[];
  };
  const edit = (file: string, minute?: number) => tool('Edit', file, { paths: [file], minute });
  const run = (command: string, isError = false) => tool('Bash', command, { isError });
  const check = (events: SessionEvent[][], verification: VerificationRun | null = null, extra: string[] = []) => checkedAfterEdit(events.flat(), { extra, verification });

  it('passes when a check ran after the last edit, naming it', () => {
    expect(check([edit('src/a.ts'), run('npm test')])).toEqual({ id: 'checked', verdict: 'pass', reason: 'Existing checks passed after the last change: npm test' });
  });

  it('warns when the only check ran before the edit, or none ran', () => {
    expect(check([run('npm test'), edit('src/a.ts'), edit('src/b.ts')])).toMatchObject({ verdict: 'warn', reason: '2 files changed after the last check.' });
    expect(check([edit('src/a.ts'), edit('src/b.ts'), edit('src/c.ts')])).toMatchObject({ verdict: 'warn', reason: 'Changed 3 files and ran no test, build or lint.' });
    expect(check([edit('src/a.ts'), run('git status')])).toMatchObject({ verdict: 'warn', reason: 'Changed 1 file and ran no test, build or lint.' });
  });

  it('counts only what changed after the last check', () => {
    expect(check([edit('src/a.ts'), edit('src/b.ts'), run('npx vitest run'), edit('src/c.ts')])).toMatchObject({ verdict: 'warn', reason: '1 file changed after the last check.' });
  });

  it('leaves a failed check to the failed-command line', () => {
    expect(check([edit('src/a.ts'), run('npm test', true)])).toBeNull();
  });

  it('says nothing when no code changed', () => {
    expect(check([run('npm test')])).toBeNull();
    expect(check([edit('README.md'), edit('docs/shot.PNG')])).toBeNull();
    expect(check([edit('src/a.ts'), run('npm test'), edit('CHANGELOG.md')])).toMatchObject({ verdict: 'pass' });
    expect(check([tool('Edit', 'x', { paths: ['src/a.ts'], isError: true })])).toBeNull();
  });

  it('stays silent when the kit verified this change, and speaks when its run is stale or older than the edit', () => {
    const kit = (evidence: VerificationRun['evidence'], minute: number): VerificationRun => ({ started: at(minute), head: null, passed: true, evidence, results: [], skipped: [] });
    expect(check([edit('src/a.ts', 5)], kit('fresh', 6))).toBeNull();
    expect(check([edit('src/a.ts', 5)], kit('stale', 6))).toMatchObject({ verdict: 'warn' });
    expect(check([edit('src/a.ts', 5)], kit('fresh', 4))).toMatchObject({ verdict: 'warn' });
  });

  it('counts a Codex file change, which reports only its result', () => {
    const events = [{ seq: 1, at: at(1), turn: 1, kind: 'tool', phase: 'result', toolId: 'c1', name: 'file change', summary: 'update src/a.ts', paths: ['src/a.ts'] }] as SessionEvent[];
    expect(checkedAfterEdit(events, { extra: [], verification: null })).toMatchObject({ verdict: 'warn' });
  });

  it('knows checks by their Windows and POSIX spellings, in a chain, and a project\'s own', () => {
    for (const c of ['npm test', 'npm run build && npm test', 'npm.cmd run typecheck', 'pnpm lint', 'yarn run check', 'bun test', 'npx tsc -p server/tsconfig.json', String.raw`.\node_modules\.bin\vitest.cmd run`,
      'node_modules/.bin/jest --ci', 'CI=1 npm test', 'cd web; npm run build', 'npx playwright test', 'python -m pytest -q', 'py -m mypy src', 'uv run ruff check .', 'go test ./...', 'cargo clippy',
      'dotnet build', './gradlew test', 'gradlew.bat build', 'mvn verify', 'make check', 'eslint .', String.raw`& .\.agents\workflow.ps1 verify`,
      'pwsh -NoProfile -File .agents/workflow.ps1 verify', String.raw`powershell -ExecutionPolicy Bypass -File "C:\repo\.agents\workflow.ps1" verify`]) expect(isCheck(c, []), c).toBe(true);
    for (const c of ['echo "npm test"', 'git commit -m "fix; npm test"', 'git commit -m \'wip && npm test\'', 'grep -r test src', 'npm install', 'npm run testing', 'cat test.txt', 'node scripts/test-data.ts', 'npm run dev'])
      expect(isCheck(c, []), c).toBe(false);
    expect(isCheck('./ci.sh --fast', ['./ci.sh'])).toBe(true);
    expect(isCheck('just test', ['just test'])).toBe(true);
    expect(isCheck('just testing', ['just test'])).toBe(false);
  });

  it('judges Claude sessions from what the Claude adapter really emits, whose results carry no tool name', () => {
    let n = 0;
    const claude = (...messages: unknown[]) => messages.flatMap((m) => mapClaudeMessage(m, { summaryChars: 400, outputChars: 400 })).map((b) => ({ ...b, seq: n, turn: 1, at: at(n++) })) as SessionEvent[];
    const use = (id: string, name: string, input: unknown) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
    const done = (id: string, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'ok' }] } });
    const edited = claude(use('e1', 'Edit', { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' }), done('e1'));
    expect(edited.at(-1)).toMatchObject({ phase: 'result', name: '' });
    expect(checkedAfterEdit(edited, { extra: [], verification: null })).toMatchObject({ verdict: 'warn', reason: 'Changed 1 file and ran no test, build or lint.' });
    expect(checkedAfterEdit([...edited, ...claude(use('b1', 'Bash', { command: 'npm test' }), done('b1'))], { extra: [], verification: null })).toMatchObject({ verdict: 'pass' });
  });

  it('says a check piped into tail or head ran with its outcome unknown, rather than that no check ran', () => {
    let n = 0;
    const claude = (...messages: unknown[]) => messages.flatMap((m) => mapClaudeMessage(m, { summaryChars: 400, outputChars: 400 })).map((b) => ({ ...b, seq: n, turn: 1, at: at(n++) })) as SessionEvent[];
    const use = (id: string, name: string, input: unknown) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
    const done = (id: string) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'ok' }] } });
    const edited = claude(use('e1', 'Edit', { file_path: 'src/a.py', old_string: 'a', new_string: 'b' }), done('e1'));
    const after = (command: string) => checkedAfterEdit([...edited, ...claude(use('b1', 'Bash', { command }), done('b1'))], { extra: [], verification: null });
    for (const c of ['pwsh -NoProfile -File .claude/scripts/workflow/workflow.ps1 verify -Execute app/x.py 2>&1 | tail -8', 'python -m pytest | Select-Object -Last 20']) {
      expect(after(c), c).toMatchObject({ verdict: 'warn', reason: expect.stringMatching(/^A check ran after the last change, but its output was piped on/) });
      expect(ranNoCheck(after(c)), c).toBe(false);
    }
    for (const c of ['npm test | grep ok', 'npm test | tail -5 || true', 'npm test | tail; echo done']) expect(ranNoCheck(after(c)), c).toBe(true);
  });

  it('counts a check only when its exit status is what the command line reports, it really runs the checks, and it runs in the project', () => {
    for (const c of ['npm test 2>&1 | tail -20', 'npm test || true', 'npm test; echo done', 'npm test -- --help', 'tsc --version', 'eslint --print-config x', 'cd ../other-project && npm test',
      'npm run build:docs', 'cd /elsewhere && npm test', 'npm test && echo ok || true']) expect(isCheck(c, []), c).toBe(false);
    for (const c of ['node --test', 'timeout 300 npm test', 'deno test', 'npm test && echo ok', 'cat x | npm test', 'npm test 2>&1', 'cd web && npm test', 'npm run test:unit'])
      expect(isCheck(c, []), c).toBe(true);
  });

  it('counts an edit made by a shell command as a change', () => {
    expect(check([run("sed -i 's/a/b/' src/a.ts")])).toMatchObject({ verdict: 'warn', reason: 'Changed 1 file and ran no test, build or lint.' });
    expect(check([run('npm test'), run('echo x > src/b.ts')])).toMatchObject({ verdict: 'warn', reason: '1 file changed after the last check.' });
    expect(check([run("sed -i 's/a/b/' src/a.ts && npm test")])).toMatchObject({ verdict: 'pass' });
    expect(check([run('npm test > out.txt')])).toBeNull();
    expect(check([run('npm test 2>&1')])).toBeNull();
  });
});
