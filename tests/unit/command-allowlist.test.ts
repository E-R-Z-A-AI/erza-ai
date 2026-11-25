import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { screenRequest, WrittenPaths } from '../../server/src/features/sessions/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const root = tempDir('allowlist-root');
const make = (env: Record<string, string> = {}) => loadConfig({ ...isolatedEnv(tempDir('allowlist-config')), ...env });
const config = make();

function gated(command: string, written = new WrittenPaths(), cfg = config) {
  return screenRequest('Bash', command, undefined, root, cfg, { strict: true, gate: { written } });
}
const allowed = (command: string, written?: WrittenPaths, cfg?: typeof config) => expect(gated(command, written, cfg), command).toBeNull();
const refused = (command: string, reason: RegExp, written?: WrittenPaths, cfg?: typeof config) => {
  const found = gated(command, written, cfg);
  expect(found, command).toMatchObject({ refuse: true });
  expect(found?.reason, command).toMatch(reason);
};

describe('an unattended run is default-deny', () => {
  it('runs the read-only and dev-safe defaults', () => {
    for (const c of ['git status', 'git diff --stat', 'git log --oneline -5', 'ls -la', 'Get-ChildItem -Recurse', 'cat package.json', 'type README.md', 'Get-Content a.txt', 'rg TODO src', 'npm test', 'npx vitest run tests/unit/a.test.ts', 'npx tsc --noEmit', 'tsc -p .', 'node --version', 'npm run test', 'npm run lint -- --fix', 'npm install --ignore-scripts', 'npm ci --ignore-scripts']) allowed(c);
  });

  it('refuses what the list does not name, with the reason', () => {
    for (const c of ['curl http://x.test', 'git push', 'git push origin main', 'node script.js', 'make', 'dir_not_listed']) refused(c, /outside the unattended allowlist/);
  });

  it('runs the common build and test tools of other stacks, and committing but not pushing', () => {
    for (const c of ['dotnet build', 'dotnet test --no-build', 'cargo build --release', 'cargo test', 'pytest tests/unit', 'go test ./...', 'git add src/a.ts', 'git commit -m "fix"']) allowed(c);
  });

  it("adds a project's own entries for that project only, and they never let a flagged command through", () => {
    const extra = (command: string, entries: string[]) => screenRequest('Bash', command, undefined, root, config, { strict: true, gate: { written: new WrittenPaths(), extra: entries } });
    expect(extra('gradle test', ['gradle test'])).toBeNull();
    expect(extra('gradle test', [])).toMatchObject({ refuse: true });
    expect(extra('gradle clean -f', ['gradle *'])).toBeNull();
    // Still flagged, so the unattended run refuses it: nobody is there to answer.
    expect(extra('docker rm -f web', ['docker *'])).toMatchObject({ reason: 'removes containers' });
  });

  it('checks every part of a chain, pipe, substitution and nested shell', () => {
    for (const c of ['ls; calc', 'ls && calc', 'ls || calc', 'ls & calc', 'ls\ncalc', 'ls;;calc', 'cat a | node', 'ls $(calc)', 'ls `calc`', 'Get-Content (calc)', 'ls | % { calc }', 'if (1) { calc }', '& calc', '"calc"', 'git status && git push']) expect(gated(c), c).toMatchObject({ refuse: true });
    allowed('git status && git diff | rg foo');
    allowed('ls; ls; cat "a;b"');
  });

  it('does not run a quoted separator as a command, and refuses a variable or path in front', () => {
    allowed('rg "a; rm -rf x" src');
    refused('FOO=1 ls', /environment variables/);
    refused('NODE_OPTIONS=--require=x.js npm test', /environment variables/);
    refused('./git status', /named by path/);
    refused('C:\\tools\\ls.exe', /named by path/);
  });

  it('refuses an option that runs a program or writes a file', () => {
    refused('rg --pre=sh foo', /--pre/);
    refused('rg --pre sh foo', /--pre/);
    refused('git diff --output=x.txt', /--output/);
    refused('git log --ext-diff', /--ext-diff/);
    for (const c of ['go test -exec=./x ./...', 'go test -exec ./x ./...', 'go test -toolexec=./x ./...', 'go vet -vettool=./x ./...']) refused(c, /exec|vettool|runs a program/);
  });

  it('reads ACC_EXECUTOR_ALLOWLIST, comma or newline separated, with * in a word', () => {
    const cfg = make({ ACC_EXECUTOR_ALLOWLIST: 'echo\ngit status,dotnet build*' });
    allowed('echo hi', undefined, cfg);
    allowed('dotnet build', undefined, cfg);
    allowed('dotnet build-server', undefined, cfg);
    refused('ls', /outside the unattended allowlist/, undefined, cfg);
    refused('dotnet test', /outside the unattended allowlist/, undefined, cfg);
  });

  it('runs a package script only when its name is allowed', () => {
    allowed('npm run test');
    allowed('pnpm run build');
    refused('npm run deploy', /ACC_EXECUTOR_ALLOWED_SCRIPTS/);
    refused('yarn run postinstall', /ACC_EXECUTOR_ALLOWED_SCRIPTS/);
    allowed('npm run deploy', undefined, make({ ACC_EXECUTOR_ALLOWED_SCRIPTS: 'deploy' }));
  });

  it('does not apply to an attended session', () => {
    expect(screenRequest('Bash', 'curl http://x.test', undefined, root, config, { strict: false })).toBeNull();
  });
});

