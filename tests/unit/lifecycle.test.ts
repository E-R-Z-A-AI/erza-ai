import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { AuditChain } from '../../contracts/api.ts';
import {
  autostartScript, createBackup, DATA_FORMAT, prepareDataFolder, pruneBackups, readManifest, restoreBackup, runChecks, StartupError, type CheckEnv,
} from '../../server/src/features/lifecycle/index.ts';
import { meetsNode } from '../../server/src/features/lifecycle/prerequisites.ts';
import { readSnapshot } from '../../server/src/features/lifecycle/version-read.ts';
import { cleanupOnStart, pruneSessionHistory } from '../../server/src/features/lifecycle/retention.ts';
import { loadConfig, splitArgs } from '../../server/src/shared/config.ts';
import { loadEnvFile } from '../../server/src/shared/env-file.ts';
import { tempDir } from '../support/fixture.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');

describe('the .env loader', () => {
  it('fills only what the real environment leaves unset, and reads quotes and comments', () => {
    const file = path.join(tempDir('env'), '.env');
    fs.writeFileSync(file, 'ACC_PORT=4600\nACC_HOST="127.0.0.2" # trailing\n# ACC_DATA_DIR=nope\nACC_EMPTY=\n');
    const env: NodeJS.ProcessEnv = { ACC_PORT: '4583' };
    expect(loadEnvFile(file, env).sort()).toEqual(['ACC_EMPTY', 'ACC_HOST']);
    expect(env).toEqual({ ACC_PORT: '4583', ACC_HOST: '127.0.0.2', ACC_EMPTY: '' });
  });

  it('treats a missing file as no settings', () => {
    expect(loadEnvFile(path.join(tempDir('env'), 'absent.env'), {})).toEqual([]);
  });

  it('.env.example names every setting config.ts reads by name', () => {
    const configDir = path.join(ROOT, 'server/src/shared/config');
    const sources = [path.join(ROOT, 'server/src/shared/config.ts'), ...fs.readdirSync(configDir).map((f) => path.join(configDir, f))].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const read = new Set([...sources.matchAll(/['.](ACC_[A-Z0-9_]+[A-Z0-9])\b/g)].map((m) => m[1]));
    const example = new Set([...fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8').matchAll(/^#?\s*(ACC_[A-Z0-9_]+)=/gm)].map((m) => m[1]));
    expect(read.size).toBeGreaterThan(200);
    expect([...read].filter((k) => !example.has(k))).toEqual([]);
  });

  it('.env.example sets nothing and holds no key', () => {
    const lines = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8').split('\n').filter((l) => l.trim());
    expect(lines.filter((l) => !l.startsWith('#'))).toEqual([]);
    expect(lines.filter((l) => /_(KEY|TOKEN|SECRET)=\S/.test(l))).toEqual([]);
  });
});

describe('managed service settings', () => {
  it('splits arguments with quoted paths', () => {
    expect(splitArgs('-m "C:\\a b\\m.bin" --port 8080')).toEqual(['-m', 'C:\\a b\\m.bin', '--port', '8080']);
  });

  it('reads services by convention and skips an incomplete one with its reason', () => {
    const c = loadConfig({ ACC_SERVICES: 'whisper', ACC_SERVICE_WHISPER_CMD: 'w.exe', ACC_SERVICE_WHISPER_ARGS: '--port 8080', ACC_SERVICE_WHISPER_HEALTH_URL: 'http://127.0.0.1:8080' });
    expect(c.services).toEqual([{ name: 'whisper', command: 'w.exe', args: ['--port', '8080'], cwd: null, healthUrl: 'http://127.0.0.1:8080' }]);
    expect(loadConfig({ ACC_SERVICES: 'whisper' }).skippedServices[0].reason).toMatch(/ACC_SERVICE_WHISPER_CMD/);
    expect(loadConfig({ ACC_SERVICES: 'whisper', ACC_SERVICE_WHISPER_CMD: 'w.exe' }).skippedServices[0].reason).toMatch(/ACC_SERVICE_WHISPER_HEALTH_URL/);
  });
});

describe('the data folder at start', () => {
  it('stamps the format, and refuses data from a newer ERZA', () => {
    const dir = path.join(tempDir('data'), 'fresh');
    prepareDataFolder(dir);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'data-version.json'), 'utf8')).format).toBe(DATA_FORMAT);
    fs.writeFileSync(path.join(dir, 'data-version.json'), JSON.stringify({ format: DATA_FORMAT + 1 }));
    expect(() => prepareDataFolder(dir)).toThrow(StartupError);
  });

  it('removes leftovers of an earlier stop and prunes the oldest histories, never inside separate copies', () => {
    const dataDir = tempDir('data');
    const config = loadConfig({ ACC_DATA_DIR: dataDir, ACC_SESSION_HISTORY_LIMIT: '2' });
    const sessions = path.join(dataDir, 'sessions');
    fs.mkdirSync(sessions, { recursive: true });
    ['a', 'b', 'c'].forEach((id, i) => {
      const file = path.join(sessions, `${id}.json`);
      fs.writeFileSync(file, '{}');
      fs.utimesSync(file, new Date(2026, 0, i + 1), new Date(2026, 0, i + 1));
    });
    const leftover = 'projects.json.123.0b6e1f6a-3c1e-4a8e-9f00-1234567890ab.tmp';
    fs.writeFileSync(path.join(dataDir, leftover), '{');
    for (const copies of [config.isolationDir, config.isolationLegacyDir]) {
      fs.mkdirSync(path.join(copies, 'repo'), { recursive: true });
      fs.writeFileSync(path.join(copies, leftover), 'a file in a worktree');
    }
    fs.mkdirSync(config.voiceTempDir, { recursive: true });
    fs.writeFileSync(path.join(config.voiceTempDir, 'x.webm'), 'audio');

    const notes = cleanupOnStart(config);
    expect(notes).toHaveLength(3);
    expect(fs.readdirSync(sessions).sort()).toEqual(['b.json', 'c.json']);
    expect(fs.existsSync(path.join(dataDir, leftover))).toBe(false);
    expect(fs.existsSync(path.join(config.isolationDir, leftover))).toBe(true);
    expect(fs.existsSync(path.join(config.isolationLegacyDir, leftover))).toBe(true);
    expect(fs.readdirSync(config.voiceTempDir)).toEqual([]);
    expect(pruneSessionHistory(sessions, 5)).toBe(0);
  });
});

describe('backup and restore', () => {
  it('round-trips the data, leaves out what is rebuilt, and keeps what a restore replaced', () => {
    const base = tempDir('backup');
    const dataDir = path.join(base, 'data');
    const config = loadConfig({ ACC_DATA_DIR: dataDir, ACC_BACKUP_KEEP: '2' });
    prepareDataFolder(dataDir);
    fs.mkdirSync(path.join(dataDir, 'knowledge'));
    fs.mkdirSync(path.join(dataDir, 'memory'));
    fs.writeFileSync(path.join(dataDir, 'knowledge', 'p.sqlite'), 'index');
    fs.writeFileSync(path.join(dataDir, 'memory', 'identity.md'), 'I am the owner');
    fs.writeFileSync(path.join(dataDir, 'token'), 'secret');
    fs.mkdirSync(path.join(dataDir, 'worktrees', 'old-copy'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'worktrees', 'old-copy', 'a.txt'), 'an old separate copy');

    const made = createBackup(config);
    expect(fs.existsSync(path.join(made.dir, 'worktrees'))).toBe(false);
    expect(path.dirname(made.dir)).toBe(path.resolve(`${dataDir}-backups`));
    expect(made.manifest).toMatchObject({ kind: 'erza-backup', full: false, dataFormat: DATA_FORMAT });
    expect(fs.existsSync(path.join(made.dir, 'knowledge'))).toBe(false);
    expect(fs.existsSync(path.join(made.dir, 'token'))).toBe(false);
    expect(fs.readFileSync(path.join(made.dir, 'memory', 'identity.md'), 'utf8')).toBe('I am the owner');

    fs.writeFileSync(path.join(dataDir, 'memory', 'identity.md'), 'changed after the backup');
    const back = restoreBackup(config, made.dir);
    expect(fs.readFileSync(path.join(dataDir, 'memory', 'identity.md'), 'utf8')).toBe('I am the owner');
    expect(fs.existsSync(path.join(dataDir, 'manifest.json'))).toBe(false);
    expect(fs.readFileSync(path.join(back.safety!, 'memory', 'identity.md'), 'utf8')).toBe('changed after the backup');
    expect(readManifest(back.safety!)?.full).toBe(true);

    const full = createBackup(config, { full: true });
    expect(full.manifest.full).toBe(true);
    createBackup(config);
    createBackup(config);
    expect(fs.readdirSync(config.backupDir).filter((n) => n.startsWith('erza-backup-'))).toHaveLength(2);
    expect(fs.existsSync(back.safety!)).toBe(true);
    expect(pruneBackups(config.backupDir, 1)).toHaveLength(1);
  });

  it('leaves the data folder untouched when the copy fails halfway', () => {
    const base = tempDir('restore-fail');
    const dataDir = path.join(base, 'data');
    const config = loadConfig({ ACC_DATA_DIR: dataDir });
    prepareDataFolder(dataDir);
    fs.writeFileSync(path.join(dataDir, 'mine.txt'), 'current');
    const made = createBackup(config);
    const real = fs.cpSync;
    const spy = vi.spyOn(fs, 'cpSync').mockImplementation((from, to, o) => { real(from, to, o); throw new Error('disk full'); });
    expect(() => restoreBackup(config, made.dir)).toThrow('disk full');
    spy.mockRestore();
    expect(fs.readFileSync(path.join(dataDir, 'mine.txt'), 'utf8')).toBe('current');
    expect(fs.readdirSync(base).sort()).toEqual(['data', 'data-backups']);
  });

  it('puts the old data folder back when the new one cannot be moved into place', () => {
    const base = tempDir('restore-swap');
    const dataDir = path.join(base, 'data');
    const config = loadConfig({ ACC_DATA_DIR: dataDir });
    prepareDataFolder(dataDir);
    fs.writeFileSync(path.join(dataDir, 'mine.txt'), 'current');
    const made = createBackup(config);
    const real = fs.renameSync;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).includes('erza-restoring-')) throw new Error('locked');
      real(from, to);
    });
    expect(() => restoreBackup(config, made.dir)).toThrow('locked');
    spy.mockRestore();
    expect(fs.readFileSync(path.join(dataDir, 'mine.txt'), 'utf8')).toBe('current');
    expect(fs.readdirSync(base).sort()).toEqual(['data', 'data-backups']);
  });

  it('refuses a folder that is not a backup, and a target inside the data folder', () => {
    const dataDir = tempDir('data');
    const config = loadConfig({ ACC_DATA_DIR: dataDir });
    expect(() => restoreBackup(config, tempDir('nope'))).toThrow(/not an ERZA backup/);
    expect(() => createBackup(config, { out: path.join(dataDir, 'inside') })).toThrow(/inside the data folder/);
  });
});

