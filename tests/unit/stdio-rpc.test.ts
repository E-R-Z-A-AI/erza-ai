import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RpcProcess } from '../../server/src/features/sessions/providers/stdio-rpc.ts';
import { cliCommand } from '../../server/src/shared/cli-binary.ts';
import { tempDir } from '../support/fixture.ts';

const start = (body: string) => {
  const file = path.join(tempDir('stdio-rpc'), 'fake.js');
  fs.writeFileSync(file, body);
  return new RpcProcess(cliCommand(file, []), process.cwd(), () => {}, { name: 'Fake', env: process.env });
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
