import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';
import { checkScopePaths } from '../../server/src/features/scope-approval/check-paths.ts';
import { parseScopeRequest } from '../../server/src/features/scope-approval/parse.ts';
import { widenWrites, writesDiff } from '../../server/src/features/scope-approval/writes-diff.ts';
import { tempDir } from '../support/fixture.ts';

const limits = { paths: 20, reasonChars: 1500 };
const report = (section: string) => `# Report\n\n## Done\nthings\n\n## Scope request\n${section}\n\n## Measures\n- tokens: not reported\n`;

// The three shapes agents actually wrote on blocked Orders cards.
const NUMBERED = `state: blocked. Two things this task needs are missing:

1. **\`src/Modules/Identity/Modules.Identity/Modules.Identity.csproj\`** needs
   \`<ProjectReference Include="..\\..\\Branches\\Modules.Branches.Contracts\\Modules.Branches.Contracts.csproj" />\`.
   Both live in \`Modules.Branches.Contracts\`. It checks \`BranchPermissions.Branches.ManageAccess\`.
   Please add this path to \`contract.json\` \`writes\`.
2. **T-013 is not done** (\`state: ready\`). \`IBranchDirectory.ExistsAsync\` is needed; see /api/v1/branches.`;
const PROSE = `\`src/Tests/Integration.Tests/Tests/Multitenancy/TenantThemeTests.cs\` is needed. Two tests there pin the old behaviour:
- \`GetTheme_Should_StayInOwnTenant_When_TenantBAdminSendsTenantAHeader\` (line 262) expects 200; it now gets 403.
Other suites ran under \`~Multitenancy\`.`;
const BULLETS = `Two files outside \`writes\`. Both already carry a comment:
- \`src/Host/OrdersDemo.Api/Program.cs\`, in \`AddMediator(o => o.Assemblies = [...])\` at the comment: add
  \`typeof(Alpha.Orders.Modules.Branches.Contracts.BranchesContractsMarker),\` and remove the comment.
- \`src/Host/OrdersDemo.DbMigrator/Program.cs\`: the same two lines at the same comment.`;

describe('parseScopeRequest', () => {
  it('reads the numbered shape: one path, no call syntax, no bare names', () => {
    const r = parseScopeRequest(report(NUMBERED), limits)!;
    expect(r.candidates).toEqual(['src/Modules/Identity/Modules.Identity/Modules.Identity.csproj']);
    expect(r.reason).toContain('T-013 is not done');
  });

  it('reads the prose shape: the lead path, not the test name or the filter', () => {
    expect(parseScopeRequest(report(PROSE), limits)!.candidates).toEqual(['src/Tests/Integration.Tests/Tests/Multitenancy/TenantThemeTests.cs']);
  });

  it('reads the bullet shape: two paths, not the typeof line', () => {
    expect(parseScopeRequest(report(BULLETS), limits)!.candidates).toEqual(['src/Host/OrdersDemo.Api/Program.cs', 'src/Host/OrdersDemo.DbMigrator/Program.cs']);
  });

  it.each(['None.', '{Only if a file outside `writes` is needed: which, why. Then state: blocked.}', '', 'n/a'])('is not a request when the section says %j', (text) => {
    expect(parseScopeRequest(report(text), limits)).toBeNull();
  });

  it('is not a request without the section, and a changed request has a new fingerprint', () => {
    expect(parseScopeRequest('# Report\n\n## Done\nx\n', limits)).toBeNull();
    expect(parseScopeRequest(report(PROSE), limits)!.fingerprint).not.toBe(parseScopeRequest(report(BULLETS), limits)!.fingerprint);
  });

  it('keeps absolute and parent paths as candidates so they are shown as refused, and caps the count and the quote', () => {
    const r = parseScopeRequest(report('`/etc/passwd` `..\\x\\y` `C:\\Users\\a` `src/a/b.ts`'), limits)!;
    expect(r.candidates).toEqual(['/etc/passwd', '..\\x\\y', 'C:\\Users\\a', 'src/a/b.ts']);
    expect(parseScopeRequest(report('`a/1` `a/2` `a/3`'), { ...limits, paths: 2 })!.candidates).toHaveLength(2);
    expect(parseScopeRequest(report('x'.repeat(50)), { ...limits, reasonChars: 10 })!.reason).toHaveLength(10);
  });

  it('redacts a secret quoted in the reason', () => {
    expect(parseScopeRequest(report('needs `src/a.ts`; key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'), limits)!.reason).not.toContain('abcdefghijklmnopqrstuvwxyz');
  });
});