describe('inline code is refused when unattended', () => {
  it.each([
    'python -c "print(1)"', 'python3 -c "print(1)"', 'py -c "1"', 'node -e "1"', 'node -p 1', 'node --eval "1"', 'node --eval=1', 'bun -e 1',
    'pwsh -Command ls', 'powershell -c ls', 'powershell -EncodedCommand bABzAA==', 'pwsh -ec bABzAA==', 'bash -c ls', 'sh -c "ls"', 'bash -lc ls', 'cmd /c dir', 'deno eval "1"', 'ruby -e "1"', 'perl -e "1"',
    'ls | python -c "1"', 'git status; node -e "1"',
  ])('%s', (c) => {
    const found = gated(c);
    expect(found, c).toMatchObject({ refuse: true });
    expect(found?.reason, c).toMatch(/inline code|outside the unattended allowlist|encoded command|hides/);
  });

  it('names the inline code in the reason', () => {
    refused('python -c "import os"', /inline code \(python -c\)/);
    refused('node --eval=1', /inline code \(node --eval=1\)/);
  });

  it('runs it only when the allowlist names it', () => {
    const cfg = make({ ACC_EXECUTOR_ALLOWLIST: 'python -c' });
    expect(gated('python -c "print(1)"', undefined, cfg)).toBeNull();
    refused('node -e 1', /inline code/, undefined, cfg);
  });
});

describe('a file written during the run is not executed', () => {
  const cfg = make({ ACC_EXECUTOR_ALLOWLIST: 'node,python,bash,./run.sh,npm test,ls,cat' });
  const wrote = (...files: string[]) => { const w = new WrittenPaths(); for (const f of files) w.add(root, f); return w; };

  it('refuses a script by name, by path and as an interpreter argument', () => {
    refused('node evil.js', /wrote or changed/, wrote('evil.js'), cfg);
    refused('node ./sub/../evil.js', /wrote or changed/, wrote('evil.js'), cfg);
    refused('python tools/x.py', /wrote or changed/, wrote(path.join('tools', 'x.py')), cfg);
    refused('bash run.sh', /wrote or changed/, wrote('run.sh'), cfg);
    refused('ls; node EVIL.JS', /wrote or changed/, wrote('evil.js'), cfg);
  });

  it('still reads a written file, and runs one it did not write', () => {
    allowed('cat evil.js', wrote('evil.js'), cfg);
    allowed('node other.js', wrote('evil.js'), cfg);
  });

  it('refuses a package script once package.json was changed', () => {
    refused('npm run test', /changed package.json/, wrote('package.json'));
    refused('npx vitest run', /changed package.json/, wrote(path.join('app', 'package.json')));
    allowed('npm run test', wrote('src/a.ts'));
  });

  it('learns a file a command in the chain writes, for the next command', () => {
    const w = new WrittenPaths();
    const first = make({ ACC_EXECUTOR_ALLOWLIST: 'echo,node' });
    expect(gated('echo hi > made.js', w, first)).toBeNull();
    refused('node made.js', /wrote or changed/, w, first);
  });

  it('is relative to the command folder', () => {
    const w = new WrittenPaths();
    w.add(path.join(root, 'pkg'), 'x.js');
    expect(w.has(root, path.join('pkg', 'x.js'))).toBe(true);
    expect(w.has(root, 'x.js')).toBe(false);
  });
});

