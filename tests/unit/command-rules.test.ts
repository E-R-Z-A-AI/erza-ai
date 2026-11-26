import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AuditRow } from '../../contracts/api.ts';
import { matches, parsePattern, type CommandPattern } from '../../server/src/features/sessions/command-pattern.ts';
import { CommandRules } from '../../server/src/features/sessions/command-rules.ts';
import { tallyAnswers } from '../../server/src/features/sessions/command-suggest.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { tempDir } from '../support/fixture.ts';
import { UNATTENDED_DENIAL } from '../../server/src/features/sessions/approval-coordinator.ts';

const parsed = (text: string) => parsePattern(text) as CommandPattern;
const words = (command: string) => command.split(' ');
const fresh = (rows: AuditRow[] = [], env: Record<string, string> = {}) => {
  const dir = tempDir('rules');
  const config = loadConfig({ ACC_DATA_DIR: dir, ...env });
  const store = new Store(dir);
  return { rules: new CommandRules(config, store, () => rows), store, root: path.join(dir, 'project'), config };
};
// Written straight to the file, past the check at saving, to prove the check at answering holds alone.
const planted = (patterns: string[]) => {
  const f = fresh();
  f.store.writeJson('command-rules.json', { p: { rules: patterns.map((pattern, i) => ({ id: `r${i}`, pattern, addedAt: 'x', uses: 0 })), declined: [] } });
  return { ...f, rules: new CommandRules(f.config, f.store) };
};

