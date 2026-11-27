import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RpcProcess } from '../../server/src/features/sessions/providers/stdio-rpc.ts';
import { cliCommand } from '../../server/src/shared/cli-binary.ts';
import { tempDir } from '../support/fixture.ts';

const start = (body: string) => {
  const file = path.join(tempDir('stdio-rpc'), 'fake.js');
  fs.writeFileSync(file, body);
  return new RpcProcess(cliCommand(file, []), process.cwd(), () => {}, { name: 'Fake', tailChars: 2000, env: process.env, stopGraceMs: 2_000 });
};

describe('RpcProcess', () => {
  it('rejects a call made after the process has gone, instead of waiting forever', async () => {
    const rpc = start('process.exit(0);');
    await rpc.exited;
    await expect(rpc.call('turn/start', {})).rejects.toThrow(/Fake stopped/);
  }, 15_000);

  it('survives a notification handler that throws and still answers calls', async () => {
    const rpc = start("console.log(JSON.stringify({ method: 'boom', params: {} })); process.stdin.on('data', (d) => { const m = JSON.parse(String(d)); console.log(JSON.stringify({ id: m.id, result: { ok: true } })); });");
    rpc.onNotification = () => { throw new Error('bad shape'); };
    expect(await rpc.call('ping', {}, 5_000)).toEqual({ ok: true });
    rpc.close();
  }, 15_000);
});

describe('RpcProcess.close', () => {
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  it('stops a child that ignores the polite signal, without blocking the event loop', async () => {
    const rpc = start("process.on('SIGTERM', () => {}); console.log(JSON.stringify({ method: 'up', params: { pid: process.pid } })); setInterval(() => {}, 1000);");
    const pid = await new Promise<number>((resolve) => { rpc.onNotification = (_m, p) => resolve(p.pid as number); });
    const began = Date.now();
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    rpc.close();
    await rpc.exited;
    clearInterval(timer);
    expect(alive(pid)).toBe(false);
    expect(ticks).toBeGreaterThan((Date.now() - began) / 50);
  }, 20_000);
});
