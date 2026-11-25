import fs from 'node:fs';
import path from 'node:path';
import type { Context, Handler } from 'hono';
import type { Config } from './shared/config.ts';
import { resolveInside } from './shared/paths.ts';

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json' };

const PAIR_PROMPT = '<!doctype html><meta charset="utf-8"><title>ERZA</title><meta name="viewport" content="width=device-width"><body style="font:16px system-ui;margin:3rem auto;max-width:32rem;padding:0 1rem"><h1>ERZA</h1><p>This browser is not paired. Run <code>erza open</code> (or <code>npm run erza -- open</code>) in a terminal to open ERZA here.</p>';

// The built web app; the page holds no credential, and a browser that is not paired is only told how to pair.
export function webShell(config: Config, authed: (c: Context) => boolean): Handler {
  return (c) => {
    if (!authed(c)) return c.html(PAIR_PROMPT, 401);
    let rel = '';
    try { rel = decodeURIComponent(c.req.path).replace(/^\/+/, ''); } catch { /* malformed escape: serve the app shell */ }
    if (rel && !rel.includes('\0')) {
      try {
        const file = resolveInside(config.webDist, rel);
        if (fs.existsSync(file) && fs.statSync(file).isFile()) {
          return c.body(fs.readFileSync(file), 200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
        }
      } catch { /* fall through to the app shell */ }
    }
    const index = path.join(config.webDist, 'index.html');
    if (!fs.existsSync(index)) return c.text('The web app is not built yet. Run "npm run build", or use "npm run dev" during development.', 503);
    return c.html(fs.readFileSync(index, 'utf8'));
  };
}
