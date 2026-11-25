import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BundleLimits } from '../chat/limits.ts';
import type { RunnerConfig } from '../config.ts';
import { send } from './limits.ts';

const DIR = fileURLToPath(new URL('../widget/', import.meta.url));
const FILE = /^(loader\.js|frame\.html|frame\.js|frame\.css|strings\.[a-z]{2,8}\.json)$/;
const TYPES: Record<string, string> = { '.js': 'text/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };

// The widget is served as the bundle shipped it; only the frame carries a policy that decides who may embed it.
export function widgetRoutes(root: string, config: RunnerConfig, limits: BundleLimits | null): (req: http.IncomingMessage, res: http.ServerResponse, path: string) => boolean {
  const ancestors = config.allowedOrigins.length ? config.allowedOrigins.join(' ') : "'none'";
  return (req, res, route) => {
    if (!route.startsWith('/widget/')) return false;
    if (req.method !== 'GET') { send(res, 405, { error: 'GET only.' }); return true; }
    const name = route.slice('/widget/'.length);
    const base = { 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache', 'referrer-policy': 'strict-origin' };
    if (name === 'config.json') {
      let file: Record<string, unknown>;
      try { file = JSON.parse(fs.readFileSync(path.join(root, 'widget', 'config.json'), 'utf8')) as Record<string, unknown>; } catch { send(res, 404, { error: 'This delivery has no widget.' }); return true; }
      const origin = req.headers.origin;
      const cors: Record<string, string> = typeof origin === 'string' && config.allowedOrigins.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'origin' } : {};
      send(res, 200, { ...file, linkHosts: limits?.linkHosts ?? [], allowedOrigins: config.allowedOrigins }, { ...base, ...cors });
      return true;
    }
    if (!FILE.test(name)) { send(res, 404, { error: 'Not found.' }); return true; }
    let body: Buffer;
    try { body = fs.readFileSync(path.join(DIR, name)); } catch { send(res, 404, { error: 'Not found.' }); return true; }
    const origin = req.headers.origin;
    const cors: Record<string, string> = typeof origin === 'string' && config.allowedOrigins.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'origin' } : {};
    const policy = name === 'frame.html' ? { 'content-security-policy': `default-src 'self'; frame-ancestors ${ancestors}` } : {};
    res.writeHead(200, { 'content-type': TYPES[path.extname(name)]!, ...base, ...cors, ...policy }).end(body);
    return true;
  };
}