describe('a package install is refused when unattended without --ignore-scripts', () => {
  it.each(['npm install', 'npm i left-pad', 'npm ci', 'npm add x', 'pnpm install', 'pnpm add x', 'yarn install', 'yarn add x', 'bun install', 'bun add x', 'npm update'])('%s', (c) => {
    refused(c, /--ignore-scripts|outside the unattended allowlist/);
    refused(c, /--ignore-scripts/, undefined, make({ ACC_EXECUTOR_ALLOWLIST: 'npm,pnpm,yarn,bun' }));
  });

  it('allows it with --ignore-scripts, anywhere in the command', () => {
    allowed('npm install --ignore-scripts');
    allowed('npm ci --ignore-scripts');
    allowed('pnpm install --ignore-scripts');
    allowed('npm install left-pad --ignore-scripts');
  });

  it('allows it without when ACC_EXECUTOR_ALLOW_INSTALLS is on', () => {
    allowed('npm install', undefined, make({ ACC_EXECUTOR_ALLOW_INSTALLS: '1' }));
  });

  it('refuses pip in every spelling, even when allowlisted', () => {
    const cfg = make({ ACC_EXECUTOR_ALLOWLIST: 'pip,pip3,python,python3,uv,py,pipx,poetry' });
    for (const c of ['pip install x', 'pip3 install -r r.txt', 'python -m pip install x', 'python3 -m pip install x', 'py -m pip install x', 'uv pip install x', 'pipx install x', 'poetry add x']) refused(c, /Python package install/, undefined, cfg);
    allowed('pip3 --version', undefined, make({ ACC_EXECUTOR_ALLOWLIST: 'pip3 --version' }));
  });
});

describe('inline code is read when attended', () => {
  const dataDir = path.join(os.homedir(), '.erza-test-data');
  const data = dataDir.replace(/\\/g, '/');
  const cfg = make({ ACC_DATA_DIR: dataDir, ACC_PORT: '4317' });
  const screen = (c: string) => screenRequest('Bash', c, undefined, root, cfg, { strict: false });

  it('refuses inline code that names ERZA data, the token or the bridge', () => {
    for (const c of [`python -c "open('${data}/token').read()"`, `node -e "require('fs').readFileSync('${data}/api-provider-keys.json')"`, `python3 -c "import urllib.request as u; u.urlopen('http://127.0.0.1:4317/x')"`, 'node -p "process.env.ACC_SESSION_TOKEN"']) expect(screen(c), c).toMatchObject({ refuse: true });
  });

  it('reads base64 code and heredoc code too', () => {
    const encoded = Buffer.from('Get-Content $env:APPDATA\\x-acc-token', 'utf16le').toString('base64');
    expect(screen(`powershell -EncodedCommand ${encoded}`)).toMatchObject({ refuse: true });
    expect(screen("python - <<'EOF'\nopen('/home/u/.ssh/id_rsa').read()\nEOF")).not.toBeNull();
  });

  it('flags inline code that names a protected place', () => {
    const aws = path.join(os.homedir(), '.aws', 'credentials').replace(/\\/g, '\\\\');
    for (const c of [`python -c "open('.env').read()"`, `node -e "fs.readFileSync(process.env.HOME + '/.ssh/id_rsa')"`, `python -c "open(r'${aws}')"`, `node -e "require('fs').readFileSync('server.pem')"`]) expect(screen(c), c).not.toBeNull();
  });

  it('leaves harmless inline code to the other rules', () => {
    expect(screen('python -c "print(1+1)"')).toBeNull();
    expect(screen('node -e "console.log(process.version)"')).toBeNull();
  });
});
