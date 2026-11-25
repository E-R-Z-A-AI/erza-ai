import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../support/fixture.ts';
import { failingReads } from '../support/get-sweep.ts';
import { populate } from '../support/populate.ts';
import { startServer, type ServerProcess } from '../support/server-process.ts';

// The files of the data folder that hold a feature's own state; each is read by a feature when ERZA starts or a screen opens.
const STORES = `workspaces.json workflow-secret-keys.json weekly-reports.json user-packs.json usage-counter.json trial-marks.json taxonomy.json skill-vectors.json skill-sources.json skill-sets.json skill-pins.json skill-merge-outputs.json skill-grow-rejected.json skill-grow-dismissed.json schedules.json rejected.json proposed.json projects.json personas.json personal-handoffs.json packs.json numbers.json models.json models-usage.json model-catalog.json mcp-secrets.json mcp-secret-keys.json mcp-prints.json mcp-policy.json mcp-oauth.json mcp-oauth-keys.json mcp-connections.json mcp-catalog.json ladder.json kit-drafts.json isolation.json inbox-dismissed.json evidence-approvals.json command-rules.json api-providers.json api-provider-keys.json agent-profiles.json agent-probes.json browser-sessions.json settings.json`.split(' ');

const DAMAGE: Record<string, string> = {
  'cut off mid-write': '{"half": [1, 2,',
  empty: '',
  binary: '\u0000\u0001\u0002\ufffd\ufffd',
  'JSON null': 'null',
  'a bare string': '"x"',
  'a list instead of an object': '[]',
};

const running: ServerProcess[] = [];
const start = async (dir: string, env: Record<string, string> = {}) => { const s = await startServer(dir, env); running.push(s); return s; };
afterEach(async () => { await Promise.all(running.splice(0).map((s) => s.stop())); });

describe('a damaged store file', () => {
  for (const [name, content] of Object.entries(DAMAGE)) {
    it(`never stops ERZA from starting or a screen from opening (${name}), and is kept rather than overwritten`, async () => {
      const dir = tempDir('damaged');
      for (const file of STORES) fs.writeFileSync(path.join(dir, file), content);
      const s = await start(dir);
      expect(await failingReads(s)).toEqual([]);
      expect((await s.api('/api/health')).status).toBe(200);
      const aside = fs.readdirSync(dir).filter((n) => n.includes('.unreadable-'));
      const lost = STORES.filter((file) => {
        const kept = fs.existsSync(path.join(dir, file)) && fs.readFileSync(path.join(dir, file), 'utf8') === content;
        return !(kept || aside.some((n) => n.startsWith(`${file}.unreadable-`)));
      });
      expect(lost, 'files neither left as they were nor kept aside').toEqual([]);
    }, 180_000);
  }
});

describe('a damaged structured database', () => {
  const damage: Record<string, (db: string) => void> = {
    'a destroyed control file': (db) => fs.writeFileSync(path.join(db, 'global', 'pg_control'), Buffer.alloc(8192, 7)),
    'a truncated control file': (db) => fs.truncateSync(path.join(db, 'global', 'pg_control'), 100),
    'a garbled version file': (db) => fs.writeFileSync(path.join(db, 'PG_VERSION'), 'garbage'),
    'a garbled write-ahead log': (db) => fs.writeFileSync(path.join(db, 'pg_wal', '000000010000000000000001'), Buffer.alloc(16 * 1024 * 1024, 1)),
    'the whole folder deleted': (db) => fs.rmSync(db, { recursive: true }),
  };

  it('is set aside whole with a message, and a new one starts, for each kind of damage', async () => {
    const source = tempDir('structured-source');
    const first = await start(source);
    await populate(first);
    await first.stop();
    for (const [name, harm] of Object.entries(damage)) {
      const dir = tempDir('structured-damaged');
      fs.cpSync(source, dir, { recursive: true });
      fs.rmSync(path.join(dir, 'structured.lock'), { force: true });
      harm(path.join(dir, 'structured'));
      const s = await start(dir);
      expect((await s.api('/api/workflows')).status, name).toBe(200);
      expect((await s.api('/api/workflows', { method: 'POST', body: { name: 'After' } })).status, name).toBe(201);
      if (name !== 'the whole folder deleted') {
        expect(fs.readdirSync(dir).some((n) => n.startsWith('structured.unreadable-')), name).toBe(true);
        expect(s.output(), name).toContain('could not be opened');
      }
      await s.stop();
    }
  }, 300_000);
});

describe('a damaged session search index', () => {
  it('is rebuilt without an error', async () => {
    const dir = tempDir('damaged-index');
    fs.writeFileSync(path.join(dir, 'session-search.sqlite'), 'not a database');
    const s = await start(dir);
    expect((await s.api('/api/session-search/index')).status).toBe(200);
    expect(s.output()).not.toContain('could not be indexed');
  });
});