describe('autostart', () => {
  it('registers a logon task for the current user only, limited, minimised, with no time limit', () => {
    const script = autostartScript('on', { taskName: "ERZA's", root: 'C:\\repos\\erza', node: 'C:\\node\\node.exe', npmCli: 'C:\\npm\\npm-cli.js' });
    expect(script).toContain('New-ScheduledTaskTrigger -AtLogOn -User $me');
    expect(script).toContain('-LogonType Interactive -RunLevel Limited');
    expect(script).toContain('-ExecutionTimeLimit ([TimeSpan]::Zero)');
    expect(script).toContain(`-Argument '/c start "ERZA" /min "C:\\node\\node.exe" "C:\\npm\\npm-cli.js" start' -WorkingDirectory 'C:\\repos\\erza'`);
    expect(script).toContain("-TaskName 'ERZA''s'");
    expect(autostartScript('off', { taskName: 'ERZA', root: '', node: '', npmCli: null })).toContain('Unregister-ScheduledTask');
  });
});

describe('doctor checks', () => {
  const chain: AuditChain = { ok: true, rows: 3, firstBrokenSeq: null, problem: null, anchored: 'genesis' };
  const env = (over: Partial<CheckEnv> = {}, configEnv: Record<string, string> = {}): CheckEnv => ({
    config: loadConfig({ ACC_DATA_DIR: tempDir('data'), ACC_PWSH: 'pwsh-fake', ACC_GIT: 'git-fake', ACC_CLAUDE_PATH: 'claude-fake', ACC_CODEX_PATH: 'codex-fake', ...configEnv }),
    root: ROOT,
    run: async (command, args) => {
      if (command === 'codex-fake') return { found: false, code: null, out: '' };
      if (command === 'claude-fake' && args[0] === 'auth') return { found: true, code: 0, out: '{"loggedIn": true}' };
      return { found: true, code: 0, out: `${command} 1.0` };
    },
    get: async () => null,
    portFree: async () => true,
    freeBytes: () => 50e9,
    models: [],
    bridge: null,
    running: false,
    ...over,
  });
  const byId = (checks: Awaited<ReturnType<typeof runChecks>>) => Object.fromEntries(checks.map((c) => [c.id, c]));

  it('passes one signed-in runtime and warns about the missing one', async () => {
    const c = byId(await runChecks(env()));
    expect(c.claude.state).toBe('pass');
    expect(c.codex.state).toBe('warn');
    expect(c.codex.fix).toMatch(/codex login/);
    expect(c.pwsh.state).toBe('pass');
  });

  it('fails when no runtime is usable, and when the port is taken', async () => {
    const c = byId(await runChecks(env({ run: async () => ({ found: false, code: null, out: '' }), portFree: async () => false })));
    expect([c.claude.state, c.codex.state, c.git.state, c.port.state]).toEqual(['fail', 'fail', 'fail', 'fail']);
  });

  it('checks local models, never cloud ones, and names the pull command for a missing Ollama model', async () => {
    const asked: string[] = [];
    const c = byId(await runChecks(env({
      get: async (url) => { asked.push(url); return url.endsWith('/api/tags') ? { status: 200, body: JSON.stringify({ models: [{ name: 'other:latest' }] }) } : { status: 200, body: '' }; },
      models: [
        { category: 'embeddings', adapter: 'ollama', url: 'http://127.0.0.1:11434', model: 'nomic', enabled: true },
        { category: 'chat', adapter: 'openai-compatible', url: 'https://api.example.com/v1', model: 'm', enabled: true },
        { category: 'transcription', adapter: 'whisper-cpp', url: 'http://127.0.0.1:8080', model: '', enabled: true },
      ],
    })));
    expect(c['model-embeddings']).toMatchObject({ state: 'fail', fix: 'ollama pull nomic' });
    expect(c['model-chat'].state).toBe('skip');
    expect(c['model-transcription'].state).toBe('pass');
    expect(asked.some((u) => u.includes('example.com'))).toBe(false);
  });

  it('reports the activity log and schedules when the bridge runs', async () => {
    const c = byId(await runChecks(env({ running: true, bridge: { audit: () => ({ ...chain, ok: false, firstBrokenSeq: 2, problem: 'edited' }), scheduleProblems: () => ['The schedule "x" was turned off.'] } })));
    expect(c.port.state).toBe('pass');
    expect(c.audit.state).toBe('warn');
    expect(c.schedules.state).toBe('warn');
  });

  it('warns on low disk space and a missing kit', async () => {
    const c = byId(await runChecks(env({ freeBytes: () => 1e6 }, { ACC_KIT_DIR: path.join(tempDir('x'), 'absent') })));
    const dataDir = c['data-folder'];
    expect(dataDir.state).toBe('pass');
    expect(c.disk.state).toBe('warn');
    expect(c.kit.state).toBe('warn');
  });

  it('compares Node versions by their lower bound', () => {
    expect(meetsNode('>=22.18', '26.1.0')).toBe(true);
    expect(meetsNode('>=22.18', '22.9.0')).toBe(false);
    expect(meetsNode('>=22.18', '22.18.0')).toBe(true);
    expect(meetsNode('', '1.0.0')).toBe(true);
  });
});

describe('the update notice', () => {
  it('ignores changes under the owner paths and counts any other tracked change', async () => {
    const root = tempDir('acc-version-');
    fs.mkdirSync(path.join(root, 'web', 'src'), { recursive: true });
    const config = loadConfig({ ACC_DATA_DIR: tempDir('acc-data-') });
    const git = (status: string) => async (args: string[]) => (args[0] === 'rev-parse' ? 'abc\n' : args[0] === 'log' ? 'subject\n' : status);
    expect((await readSnapshot(config, root, git(' M docs/technical/notes.md\n M .agents/specs/README.md\n M "design/a b.md"\n'))).dirty).toBe(false);
    expect((await readSnapshot(config, root, git(' M docs/notes.md\n M server/src/app.ts\n'))).dirty).toBe(true);
  });
});