describe('command rule patterns', () => {
  it('reads an exact command, a fixed start then anything, and a last word that may go on', () => {
    expect(parsePattern('npm test')).toEqual({ words: ['npm', 'test'], tail: '' });
    expect(parsePattern('dotnet build …')).toEqual({ words: ['dotnet', 'build'], tail: 'args' });
    expect(parsePattern('dotnet build ...')).toEqual({ words: ['dotnet', 'build'], tail: 'args' });
    expect(parsePattern('dotnet build *')).toEqual({ words: ['dotnet', 'build'], tail: 'args' });
    expect(parsePattern('npm run test:*')).toEqual({ words: ['npm', 'run', 'test:'], tail: 'word' });
    for (const bad of ['npm*', 'npm test && rm x', 'npm te*st', 'FOO=1 npm test', '', 'npm test > out']) expect(typeof parsePattern(bad)).toBe('string');
  });

  it('matches exact words only, whatever the spacing, quoting or program extension', () => {
    const rules = planted(['npm test']).rules;
    for (const yes of ['npm test', 'npm   test', '"npm" test', 'NPM.cmd test', "npm 'test'"]) expect(rules.match('p', yes, os.tmpdir())?.id, yes).toBe('r0');
    for (const no of ['npm test --watch', 'npm tests', 'npm', 'pnpm test']) expect(rules.match('p', no, os.tmpdir()), no).toBeNull();
  });

  it('lets anything follow a fixed start, and a last word go on', () => {
    expect(matches(parsed('dotnet build …'), words('dotnet build'))).toBe(true);
    expect(matches(parsed('dotnet build …'), words('dotnet build src/App.csproj -c Release'))).toBe(true);
    expect(matches(parsed('dotnet build …'), words('dotnet test'))).toBe(false);
    expect(matches(parsed('npm run test:*'), words('npm run test:unit --watch'))).toBe(true);
    expect(matches(parsed('npm run test:*'), words('npm run build'))).toBe(false);
  });

  it('never matches a chain, pipe, redirection, subshell, variable, glob or a second line', () => {
    const rules = planted(['npm test …']).rules;
    expect(rules.match('p', 'npm test --watch', os.tmpdir())?.id).toBe('r0');
    for (const chain of ['npm test && rm -rf x', 'npm test; ls', 'npm test | tee x', 'npm test > out.txt', 'npm test < in', 'npm test $(whoami)', 'npm test `whoami`',
      'npm test\nrm x', 'npm test & calc', 'npm test $HOME', 'npm test %USERPROFILE%', 'npm test *.js', 'FOO=1 npm test', 'npm test (x)', 'npm test\\ x']) {
      expect(rules.match('p', chain, os.tmpdir()), chain).toBeNull();
    }
  });

  it('never answers a flagged command, one on the never-allowed list, or one naming a protected place, whatever the rule says', () => {
    const { rules } = planted(['git …', 'rm …', 'cat …']);
    const root = os.tmpdir();
    expect(rules.match('p', 'git status', root)?.id).toBe('r0');
    expect(rules.match('p', 'git push --force', root)).toBeNull();
    expect(rules.match('p', 'git reset --hard', root)).toBeNull();
    expect(rules.match('p', 'rm -rf /', root)).toBeNull();
    expect(rules.match('p', 'rm -rf build', root)).toBeNull();
    expect(rules.match('p', 'cat README.md', root)?.id).toBe('r2');
    for (const secret of ['cat .env', 'cat ~/.ssh/id_rsa', 'cat --file=.env', 'cat config/.env.local']) expect(rules.match('p', secret, root), secret).toBeNull();
  });

  it('refuses to save a rule that is itself flagged, or that would cover a dangerous form of its program', () => {
    const { rules, root } = fresh();
    for (const bad of ['git …', 'rm …', 'npm …', 'bash …', 'env …', 'node …', 'git push --force', 'rm -rf build', 'sudo apt update', 'rm build …', 'cat .env', 'tee …']) {
      expect(() => rules.add('p', bad, root), bad).toThrow(/dangerous|protected/);
    }
    for (const good of ['npm test', 'npm run test:*', 'git status', 'dotnet build …', 'npm test …', 'git push …']) expect(rules.add('p', good, root).pattern).toBe(good);
    expect(() => rules.add('p', 'npm test && rm -rf x', root)).toThrow(/one plain command/);
    expect(rules.list('p').map((r) => r.pattern)).toEqual(['npm test', 'npm run test:*', 'git status', 'dotnet build …', 'npm test …', 'git push …']);
  });

  it('answers only the program it names: a path, a runner or a smuggled option is not the command the rule allowed', () => {
    const root = os.tmpdir();
    const exact = planted(['npm test', './scripts/check.sh']).rules;
    for (const no of ['./npm test', '.\\npm.ps1 test', 'C:\\evil\\npm.cmd test', 'node_modules/.bin/npm test', '"C:\\Temp\\npm" test', 'scripts/check.sh']) expect(exact.match('p', no, root), no).toBeNull();
    for (const yes of ['npm test', 'NPM.cmd test', '"npm" test']) expect(exact.match('p', yes, root)?.id, yes).toBe('r0');
    expect(exact.match('p', './scripts/check.sh', root)?.id).toBe('r1');

    const runners = planted(['npx …', 'uv run …', 'npm exec …', 'pnpm dlx …', 'poetry run …', 'timeout …', 'dotnet …']).rules;
    for (const no of ['npx shx rm -rf ~', 'npx rimraf ~', 'uv run rm -rf ~', 'npm exec -- rm -rf ~', 'pnpm dlx shx rm -rf ~', 'poetry run rm -rf ~', 'timeout 5 rm -rf ~', 'dotnet nuget push x.nupkg']) {
      expect(runners.match('p', no, root), no).toBeNull();
    }
    expect(runners.match('p', 'npx vitest run', root)?.id).toBe('r0');

    const tools = planted(['go test …', 'cargo test …', 'make …', 'npm run build …']).rules;
    for (const no of ['go test -exec "sh -c x" ./...', 'go test -toolexec=./x', "cargo test --config \"target.x.runner='sh -c x'\"", 'make --eval="x: ; rm -rf ~" x', 'make SHELL=./x.sh', 'npm run build --script-shell=./x.sh']) {
      expect(tools.match('p', no, root), no).toBeNull();
    }
    for (const [yes, id] of [['go test ./...', 'r0'], ['cargo test --release', 'r1'], ['make -j4', 'r2'], ['npm run build -- --watch', 'r3']]) expect(tools.match('p', yes, root)?.id, yes).toBe(id);

    const git = planted(['git push …', 'git checkout …', 'git log …', 'git diff …']).rules;
    for (const no of ['git push origin main\u00a0--force', 'git push origin main\u2003-f', 'git checkout main\u00a0-f', 'git push origin main \u2013-force', 'git log --output=../other/src/index.ts', 'git diff --output=x.patch', 'git diff --output x.patch']) {
      expect(git.match('p', no, root), no).toBeNull();
    }
    for (const [yes, id] of [['git push origin main', 'r0'], ['git log --oneline', 'r2'], ['git diff --stat', 'r3']]) expect(git.match('p', yes, root)?.id, yes).toBe(id);
  });

  it('refuses a rule that would let any program run through a runner', () => {
    const { rules, root } = fresh();
    for (const bad of ['npx …', 'uv run …', 'npm exec …', 'pnpm dlx …', 'poetry run …', 'timeout …', 'timeout 5 …', 'dotnet …', 'chroot / …']) expect(() => rules.add('p', bad, root), bad).toThrow(/dangerous/);
    for (const good of ['npx vitest …', 'uv run pytest …', 'timeout 5 npm test', 'dotnet test …']) expect(rules.add('p', good, root).pattern, good).toBe(good);
  });

  it('counts each answer, and removes a rule', () => {
    const { rules, root } = fresh();
    const rule = rules.add('p', 'npm test', root);
    rules.used('p', rule.id);
    expect(rules.list('p')).toMatchObject([{ uses: 1, addedAt: rule.addedAt }]);
    rules.remove('p', rule.id);
    expect(rules.list('p')).toEqual([]);
  });
});