describe('checkScopePaths', () => {
  const root = tempDir('scope-paths');
  fs.mkdirSync(path.join(root, '.agents/harness'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents/harness/scopes.json'), JSON.stringify({ protectedPaths: [{ pattern: '(^|/)migrations/', reason: 'applied migrations' }, { pattern: '(', reason: 'broken rule' }] }));
  const config = loadConfig({ ACC_DATA_DIR: path.join(root, 'data') });
  const verdict = (p: string, held: string[] = []) => checkScopePaths(root, [p], held, config, config.fileLimitChars)[0];

  it.each([
    ['src/Api/Program.cs', null],
    ['src/Api/**/*.cs', null],
    ['/etc/passwd', 'outside the project'],
    ['\\\\server\\share\\x', 'outside the project'],
    ['C:\\Users\\a\\x.txt', 'outside the project'],
    ['../other/x.ts', 'outside the project'],
    ['src/../../x.ts', 'outside the project'],
    ['~/x', 'outside the project'],
    ['**/*.cs', 'almost anywhere'],
    ['.agents/harness/scopes.json', 'never be allowed'],
    ['.claude/hooks/guard-edits.sh', 'never be allowed'],
    ['.git/config', 'never be allowed'],
    ['.agents/decisions/x.md', 'never be allowed'],
    ['.agents/tasks/S-001/T-001-x/contract.json', 'contract file'],
    ['.agents/tasks/S-001/T-001-x/CONTRACT.md', 'contract file'],
    ['src/db/migrations/001.sql', 'applied migrations'],
    ['config/.env.production', 'protected'],
    ['src/secrets/key.pem', 'protected'],
  ])('%s -> %s', (p, why) => {
    const v = verdict(p);
    if (why === null) expect(v).toMatchObject({ ok: true, why: null });
    else expect(v.ok === false && v.why).toContain(why);
  });

  it('names a path the task already holds, spelled any way', () => {
    expect(verdict('./src/a.ts', ['src/a.ts'])).toMatchObject({ ok: false, why: 'already allowed' });
  });
});

describe('widenWrites', () => {
  it('appends after the existing paths, keeping indent, line ends and the other lists as written', () => {
    const text = '{\r\n    "writes": [\r\n        "a/b.ts"\r\n    ],\r\n    "accept": ["x"]\r\n}\r\n';
    const out = widenWrites(text, ['c/d.ts', 'a/b.ts']);
    expect(out.before).toEqual(['a/b.ts']);
    expect(out.text).toBe('{\r\n    "writes": [\r\n        "a/b.ts",\r\n        "c/d.ts"\r\n    ],\r\n    "accept": ["x"]\r\n}\r\n');
  });

  it('widens an empty or one-line list in place and leaves everything else alone', () => {
    expect(widenWrites('{"writes": [], "n": 1}', ['a/b']).text).toBe('{"writes": ["a/b"], "n": 1}');
    expect(widenWrites('{ "writes": ["a/x]"], "accept": ["]"] }', ['c']).text).toBe('{ "writes": ["a/x]", "c"], "accept": ["]"] }');
  });

  it('refuses a contract without a list of writes', () => {
    expect(() => widenWrites('{"accept":[]}', ['a/b'])).toThrow(/no list of allowed writes/);
    expect(() => widenWrites('{"writes":[1]}', ['a/b'])).toThrow();
  });

  it('shows exactly the lines added', () => {
    expect(writesDiff('S-1/T-1-x', ['a', 'b'], ['c', 'd'])).toBe('--- S-1/T-1-x/contract.json\n  "writes": [\n    ...\n    "b",\n+   "c",\n+   "d"\n  ],');
  });
});
