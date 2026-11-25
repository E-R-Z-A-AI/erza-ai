import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type { GuidePageResponse, GuidePagesResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { isWithin, readText } from '../../shared/paths.ts';
import { GUIDE_PAGES } from './pages.ts';

export const GUIDE_ASSET_PATH = '/guide-assets';
const ASSET_TYPES: Record<string, string> = { '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };

// Images are listed once at start; a name outside that list is never joined to a path.
function assetNames(dir: string): Set<string> {
  try {
    return new Set(fs.readdirSync(dir).filter((n) => /^[a-z0-9][a-z0-9.-]*$/i.test(n) && Object.hasOwn(ASSET_TYPES, path.extname(n).toLowerCase())));
  } catch { return new Set(); }
}

export function guideRoutes({ config }: { config: Config }): Hono {
  const app = new Hono();
  const assetsDir = path.join(config.docsDir, 'assets');
  const assets = assetNames(assetsDir);

  app.get('/api/guide', (c) => c.json({ pages: [...GUIDE_PAGES] } satisfies GuidePagesResponse));

  app.get('/api/guide/:slug', (c) => {
    const page = GUIDE_PAGES.find((p) => p.slug === c.req.param('slug'));
    if (!page) return c.json({ error: 'No such guide page.' }, 404);
    const text = readText(config.docsDir, path.join(config.docsDir, page.file), config.fileLimitChars);
    if (text === null) return c.json({ error: `The guide page ${page.file} is missing from this copy of ERZA.` }, 404);
    return c.json({ page, text } satisfies GuidePageResponse);
  });

  app.get(`${GUIDE_ASSET_PATH}/:name`, (c) => {
    const name = c.req.param('name');
    if (!assets.has(name)) return c.text('Not found.', 404);
    const file = path.join(assetsDir, name);
    if (!fs.existsSync(file) || !isWithin(fs.realpathSync.native(assetsDir), fs.realpathSync.native(file))) return c.text('Not found.', 404);
    return c.body(fs.readFileSync(file), 200, { 'Content-Type': ASSET_TYPES[path.extname(name).toLowerCase()] });
  });

  return app;
}