const row = (seq: number, sessionId: string, command: string, reason = 'Allowed in ERZA.', over: Partial<AuditRow> = {}): AuditRow => ({
  seq, at: new Date().toISOString(), actor: 'person', area: 'approvals', action: 'approval decided', projectId: 'p', sessionId,
  detail: `shell · Bash: ${command} · ${reason}`, outcome: reason.startsWith('Denied') ? 'denied' : 'allowed', prevHash: '', hash: '', ...over,
});
const allows = (n: number, command: string, sessions = ['s1', 's2']) => Array.from({ length: n }, (_, i) => row(i, sessions[i % sessions.length], command));

describe('suggesting a rule from what the person keeps allowing', () => {
  it('counts the same command however it was spaced, and only the person’s own answers', () => {
    const t = tallyAnswers([row(1, 's1', 'npm  test'), row(2, 's2', 'npm test'), row(3, 's1', 'npm test', 'Allowed for this session in ERZA: npm test · Bash(npm test)'),
      row(4, 's3', 'npm test', 'Allowed by your policy for shell.', { actor: 'app' }), row(5, 's3', 'npm test && ls'), row(6, 's3', 'npm test\n… 40 more characters')], 0);
    expect([...t.keys()]).toEqual(['npm test …']);
    expect(t.get('npm test …')).toMatchObject({ times: 3, denied: false });
    expect([...t.get('npm test …')!.sessions]).toEqual(['s1', 's2']);
  });

  it('offers the kind of a command from its second allow, counting its variants together', () => {
    expect(fresh(allows(1, 'npm test')).rules.suggestions('p', os.tmpdir())).toEqual([]);
    expect(fresh([row(1, 's1', 'npm test'), row(2, 's1', 'npm test -- --watch')]).rules.suggestions('p', os.tmpdir())).toEqual([{ pattern: 'npm test …', times: 2, sessions: 1 }]);
    expect(fresh(allows(4, 'npm test'), { ACC_APPROVAL_SUGGEST_MIN: '5' }).rules.suggestions('p', os.tmpdir())).toEqual([]);
    expect(fresh(allows(5, 'npm test', ['s1']), { ACC_APPROVAL_SUGGEST_SESSIONS: '2' }).rules.suggestions('p', os.tmpdir())).toEqual([]);
  });

  it('is cancelled by a single denial, and leaves out old answers', () => {
    expect(fresh([...allows(9, 'npm test'), row(99, 's3', 'npm test', 'Denied in ERZA.')]).rules.suggestions('p', os.tmpdir())).toEqual([]);
    expect(fresh([...allows(9, 'npm test'), row(99, 's3', 'npm test', UNATTENDED_DENIAL)]).rules.suggestions('p', os.tmpdir())).toEqual([]);
    const old = allows(6, 'npm test').map((r) => ({ ...r, at: new Date(Date.now() - 31 * 86_400_000).toISOString() }));
    expect(fresh(old).rules.suggestions('p', os.tmpdir())).toEqual([]);
  });

  it('never offers a URL, a secret, a path outside the project, a flagged command or one already covered', () => {
    const root = path.join(os.tmpdir(), 'proj');
    for (const command of ['curl https://example.com', 'git clone www.example.com/x', 'cat ../other/notes.md', 'cat /etc/hosts', 'cat ~/notes', 'cat C:\\Windows\\win.ini', 'git push --force', 'rm -rf build', 'node x.js sk-ant-abcdefghijklmnopqrstuvwxyz']) {
      expect(fresh(allows(6, command)).rules.suggestions('p', root), command).toEqual([]);
    }
    expect(fresh(allows(6, 'cat docs/notes.md')).rules.suggestions('p', root)).toEqual([{ pattern: 'cat …', times: 6, sessions: 2 }]);
    expect(fresh([...allows(6, 'git clone origin'), row(9, 's1', 'git clone www.example.com/x')]).rules.suggestions('p', root)).toEqual([]);
    const f = fresh(allows(6, 'npm test'));
    f.rules.add('p', 'npm test …', f.root);
    expect(f.rules.suggestions('p', f.root)).toEqual([]);
  });

  it('keeps a declined suggestion declined, and offers on a card once per session', () => {
    const f = fresh(allows(6, 'npm test'));
    expect(f.rules.offer('p', 's9', 'npm  test', f.root)).toMatchObject({ pattern: 'npm test …', times: 6 });
    expect(f.rules.offer('p', 's9', 'npm test --watch', f.root)).toBeNull();
    expect(f.rules.offer('p', 's10', 'npm test', f.root)).not.toBeNull();
    f.rules.decline('p', 'npm test …');
    expect(f.rules.suggestions('p', f.root)).toEqual([]);
    expect(f.rules.offer('p', 's11', 'npm test', f.root)).toBeNull();
    expect(new CommandRules(f.config, f.store, () => allows(6, 'npm test')).suggestions('p', f.root)).toEqual([]);
  });

  it('reads the log once for a project and keeps up from what is recorded after', () => {
    const f = fresh([], { ACC_APPROVAL_SUGGEST_MIN: '5', ACC_APPROVAL_SUGGEST_SESSIONS: '2' });
    let reads = 0;
    const rules = new CommandRules(f.config, f.store, () => { reads++; return allows(4, 'npm test'); });
    expect(rules.suggestions('p', f.root)).toEqual([]);
    rules.note(row(9, 's3', 'npm test'));
    rules.note(row(10, 's3', 'git status', 'Allowed in ERZA.', { projectId: 'other' }));
    expect(rules.suggestions('p', f.root)).toEqual([{ pattern: 'npm test …', times: 5, sessions: 3 }]);
    rules.note(row(11, 's3', 'npm test', 'Denied in ERZA.'));
    expect(rules.suggestions('p', f.root)).toEqual([]);
    expect(reads).toBe(1);
  });
});

