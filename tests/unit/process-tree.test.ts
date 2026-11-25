import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { killProcesses, listDescendants } from '../../server/src/shared/process.ts';

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check: () => boolean, ms: number) => { const end = Date.now() + ms; while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 100)); return check(); };

describe('process tree', () => {
  it('lists what a process started, and stops it by id even after the parent is gone', async () => {
    const grandchild = `setTimeout(() => {}, 120000)`;
    const parent = spawn(process.execPath, ['-e', `const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore', detached: true }); console.log(c.pid); setTimeout(() => {}, 120000);`], { stdio: ['ignore', 'pipe', 'ignore'] });
    let grandPid = 0;
    try {
      grandPid = await new Promise<number>((resolve) => parent.stdout.once('data', (d: Buffer) => resolve(Number(d.toString().trim()))));
      const listed = await listDescendants(parent.pid!, 20_000);
      expect(listed).toContain(grandPid);
      expect(listed).not.toContain(parent.pid);
      parent.kill();
      expect(await until(() => !alive(parent.pid!), 5_000)).toBe(true);
      expect(alive(grandPid)).toBe(true);
      await killProcesses(listed, 20_000);
      expect(await until(() => !alive(grandPid), 5_000)).toBe(true);
    } finally {
      parent.kill();
      if (grandPid && alive(grandPid)) process.kill(grandPid);
    }
  }, 30_000);
});
