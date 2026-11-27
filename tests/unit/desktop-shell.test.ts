import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { waitFor } from '../support/app.ts';
import { Api } from '../../cli/api.ts';
import { installedApp, loginItemArgs } from '../../cli/commands/autostart.ts';
import { DESKTOP_SHELL_ENV, LOGIN_ITEM } from '../../contracts/desktop.ts';
import { shippedPackages } from '../../desktop/package/licenses.ts';
import { buildState } from '../../server/src/features/lifecycle/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { appendLog, childEnv, choosePort, ServerChild } from '../../desktop/bridge.ts';
import { checksumFor, sha256 } from '../../desktop/package/fetch-node.ts';
import { readShellState, writeShellState } from '../../desktop/state.ts';
import { tempDir } from '../support/fixture.ts';

describe('the desktop shell', () => {
  it('keeps the remembered port, else ACC_PORT, else the next free one within the tries', async () => {
    const taken = new Set([4517, 4518]);
    const free = async (p: number) => !taken.has(p);
    expect(await choosePort(null, 4517, 20, free)).toBe(4519);
    expect(await choosePort(4530, 4517, 20, free)).toBe(4530);
    expect(await choosePort(4518, 4517, 20, free)).toBe(4519);
    expect(await choosePort(null, 4517, 1, free)).toBeNull();
  });

  it('starts the server told not to open a browser, on the chosen port, with .env from the data folder when installed', () => {
    const env = childEnv({ PATH: 'x', ACC_PORT: '4517', ELECTRON_RUN_AS_NODE: '1' }, 4519, 'C:\\data\\.env');
    expect(env).toMatchObject({ PATH: 'x', ACC_PORT: '4519', ACC_NO_OPEN: '1', ACC_ENV_FILE: 'C:\\data\\.env', [DESKTOP_SHELL_ENV]: '1' });
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(childEnv({}, 4517, null).ACC_ENV_FILE).toBeUndefined();
  });

  it('hides keys before a line reaches a log, and rotates the shell log at its size', () => {
    const file = path.join(tempDir('shell-log'), 'desktop', 'shell.log');
    appendLog(file, 'key sk-ant-abcdefghijklmnopqrstuvwxyz0123 loaded\n', 20);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('sk-ant-');
    appendLog(file, 'next line\n', 20);
    expect(fs.existsSync(`${file}.1`)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('next line\n');
  });

  it('hides a key a server prints in two pieces, and ends a server that ignores a stop', async () => {
    const dir = tempDir('shell-child');
    const script = path.join(dir, 'child.mjs');
    fs.writeFileSync(script, "process.stdout.write('key sk-ant-abcdefghijklmnopqrstu'); setTimeout(() => process.stdout.write('vwxyz0123456 end' + String.fromCharCode(10)), 300); setInterval(() => {}, 1000);");
    const log = path.join(dir, 'out.log');
    const exits: (number | null)[] = [];
    const child = new ServerChild({ node: process.execPath, main: script, cwd: dir, env: process.env, outputLog: log, logBytes: 1_000_000, stopTimeoutMs: 400 }, { message: () => {}, exit: (code) => { exits.push(code); } });
    child.start();
    await waitFor(async () => fs.existsSync(log), 10_000);
    child.stop(false);
    await waitFor(async () => exits.length > 0, 10_000);
    expect(fs.readFileSync(log, 'utf8')).not.toContain('sk-ant-');
    expect(child.running).toBe(false);
  });

  it('reads back its own state and ignores a wrong shape', () => {
    const dir = tempDir('shell-state');
    expect(readShellState(dir)).toEqual({ port: null, window: null, trayHintShown: false });
    writeShellState(dir, { port: 4519, window: { x: 10, y: 20, width: 1200, height: 800 }, trayHintShown: true });
    expect(readShellState(dir)).toEqual({ port: 4519, window: { x: 10, y: 20, width: 1200, height: 800 }, trayHintShown: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ port: 'evil', window: { width: 'x' }, trayHintShown: 'yes' }));
    expect(readShellState(dir)).toEqual({ port: null, window: null, trayHintShown: false });
  });

  it('accepts node.exe only when its SHA-256 is the one the official list names for it', () => {
    const exe = new TextEncoder().encode('not really node');
    const list = `${'a'.repeat(64)}  win-x64/node.exe.sig\n${sha256(exe)}  win-x64/node.exe\n${'b'.repeat(64)}  node-v26.13.0-x64.msi\n`;
    expect(checksumFor(list, 'win-x64/node.exe')).toBe(sha256(exe));
    expect(checksumFor(list, 'win-x86/node.exe')).toBeNull();
    expect(checksumFor('garbage', 'win-x64/node.exe')).toBeNull();
  });
});

describe('the command line beside the installed app', () => {
  it('finds the app on the port it remembers when ACC_PORT does not answer, and keeps using it', async () => {
    const dir = tempDir('cli-port');
    const server = http.createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    try {
      fs.writeFileSync(path.join(dir, 'token'), 't');
      writeShellState(path.join(dir, 'desktop'), { port, window: null, trayHintShown: false });
      const api = new Api(loadConfig({ ...isolatedEnv(dir), ACC_PORT: '9' }));
      expect(await api.get('/api/health')).toEqual({ ok: true });
      expect(api.base()).toBe(`http://127.0.0.1:${port}`);
      fs.rmSync(path.join(dir, 'desktop'), { recursive: true });
      await expect(new Api(loadConfig({ ...isolatedEnv(dir), ACC_PORT: '9' })).get('/api/health')).rejects.toThrow(/not running at http:\/\/127\.0\.0\.1:9\./);
    } finally { server.close(); }
  });

  it('switches the same login item the app writes, only when it runs beside ERZA.exe', () => {
    const app = tempDir('installed');
    fs.mkdirSync(path.join(app, 'resources', 'node'), { recursive: true });
    fs.writeFileSync(path.join(app, 'ERZA.exe'), '');
    expect(installedApp(path.join(app, 'resources', 'node', 'node.exe'))).toBe(path.join(app, 'ERZA.exe'));
    expect(installedApp(path.join(app, 'node.exe'))).toBeNull();
    const exe = path.join('C:', 'Apps', 'ERZA', 'ERZA.exe');
    expect(loginItemArgs('on', exe)).toEqual(['add', String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, '/v', LOGIN_ITEM.name, '/t', 'REG_SZ', '/d', `"${exe}" --hidden`, '/f']);
    expect(loginItemArgs('off', 'x')[0]).toBe('delete');
  });

  it('lists the licence of every production package and leaves development ones out', () => {
    const root = path.resolve(import.meta.dirname, '../..');
    const names = new Set(shippedPackages(root).map((p) => p.name));
    expect(names.has('hono')).toBe(true);
    expect(names.has('vitest')).toBe(false);
    expect(names.has('electron')).toBe(false);
  });
});

describe('checks in the installed app', () => {
  it('takes the shipped page as up to date when its sources are not there', () => {
    const root = tempDir('installed-root');
    const dist = path.join(root, 'web', 'dist');
    expect(buildState(root, dist)).toBe('missing');
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, 'index.html'), '');
    expect(buildState(root, dist)).toBe('fresh');
  });
});
