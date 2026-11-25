import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { contrast } from '../../server/src/features/export/widget/config.ts';
import { chatWorld, RETRIEVAL, templateDefinition, type ChatWorld } from '../support/chat-world.ts';
import { clean, type Serving } from '../support/export-world.ts';
import { tempDir } from '../support/fixture.ts';

let world: ChatWorld;
let source: Awaited<ReturnType<ChatWorld['exported']>>;
const servers: Serving[] = [];
const ORIGIN = 'https://www.acme.test';
beforeAll(async () => { world = await chatWorld(); source = await world.exported(templateDefinition(), [...RETRIEVAL], { widget: { title: 'Acme help', locale: 'ar' } }); }, 240_000);
afterAll(() => world.close());
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => s.stop())); });

const serve = async (env: Record<string, string> = {}) => {
  const s = await world.serve(clean(source.path), { RUNNER_TRUSTED_KEYS: source.publicKey, RUNNER_STATE_DIR: tempDir('widget-state'), ...env });
  servers.push(s);
  return s;
};

describe('the widget served by the runner', () => {
  it('AC-29: /session answers only an allowed origin, CORS names only allowed origins, and the frame carries a frame-ancestors header', async () => {
    const s = await serve({ RUNNER_ALLOWED_ORIGINS: `${ORIGIN},http://localhost:3000` });
    const ok = await fetch(`${s.url}/session`, { method: 'POST', headers: { origin: ORIGIN } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(((await ok.json()) as { token: string }).token).toContain('.');
    for (const bad of ['https://evil.test', 'http://www.acme.test']) {
      const refused = await fetch(`${s.url}/session`, { method: 'POST', headers: { origin: bad } });
      expect(refused.status).toBe(403);
      expect(refused.headers.get('access-control-allow-origin')).toBeNull();
    }
    expect((await fetch(`${s.url}/session`, { method: 'POST' })).status).toBe(403);
    const preflight = await fetch(`${s.url}/chat`, { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect((await fetch(`${s.url}/chat`, { method: 'OPTIONS', headers: { origin: 'https://evil.test' } })).status).toBe(403);
    const frame = await fetch(`${s.url}/widget/frame.html`);
    expect(frame.status).toBe(200);
    expect(frame.headers.get('content-security-policy')).toBe(`default-src 'self'; frame-ancestors ${ORIGIN} http://localhost:3000`);
    expect(frame.headers.get('x-content-type-options')).toBe('nosniff');
    const closed = await serve();
    expect((await fetch(`${closed.url}/widget/frame.html`)).headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  }, 90_000);

  it('serves the loader, frame files and both strings files, refuses anything else, and gives the config only the allowed origin may read cross-origin', async () => {
    const s = await serve({ RUNNER_ALLOWED_ORIGINS: ORIGIN });
    for (const [file, type] of [['loader.js', 'javascript'], ['frame.js', 'javascript'], ['frame.css', 'css'], ['strings.en.json', 'json'], ['strings.ar.json', 'json']] as const) {
      const res = await fetch(`${s.url}/widget/${file}`);
      expect(res.status, file).toBe(200);
      expect(res.headers.get('content-type')).toContain(type);
      expect((await fetch(`${s.url}/widget/${file}`, { headers: { origin: ORIGIN } })).headers.get('access-control-allow-origin')).toBe(ORIGIN);
    }
    expect((await fetch(`${s.url}/widget/..%2Fmanifest.json`)).status).toBe(404);
    expect((await fetch(`${s.url}/widget/manifest.json`)).status).toBe(404);
    expect((await fetch(`${s.url}/widget/loader.js`, { method: 'POST' })).status).toBe(405);
    const config = await fetch(`${s.url}/widget/config.json`, { headers: { origin: ORIGIN } });
    expect(config.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await config.json()).toMatchObject({ title: 'Acme help', locale: 'ar', linkHosts: ['acme.test'], allowedOrigins: [ORIGIN], disclosure: { enabled: true } });
    expect((await fetch(`${s.url}/widget/config.json`, { headers: { origin: 'https://evil.test' } })).headers.get('access-control-allow-origin')).toBeNull();
  }, 90_000);

  it('AC-37: the widget files stay under the size limit and request nothing from another origin', () => {
    const dir = path.join(source.path, 'runner', 'standalone', 'widget');
    const files = fs.readdirSync(dir);
    expect(files).toEqual(expect.arrayContaining(['loader.js', 'frame.html', 'frame.js', 'frame.css', 'strings.en.json', 'strings.ar.json']));
    expect(files.reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0)).toBeLessThan(world.chat.widgetMaxBytes);
    for (const f of files) {
      const body = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(body, f).not.toMatch(/https?:\/\/[a-z0-9-]+\.[a-z]{2,}/i);
      expect(body, f).not.toMatch(/@import|url\(\s*['"]?https?:/i);
    }
    const html = fs.readFileSync(path.join(dir, 'frame.html'), 'utf8');
    for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) expect(m[1]!.startsWith('/widget/')).toBe(true);
  });
});

describe('what the export checks of the widget', () => {
  it('AC-33: a theme under 4.5:1 for text or 3:1 for a control refuses the export, naming the pair', async () => {
    const w = await chatWorld();
    try {
      const weak = { widget: { theme: { fg: '#999999', bg: '#ffffff', border: '#dddddd' } } };
      await expect(w.exported(templateDefinition(), [...RETRIEVAL], weak)).rejects.toThrow(/text \(fg on bg\).*under the 4\.5:1.*control border \(border on bg\).*under the 3:1/s);
      await expect(w.exported(templateDefinition(), [...RETRIEVAL], { widget: { theme: { accent: 'red' } } })).rejects.toThrow(/theme accent: a hex colour/);
    } finally { w.close(); }
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('#0b57d0', '#ffffff')).toBeGreaterThan(4.5);
  }, 120_000);

  it('AC-35: the disclosure line is on by default, and a bundle that turns it off says so in the export summary', async () => {
    expect(JSON.parse(fs.readFileSync(path.join(source.path, 'widget', 'config.json'), 'utf8')).disclosure).toEqual({ enabled: true, text: '' });
    expect(source.summary.chat?.disclosure).toBe(true);
    const w = await chatWorld();
    try {
      const off = await w.exported(templateDefinition(), [...RETRIEVAL], { widget: { disclosure: false } });
      expect(off.summary.chat?.disclosure).toBe(false);
      expect(JSON.parse(fs.readFileSync(path.join(off.path, 'widget', 'config.json'), 'utf8')).disclosure.enabled).toBe(false);
    } finally { w.close(); }
  }, 120_000);
});
