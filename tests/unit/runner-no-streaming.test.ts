import type http from 'node:http';
import type net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Conversations } from '../../server/src/features/workflows/standalone/chat/conversations.ts';
import { Usage } from '../../server/src/features/workflows/standalone/chat/usage.ts';
import { runnerConfig } from '../../server/src/features/workflows/standalone/config.ts';
import type { Host } from '../../server/src/features/workflows/standalone/host.ts';
import { serve } from '../../server/src/features/workflows/standalone/http/server.ts';
import { tempDir } from '../support/fixture.ts';

const open: http.Server[] = [];
afterEach(() => { for (const s of open.splice(0)) { s.closeAllConnections(); s.close(); } });

describe('AC-41 as decided: no partial model text reaches a visitor', () => {
  it('an event stream carries keep-alives, then the whole guarded reply once, and never a token event', async () => {
    const reply = { conversationId: 'c1', status: 'waiting', reply: 'The whole checked answer.', replies: ['The whole checked answer.'], citations: [], awaiting: true, failure: null, refused: false };
    const conversations = { message: () => new Promise((r) => setTimeout(() => r(reply), 120)) } as unknown as Conversations;
    const config = runnerConfig({ RUNNER_HTTP_TOKEN: 'server-token-1', RUNNER_SSE_KEEPALIVE_MS: '20' });
    const server = serve({} as Host, config, { chat: { conversations, usage: new Usage(tempDir('nostream'), 1), newSid: () => 's' } });
    open.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const res = await fetch(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}/chat`, { method: 'POST', headers: { authorization: 'Bearer server-token-1', accept: 'text/event-stream', 'content-type': 'application/json' }, body: JSON.stringify({ message: 'hi' }) });
    const body = await res.text();
    expect(body).toContain(': keepalive');
    expect(body).not.toContain('event: token');
    expect(body.match(/event: reply/g)).toHaveLength(1);
    expect(body.indexOf('The whole checked answer.')).toBeGreaterThan(body.lastIndexOf(': keepalive'));
  });
});
