import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChildParseHost, JOB_ENTRY } from '../../server/src/features/files/extract/host.ts';
import type { ParseJob } from '../../server/src/features/files/extract/types.ts';
import { tempDir } from '../support/fixture.ts';

const WINDOWS_REQUIRED = new Set(process.platform === 'win32' ? ['HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'PATH', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'USERDOMAIN', 'USERNAME', 'USERPROFILE', 'WINDIR'] : []);
const LIMITS = { timeoutMs: 4_000, memoryMb: 64, outputChars: 100_000 };
const ok = (text: string) => `process.stdout.write(JSON.stringify({ ok: true, result: { text: ${text}, pages: null, truncated: false, redacted: 0 } }) + '\\n');`;

function setup(script: string, sandbox = () => true) {
  const dir = tempDir('parse-entry');
  const entry = path.join(dir, 'entry.mjs');
  fs.writeFileSync(entry, script);
  const file = path.join(dir, 'input.txt');
  fs.writeFileSync(file, 'input');
  const job: ParseJob = { kind: 'txt', path: file, format: 'text', maxChars: 1_000, maxPages: 1, minPageChars: 1, maxInflatedBytes: 1_000, maxZipEntries: 10 };
  return { host: new ChildParseHost(LIMITS, { entry, sandbox }), job };
}
const parse = (script: string, signal = new AbortController().signal) => { const { host, job } = setup(script); return host.parse(job, signal); };

describe('the parse child host', () => {
  it('kills a reader that spins and one that eats memory; the server lives on and the next job runs (AC-9)', async () => {
    await expect(parse('for (;;) {}')).rejects.toMatchObject({ why: 'timeout' });
    await expect(parse('const a = []; for (;;) a.push(new Array(1e6).fill(Math.random()));')).rejects.toMatchObject({ why: 'memory' });
    expect(await parse(ok('"fine"'))).toMatchObject({ text: 'fine' });
  }, 30_000);

  it('fails closed on no answer, a non-JSON answer, a bad shape, a non-zero exit, a missing entry and an abort (AC-10)', async () => {
    await expect(parse('')).rejects.toMatchObject({ why: 'unreadable' });
    await expect(parse('console.log("partial text")')).rejects.toMatchObject({ why: 'unreadable' });
    await expect(parse('console.log(JSON.stringify({ ok: true, result: { text: 1 } }))')).rejects.toMatchObject({ why: 'unreadable' });
    await expect(parse(`${ok('"text"')} process.exit(3);`)).rejects.toMatchObject({ why: 'unreadable' });
    const { job } = setup('');
    await expect(new ChildParseHost(LIMITS, { entry: path.join(tempDir('none'), 'missing.mjs') }).parse(job, new AbortController().signal)).rejects.toMatchObject({ why: 'unreadable' });
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 300);
    await expect(parse('setInterval(() => {}, 1000);', ctl.signal)).rejects.toMatchObject({ why: 'timeout' });
  }, 30_000);

  it('refuses to read at all when Node cannot sandbox the child', async () => {
    const { job } = setup(ok('"x"'));
    await expect(new ChildParseHost(LIMITS, { sandbox: () => false }).parse(job, new AbortController().signal)).rejects.toMatchObject({ why: 'sandbox' });
  });

  it('the child has no ACC_* or other environment and cannot read outside its job (AC-13)', async () => {
    process.env.ACC_TEST_SECRET_FOR_CHILD = 'leak';
    try {
      const outside = path.resolve(import.meta.dirname, '../../package.json');
      const probe = `import fs from 'node:fs'; let read; try { fs.readFileSync(${JSON.stringify(outside)}); read = 'read'; } catch (e) { read = e.code; } const own = fs.readFileSync(process.argv[2] ? JSON.parse(process.argv[2]).path : '', 'utf8'); ${ok('JSON.stringify({ env: Object.keys(process.env).filter((k) => k !== "GIT_OPTIONAL_LOCKS"), read, own })')}`;
      const r = await parse(probe);
      const seen = JSON.parse(r.text) as { env: string[]; read: string; own: string };
      expect(seen).toMatchObject({ read: 'ERR_ACCESS_DENIED', own: 'input' });
      // Windows' process launcher copies a few system variables (libuv's required list); nothing of ERZA's goes over.
      expect(seen.env.filter((k) => !WINDOWS_REQUIRED.has(k.toUpperCase()))).toEqual([]);
    } finally { delete process.env.ACC_TEST_SECRET_FOR_CHILD; }
  });

  it('job.ts imports only the shared zip, redact and document-text files, its own folder and the reader packages (AC-13)', () => {
    const dir = path.dirname(JOB_ENTRY);
    const allowed = /^(\.\/[\w-]+\.ts|\.\.\/\.\.\/\.\.\/shared\/(zip|redact|office-xml|pdf-text)\.ts|node:\w+|unpdf|htmlparser2|\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/contracts\/files\.ts)$/;
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/from '([^']+)'/g)) {
        expect(m[1], `${path.basename(file)} imports ${m[1]}`).toMatch(allowed);
        if (m[1].startsWith('./')) visit(path.join(dir, m[1]));
      }
    };
    visit(JOB_ENTRY);
    expect(seen.size).toBeGreaterThan(3);
  });
});
