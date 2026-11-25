import http from 'node:http';
import type { BundleLimits } from '../chat/limits.ts';
import type { RunnerConfig } from '../config.ts';
import type { Readiness } from '../bundle/ready.ts';
import type { Host } from '../host.ts';
import { chatRoutes, type ChatDeps } from './chat-route.ts';
import { hookRoutes, type HookDeps } from './hook-route.ts';
import { addressOf, RateWindow, send, tokenMatches } from './limits.ts';
import { runRoute } from './run-route.ts';
import { widgetRoutes } from './static.ts';

export { tokenMatches } from './limits.ts';

export interface ServeDeps { ready?: () => Readiness; chat?: ChatDeps; widget?: { root: string; limits: BundleLimits | null }; hooks?: HookDeps }

export function serve(host: Host, config: RunnerConfig, deps: ServeDeps = {}): http.Server {
  const rate = new RateWindow(config.rateWindowMs, config.rateLimit);
  const chat = deps.chat ? chatRoutes(deps.chat, config) : null;
  const widget = deps.widget ? widgetRoutes(deps.widget.root, config, deps.widget.limits) : null;
  const hooks = deps.hooks ? hookRoutes(deps.hooks, config) : null;
  return http.createServer(async (req, res) => {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && (path === '/health' || path === '/healthz')) return send(res, 200, { ok: true });
    if (rate.hit(addressOf(req, config.trustedProxies)).limited) return send(res, 429, { error: 'Too many requests; try again later.' });
    if (req.method === 'GET' && path === '/readyz') {
      const state = deps.ready?.() ?? { ready: true, reasons: [] };
      return send(res, state.ready ? 200 : 503, state);
    }
    if (widget?.(req, res, path)) return;
    if (chat && await chat(req, res, path)) return;
    if (hooks && await hooks(req, res, path)) return;
    if (path.startsWith('/admin/')) return send(res, 404, { error: 'Not found.' });
    if (config.httpToken && !tokenMatches(req.headers.authorization, config.httpToken)) return send(res, 401, { error: 'A bearer token is required.' });
    if (req.method === 'POST' && path === '/run') return runRoute(req, res, host, config);
    return send(res, 404, { error: 'POST /run is the only route.' });
  });
}
