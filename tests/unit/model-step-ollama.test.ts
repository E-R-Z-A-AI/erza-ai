import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { languageModel } from '../../server/src/features/workflows/engine/model-provider.ts';

describe('a model step on a local Ollama profile', () => {
  let server: http.Server | null = null;
  afterEach(() => new Promise((r) => (server ? server.close(r) : r(null))));

  const profiles = (base: string) => ({ resolve: (id: string) => ({ id, runtime: 'codex', model: 'tiny-erza32k', launch: { baseUrl: `${base}/v1`, ollama: { base, model: 'tiny-erza32k', from: 'tiny', numCtx: 32768 } } }) as never });

  it('creates the larger-context model before the call, as a session does', async () => {
    const seen: string[] = [];
    server = http.createServer((req, res) => {
      seen.push(`${req.url}`);
      res.statusCode = req.url === '/api/show' ? 404 : 200;
      res.end('{}');
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await languageModel({ profiles: profiles(base), env: {}, providerKey: async () => undefined, ollamaTimeoutMs: 5_000 }, 'local:x:tiny');
    expect(seen).toEqual(['/api/show', '/api/create']);
  });
});
