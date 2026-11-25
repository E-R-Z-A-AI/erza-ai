import http from 'node:http';
import type { Conversations } from '../chat/conversations.ts';
import type { FeedbackFile } from '../chat/feedback.ts';
import { logLine } from '../chat/log.ts';
import type { Usage } from '../chat/usage.ts';
import type { RunnerConfig } from '../config.ts';
import type { EvalResult } from '../evals.ts';
import { addressOf, RateWindow, send, tokenMatches } from './limits.ts';

// staff: pairing of the Telegram staff group, present only when the bundle answers on Telegram.
export interface AdminDeps { conversations: Conversations; usage: Usage; feedback: () => FeedbackFile; evals: () => Promise<EvalResult>; staff?: { pair: () => { code: string; expiresAt: number }; unpair: () => Promise<boolean> } }

// The client's staff read counts and conversations here; without the token every route answers 404, as if it were not there.
export function adminServer(d: AdminDeps, config: RunnerConfig): http.Server {
  let running = false;
  const rate = new RateWindow(config.rateWindowMs, config.rateLimit);
  return http.createServer(async (req, res) => {
    const path = (req.url ?? '').split('?')[0]!;
    const missing = () => send(res, 404, { error: 'Not found.' });
    if (!config.adminToken) return missing();
    if (rate.hit(addressOf(req, config.trustedProxies)).limited) return send(res, 429, { error: 'Too many requests; try again later.' });
    if (!path.startsWith('/admin/') || !tokenMatches(req.headers.authorization, config.adminToken)) return missing();
    if (req.method === 'GET' && path === '/admin/usage') { logLine('admin.read', { what: 'usage' }); return send(res, 200, d.usage.summary()); }
    if (req.method === 'GET' && path === '/admin/conversations') { logLine('admin.read', { what: 'conversations' }); return send(res, 200, { conversations: d.conversations.list() }); }
    if (req.method === 'GET' && path === '/admin/feedback.json') { logLine('admin.read', { what: 'feedback' }); return send(res, 200, d.feedback(), { 'content-disposition': 'attachment; filename="feedback.json"' }); }
    if (req.method === 'POST' && path === '/admin/evals/run') {
      if (running) return send(res, 409, { error: 'An eval run is already going.' });
      running = true;
      try {
        const result = await d.evals();
        logLine('admin.evals', { passed: result.passed, failed: result.failed.length });
        return send(res, 200, result);
      } catch { return send(res, 500, { error: 'The eval run failed.' }); } finally { running = false; }
    }
    if (d.staff && req.method === 'POST' && path === '/admin/telegram/staff-pairing') { logLine('admin.staff', { what: 'pairing' }); return send(res, 200, d.staff.pair()); }
    if (d.staff && req.method === 'DELETE' && path === '/admin/telegram/staff') { const was = await d.staff.unpair(); logLine('admin.staff', { what: 'unpaired' }); return was ? send(res, 200, { ok: true }) : missing(); }
    const match = /^\/admin\/conversations\/([^/]+)$/.exec(path);
    if (!match) return missing();
    const id = decodeURIComponent(match[1]!);
    if (req.method === 'GET') {
      const found = d.conversations.read(id);
      if (!found) return missing();
      logLine('admin.read', { conversation: id });
      return send(res, 200, found);
    }
    if (req.method === 'DELETE') {
      if (!d.conversations.erase(id)) return missing();
      logLine('admin.deleted', { conversation: id });
      return send(res, 200, { ok: true });
    }
    return missing();
  });
}
