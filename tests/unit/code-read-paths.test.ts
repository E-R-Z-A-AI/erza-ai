import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DockerCodeSandbox } from '../../server/src/features/executor/code-docker.ts';
import { checkReadPaths } from '../../server/src/features/executor/code-read-paths.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { readableTemp, tempDir } from '../support/fixture.ts';

const step = (readPaths: string[]) => ({
  language: 'javascript' as const, code: 'return 1;', minLevel: 2 as const, outputSchema: true,
  grants: { egressHosts: [], readPaths, secrets: [] }, limits: { wallMs: 1000, memoryMb: 64, outputBytes: 1000, processes: 8 },
});

describe('read paths granted to a code step', () => {
  const root = tempDir('code-read-paths');
  const env = isolatedEnv(root);
  const config = loadConfig({ ...process.env, ...env });
  const sandbox = new DockerCodeSandbox(config);
  fs.mkdirSync(config.dataDir, { recursive: true });

  it('refuses the data folder, a parent of it, a file in it and a link to it', async () => {
    const link = path.join(root, 'link-to-data');
    fs.symlinkSync(config.dataDir, link, 'junction');
    fs.writeFileSync(path.join(config.dataDir, 'token'), 'x');
    for (const p of [config.dataDir, path.dirname(config.dataDir), path.join(config.dataDir, 'token'), link]) {
      const r = await sandbox.run(step([p]), null, {});
      expect(r.exitReason, p).toBe('refused');
      expect(r.logs, p).toMatch(/data folder/);
    }
  });

  it('refuses a relative path', async () => {
    expect((await sandbox.run(step(['.']), null, {})).logs).toMatch(/absolute/);
  });
});

describe('sensitive host folders are never granted', () => {
  const root = tempDir('code-read-deny');
  const secret = path.join(root, 'vault');
  const config = loadConfig({ ...process.env, ...isolatedEnv(tempDir('code-read-data')), ACC_CODE_READ_DENY: secret });
  const sandbox = new DockerCodeSandbox(config);
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(path.join(secret, 'keys'), { recursive: true });

  it('lists the credential folders and browser profiles by default, and ACC_CODE_READ_DENY extends it', () => {
    for (const f of ['.ssh', '.aws', '.azure', '.kube', '.docker', '.gnupg', '.netrc', '.git-credentials', '.npmrc', '.pypirc']) expect(config.codeReadDeny).toContain(path.join(os.homedir(), f));
    expect(config.codeReadDeny).toContain(path.resolve(secret));
    expect(config.codeReadDeny.some((d) => /chrome|mozilla/i.test(d))).toBe(true);
  });

  it('refuses a listed folder, a path inside it, a parent of it and a link to it', async () => {
    const link = path.join(root, 'link-to-vault');
    fs.symlinkSync(secret, link, 'junction');
    for (const p of [secret, path.join(secret, 'keys'), root, link]) {
      const r = await sandbox.run(step([p]), null, {});
      expect(r.exitReason, p).toBe('refused');
      expect(r.logs, p).toMatch(/keys, credentials or browser data/);
    }
  });

  it('refuses the home folder and a drive root, which contain every listed folder', async () => {
    for (const p of [os.homedir(), path.parse(os.homedir()).root]) expect((await sandbox.run(step([p]), null, {})).logs, p).toMatch(/home folder or a drive root/);
  });
});

describe('the never-granted floor', () => {
  const home = os.homedir();
  const config = loadConfig({ ...process.env, ...isolatedEnv(tempDir('code-read-floor')) });
  const refusal = (p: string) => { const r = checkReadPaths(config, [p], null); return 'refusal' in r ? r.refusal : null; };

  it('refuses a network share or device path before touching the file system', () => {
    const real = fs.realpathSync.native;
    const touched: string[] = [];
    fs.realpathSync.native = ((p: string) => { touched.push(String(p)); return real(p); }) as typeof real;
    try {
      for (const p of [String.raw`\\attacker.test\share`, '//attacker.test/share', String.raw`\\?\C:\Windows`, String.raw`\\.\pipe\docker_engine`]) expect(refusal(p), p).toMatch(/network share or device path/);
    } finally { fs.realpathSync.native = real; }
    expect(touched).toEqual([]);
  });

  it('refuses every hidden folder directly under the home folder, and what is inside it', () => {
    const dot = path.join(home, '.erza-read-test-hidden');
    fs.mkdirSync(path.join(dot, 'inner'), { recursive: true });
    try {
      for (const p of [dot, path.join(dot, 'inner')]) expect(refusal(p), p).toMatch(/hidden folder of your home folder/);
    } finally { fs.rmSync(dot, { recursive: true, force: true }); }
  });

  it('lists the whole app-data roots and, off Windows, the system folders', () => {
    if (process.platform === 'win32') for (const v of ['APPDATA', 'LOCALAPPDATA']) expect(config.codeReadDeny).toContain(process.env[v] ?? '');
    else for (const p of ['/etc', '/proc', '/sys', '/run', '/root', '/var/run']) expect(config.codeReadDeny).toContain(p);
  });

  it("refuses a folder in another user's home folder", () => {
    const users = path.dirname(home);
    const other = fs.readdirSync(users, { withFileTypes: true }).find((e) => e.isDirectory() && path.join(users, e.name) !== home);
    if (other) expect(refusal(path.join(users, other.name))).toMatch(/another user's home folder|keys, credentials/);
  });

  it('passes the resolved folder, so the folder mounted is the one checked', () => {
    const target = tempDir('code-read-target');
    const link = path.join(tempDir('code-read-link'), 'via');
    fs.symlinkSync(target, link, 'junction');
    expect(checkReadPaths(readableTemp(config), [link], null)).toEqual({ resolved: [fs.realpathSync.native(target)] });
  });
});
