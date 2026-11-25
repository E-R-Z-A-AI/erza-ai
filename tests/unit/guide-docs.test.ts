import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { VIEW_IDS, type GuidePageResponse, type GuidePagesResponse } from '../../contracts/api.ts';
import { checkFile, headingSlug, markdownFiles } from '../../scripts/check-links.ts';
import { CONFIG_DOC, CONFIG_SOURCE, configDoc, readKeys } from '../../scripts/gen-config-doc.ts';
import { GUIDE_PAGES, guideRoutes } from '../../server/src/features/guide/index.ts';
import type { Config } from '../../server/src/shared/config.ts';
import { headingSlug as webHeadingSlug } from '../../web/src/shared/slug.ts';

const DOCS = path.resolve(import.meta.dirname, '../../docs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-guide-'));
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

describe('guide route', () => {
  const app = guideRoutes({ config: { docsDir: DOCS, fileLimitChars: 1_000_000 } as Config });

  it('lists the fixed pages and serves one by its slug', async () => {
    const list = await (await app.request('/api/guide')).json() as GuidePagesResponse;
    expect(list.pages.map((p) => p.slug)).toEqual(GUIDE_PAGES.map((p) => p.slug));
    const res = await app.request('/api/guide/getting-started');
    expect(res.status).toBe(200);
    expect(((await res.json()) as GuidePageResponse).text).toMatch(/^# /);
  });

  it('serves every listed file, and every screen has a page for its "?"', () => {
    for (const p of GUIDE_PAGES) expect(fs.existsSync(path.join(DOCS, p.file)), p.file).toBe(true);
    for (const view of VIEW_IDS.filter((v) => v !== 'guide' && v !== 'tasks')) expect(GUIDE_PAGES.some((p) => p.slug === view), view).toBe(true);
  });

  it('refuses anything outside the list, including path traversal', async () => {
    for (const asked of ['nope', '..%2Fpackage.json', '..%2F..%2FREADME.md', '%2e%2e%2fREADME.md', 'screens%2Fhome.md', 'getting-started.md']) {
      expect((await app.request(`/api/guide/${asked}`)).status, asked).toBe(404);
    }
    for (const asked of ['..%2F..%2Fpackage.json', '%2e%2e%2fREADME.md', 'nope.png', '..%5Cgetting-started.md']) {
      expect((await app.request(`/guide-assets/${asked}`)).status, asked).toBe(404);
    }
  });

  it('serves an image that is in docs/assets', async () => {
    const name = fs.readdirSync(path.join(DOCS, 'assets')).find((n) => /\.(png|webp|svg)$/.test(n));
    expect(name).toBeDefined();
    const res = await app.request(`/guide-assets/${name}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^image\//);
  });
});

describe('configuration page', () => {
  it('lists every ACC_* setting the config reads', () => {
    const doc = fs.readFileSync(CONFIG_DOC, 'utf8');
    const named = new Set([...fs.readFileSync(CONFIG_SOURCE, 'utf8').replace(/^\s*\/\/.*$/gm, '').matchAll(/ACC_[A-Z0-9_]*[A-Z0-9]/g)].map((m) => m[0]));
    for (const name of [...named]) if (doc.includes(`${name}_<`)) named.delete(name);
    for (const name of named) expect(doc, name).toContain(`\`${name}\``);
    for (const key of readKeys()) expect(doc, key.name).toContain(`\`${key.name}\``);
    expect(readKeys().length).toBeGreaterThan(named.size - 1);
  });

  it('is up to date with the generator', () => {
    expect(fs.readFileSync(CONFIG_DOC, 'utf8').replace(/\r\n/g, '\n')).toBe(configDoc());
  });
});

describe('link checker', () => {
  it('finds no broken link in the README and docs', () => {
    expect(markdownFiles().flatMap(checkFile)).toEqual([]);
  });

  it('reports a missing file and a missing heading', () => {
    fs.writeFileSync(path.join(scratch, 'a.md'), '# A\n\n## Real heading\n');
    const b = path.join(scratch, 'b.md');
    fs.writeFileSync(b, '[ok](a.md#real-heading) [gone](missing.md) [bad](a.md#nope) ![img](pic.png) `[code](ignored.md)` [web](https://example.com)\n');
    expect(checkFile(b).map((p) => [p.target, p.reason])).toEqual([['missing.md', 'no such file'], ['a.md#nope', 'no such heading'], ['pic.png', 'no such file']]);
  });

  it('makes the same anchors as the in-app guide', () => {
    for (const title of ['Quick start', 'Set up local models (Ollama + whisper.cpp)', 'Why `ERZA`?', 'البحث بالعربية', 'A, B & C']) {
      expect(headingSlug(title)).toBe(webHeadingSlug(title));
    }
  });
});
