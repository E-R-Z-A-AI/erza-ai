import type http from 'node:http';
import type { ChatReply, Conversations, Caller } from '../chat/conversations.ts';
import { logLine } from '../chat/log.ts';
import { mintToken, readToken } from '../chat/session.ts';
import type { Usage } from '../chat/usage.ts';
import type { RunnerConfig } from '../config.ts';
import { addressOf, HttpError, RateWindow, readJson, send, tokenMatches } from './limits.ts';

export interface ChatDeps { conversations: Conversations; usage: Usage; newSid: () => string }

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

// The widget frame is served by the runner, so its own requests carry the runner's origin; the frame-ancestors policy decides who may embed it.
const ownOrigin = (origin: string, req: http.IncomingMessage): boolean => { try { return new URL(origin).host === req.headers.host; } catch { return false; } };
const originAllowed = (origin: string, req: http.IncomingMessage, config: RunnerConfig): boolean => config.allowedOrigins.includes(origin) || ownOrigin(origin, req);

function corsHeaders(origin: string | undefined, config: RunnerConfig): Record<string, string> {
  return origin && config.allowedOrigins.includes(origin)
    ? { 'access-control-allow-origin': origin, vary: 'origin', 'access-control-allow-headers': 'authorization, content-type, idempotency-key', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-max-age': '600' }
    : {};
}

function callerOf(req: http.IncomingMessage, config: RunnerConfig): Caller {
  const auth = req.headers.authorization;
  const address = addressOf(req, config.trustedProxies);
  if (config.httpToken && tokenMatches(auth, config.httpToken)) return { sid: 'server', address };
  const token = auth?.startsWith('Bearer ') ? auth.slice(7) : '';
  const session = config.sessionSecret && token ? readToken(token, config.sessionSecret) : null;
  if (!session) throw new HttpError(401, 'A valid bearer token or session token is required.');
  const origin = req.headers.origin;
  if (origin && (origin !== session.origin || !originAllowed(origin, req, config))) throw new HttpError(403, 'This origin is not allowed.');
  return { sid: session.sid, address };
}

export function chatRoutes(d: ChatDeps, config: RunnerConfig): (req: http.IncomingMessage, res: http.ServerResponse, path: string) => Promise<boolean> {
  const perAddress = new RateWindow(60_000, config.ratePerAddress);
  const known = (path: string) => path === '/session' || path === '/chat' || path === '/feedback' || path.startsWith('/conversation/') || path === '/usage';

  return async (req, res, path) => {
    if (!known(path)) return false;
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const cors = corsHeaders(origin, config);
    const reply = (status: number, body: unknown, more: Record<string, string> = {}) => send(res, status, body, { ...cors, ...more });
    try {
      if (req.method === 'OPTIONS') { res.writeHead(Object.keys(cors).length ? 204 : 403, cors).end(); return true; }
      if (path === '/usage') {
        if (config.telemetry !== 'aggregate' || !config.usageToken || !tokenMatches(req.headers.authorization, config.usageToken)) return reply(404, { error: 'Not found.' }), true;
        logLine('usage.read');
        return reply(200, d.usage.summary()), true;
      }
      const limit = perAddress.hit(addressOf(req, config.trustedProxies));
      if (limit.limited) throw new HttpError(429, 'Too many requests; try again shortly.', { 'retry-after': String(limit.retryAfterS) });

      if (path === '/session' && req.method === 'POST') {
        if (!origin || !originAllowed(origin, req, config)) throw new HttpError(403, 'This origin is not allowed.');
        const url = new URL(origin);
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.has(url.hostname))) throw new HttpError(403, 'Sessions are only given to https pages.');
        if (!config.sessionSecret) throw new HttpError(503, 'The runner has no RUNNER_SESSION_SECRET, so it cannot give out sessions.');
        const expiresAt = Date.now() + config.sessionTtlMs;
        return reply(200, { token: mintToken({ sid: d.newSid(), origin, exp: expiresAt }, config.sessionSecret), expiresAt }), true;
      }
      const caller = callerOf(req, config);
      if (path === '/chat' && req.method === 'POST') {
        const body = await readJson(req, config);
        const key = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined;
        const conversationId = typeof body.conversationId === 'string' ? body.conversationId : undefined;
        if (body.conversationId !== undefined && !conversationId) throw new HttpError(400, 'conversationId: the id of a conversation, as text.');
        const work = d.conversations.message(caller, body.message, conversationId, key);
        if (!String(req.headers.accept ?? '').includes('text/event-stream')) return reply(200, await work), true;
        await streamed(res, work, cors, config.sseKeepaliveMs);
        return true;
      }
      const match = /^\/conversation\/([^/]+)$/.exec(path);
      if (match && req.method === 'GET') return reply(200, d.conversations.transcript(caller, decodeURIComponent(match[1]!))), true;
      if (path === '/feedback' && req.method === 'POST') {
        const body = await readJson(req, config);
        if (typeof body.conversationId !== 'string') throw new HttpError(400, 'conversationId is required.');
        d.conversations.rate(caller, body.conversationId, body.messageIndex, body.rating);
        return reply(200, { ok: true }), true;
      }
      return reply(404, { error: 'Not found.' }), true;
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (res.headersSent) { res.end(); return true; }
      reply(status, { error: e instanceof HttpError ? e.message : 'The request failed.' }, { ...(e instanceof HttpError ? e.headers : {}), ...(status === 413 || status === 408 ? { connection: 'close' } : {}) });
      return true;
    }
  };
}

// Keep-alive comments hold an open stream while the answer is made; an answer that comes at once is sent without waiting.
async function streamed(res: http.ServerResponse, work: Promise<ChatReply>, cors: Record<string, string>, keepaliveMs: number): Promise<void> {
  let opened = false;
  const open = () => { if (!opened) { opened = true; res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', ...cors }); } };
  const timer = setInterval(() => { open(); res.write(': keepalive\n\n'); }, keepaliveMs);
  try {
    const result = await work;
    open();
    res.write(`event: reply\ndata: ${JSON.stringify(result)}\n\n`);
    res.write(`event: state\ndata: ${JSON.stringify({ conversationId: result.conversationId, status: result.status, awaiting: result.awaiting })}\n\n`);
    res.end();
  } catch (e) {
    if (!opened) throw e;
    res.write(`event: error\ndata: ${JSON.stringify({ error: e instanceof HttpError ? e.message : 'The request failed.', status: e instanceof HttpError ? e.status : 500 })}\n\n`);
    res.end();
  } finally { clearInterval(timer); }
}
