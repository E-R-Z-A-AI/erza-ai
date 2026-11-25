import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CodeStepSpec } from '../../server/src/features/executor/code-sandbox.ts';

type Over = Partial<Omit<CodeStepSpec, 'grants' | 'limits'>> & { grants?: Partial<CodeStepSpec['grants']>; limits?: Partial<CodeStepSpec['limits']> };

export const step = (code: string, over: Over = {}): CodeStepSpec => ({
  language: 'javascript', code, minLevel: 2, outputSchema: true,
  ...over,
  grants: { egressHosts: [], readPaths: [], secrets: [], ...over.grants },
  limits: { wallMs: 30_000, memoryMb: 128, outputBytes: 100_000, processes: 24, ...over.limits },
});

export const listen = (body: string) => new Promise<{ server: http.Server; port: number; hits: string[] }>((resolve) => {
  const hits: string[] = [];
  const server = http.createServer((req, res) => { hits.push(req.url ?? ''); res.end(body); }).listen(0, '0.0.0.0', () => resolve({ server, port: (server.address() as AddressInfo).port, hits }));
});

export const GET_VIA_PROXY = `
const http = await import('node:http');
const get = (target) => new Promise((resolve) => {
  http.get(target, { timeout: 8000 }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => resolve({ status: r.statusCode, body: b })); }).on('error', (e) => resolve({ error: e.code ?? e.message }));
});
`;