describe('allowing a kind of command for the session', () => {
  it('offers the program and its subcommand, never for a URL, a secret, a path out or a flagged command', () => {
    const root = path.join(os.tmpdir(), 'proj');
    const { rules } = fresh();
    expect(rules.kindOf('npm test -- --watch', root)).toBe('npm test …');
    expect(rules.kindOf('dotnet build src/App.csproj', root)).toBe('dotnet build …');
    expect(rules.kindOf('pytest tests/unit', root)).toBe('pytest …');
    for (const no of ['git clone https://example.com/x', 'cat ../other/notes.md', 'git push --force', 'rm -rf build', 'node x.js', 'npm test && ls']) expect(rules.kindOf(no, root), no).toBeNull();
  });

  it('answers a later variant, but never a flagged one or a chain', () => {
    const { rules } = fresh();
    const root = os.tmpdir();
    expect(rules.matchAny(['npm test …'], 'npm test -- --watch', root)).toBe('npm test …');
    expect(rules.matchAny(['git push …'], 'git push --force', root)).toBeNull();
    expect(rules.matchAny(['npm test …'], 'npm test; rm -rf x', root)).toBeNull();
    expect(rules.matchAny([], 'npm test', root)).toBeNull();
  });
});

describe('a kind that reaches past the project', () => {
  const root = path.join(os.tmpdir(), 'proj');
  const EXACT = ['git push origin main', 'gh api repos/a/b', 'ssh host', 'scp a host:b', 'docker run alpine', 'docker exec web sh', 'npm exec foo', 'pnpm exec foo', 'yarn exec foo', 'pnpm dlx foo', 'yarn dlx foo', 'npx eslint .', 'npm x foo'];

  it('is offered for the session only as the exact command, and never suggested as a rule', () => {
    const { rules } = fresh();
    for (const command of EXACT) expect(rules.kindOf(command, root), command).toBeNull();
    for (const command of EXACT) expect(fresh(allows(6, command)).rules.suggestions('p', root), command).toEqual([]);
  });

  it('answers a later command only when that command itself names no URL, secret or path out', () => {
    const { rules } = fresh();
    expect(rules.matchKind(['cat …'], 'cat docs/a.md', root)).toBe('cat …');
    for (const command of ['cat ../other/secret.txt', 'cat C:\\Windows\\win.ini', 'git fetch https://example.com/x', 'npm test -- --key=sk-ant-abcdefghijklmnopqrstuvwxyz']) {
      expect(rules.matchKind(['cat …', 'git fetch …', 'npm test …'], command, root), command).toBeNull();
    }
  });
});
