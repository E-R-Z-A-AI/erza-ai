import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { toFixture } from '../../server/src/features/connections/sdk/testing/record.ts';
import { redactSecrets } from '../../server/src/shared/redact.ts';

const SECRET = 'live-token-0123456789abcdef';

describe('recording a live answer as a fixture', () => {
  it('replaces the secret in every form, mail addresses, token-shaped values and credential fields, and keeps only named headers', () => {
    const headers: Record<string, string> = { 'content-type': 'application/json', 'x-restli-id': 'urn:li:share:1', 'set-cookie': `s=${SECRET}`, 'x-other': 'no' };
    const fx = toFixture({
      url: `https://acme.pipedrive.com/api/v1/deals?api_token=${SECRET}&limit=100`, method: 'get', status: 200, headers: (h) => headers[h], keepHeaders: ['x-restli-id'],
      body: { data: [{ owner: 'anna@example.org', note: `echo ${encodeURIComponent(SECRET)} and ${Buffer.from(SECRET).toString('base64')}`, access_token: 'whatever', other: 'sk-abcdefghijklmnopqrstuvwx' }] },
      secrets: [SECRET],
    });
    const text = JSON.stringify(fx);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(encodeURIComponent(SECRET));
    expect(text).not.toContain('anna@example.org');
    expect(text).not.toContain('sk-abcdefghijklmnopqrstuvwx');
    expect(fx.request).toEqual({ method: 'GET', path: '/api/v1/deals', query: { limit: '100' } });
    expect(fx.response.headers).toEqual({ 'content-type': 'application/json', 'x-restli-id': 'urn:li:share:1' });
    expect((fx.response.body as { data: Record<string, string>[] }).data[0]!.access_token).toBe('[hidden]');
    expect(fx.source).toBe('live');
  });

  it('replaces a key the service carries in the path', () => {
    const bot = `123456:${SECRET}`;
    const fx = toFixture({ url: `https://bot.example/bot${bot}/sendMessage`, method: 'post', status: 200, headers: () => undefined, keepHeaders: [], body: { ok: true }, secrets: [bot] });
    expect(JSON.stringify(fx)).not.toContain(SECRET);
    expect(fx.request.path).toBe('/bot[hidden]/sendMessage');
    const hook = toFixture({ url: `https://discord.com/api/webhooks/42/${SECRET}`, method: 'post', status: 204, headers: () => undefined, keepHeaders: [], body: null, secrets: [SECRET] });
    expect(hook.request.path).toBe('/api/webhooks/42/[hidden]');
  });

  it('no committed fixture holds a token-shaped value', () => {
    const dir = path.join(import.meta.dirname, '../fixtures/connectors');
    const files = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => redactSecrets(fs.readFileSync(path.join(dir, f), 'utf8')).redacted > 0)).toEqual([]);
  });

  it('the recorder refuses to run unless a person runs it by hand with --live', () => {
    const script = path.join(import.meta.dirname, '../../scripts/connectors-record.ts');
    const run = spawnSync(process.execPath, [script, 'pipedrive', 'list-deals', '{}', '--secret', 'key=PD_TOKEN'], { encoding: 'utf8', env: { ...process.env, PD_TOKEN: SECRET } });
    expect(run.status).toBe(2);
    expect(run.stderr).toMatch(/Run it by hand/);
    const piped = spawnSync(process.execPath, [script, '--live', 'pipedrive', 'list-deals', '{}', '--secret', 'key=PD_TOKEN'], { encoding: 'utf8', env: { ...process.env, PD_TOKEN: SECRET }, stdio: ['pipe', 'pipe', 'pipe'] });
    expect(piped.status).toBe(2);
  });
});
