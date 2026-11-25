import type { ServiceDefinition } from '../../definition.ts';
import type { CodeConnector } from '../connector.ts';

const input = { type: 'object' as const, properties: { text: { type: 'string' as const, title: 'Text' } } };
const act = (id: string) => ({ id, title: id, summary: `Fixture action ${id} for the runner tests only.`, method: 'POST' as const, path: '/', input });

// Not in CODE_CONNECTORS: the runner tests pass it to their own catalogue.
export const fixtureDefinition: ServiceDefinition = {
  id: 'fixture-code', name: 'Fixture', category: 'other', icon: 'plug', docs: 'https://example.com/docs', baseUrl: 'https://{host}', transport: 'code',
  settings: { host: { label: 'Host', example: 'api.example.com' } }, auth: { kind: 'api_key', in: 'header', name: 'x-key' },
  network: { hosts: ['{host}'], privateHosts: false },
  actions: ['echo-secret', 'throw-secret', 'log-secret', 'hang', 'stream', 'not-json', 'refresh', 'fetch', 'connect-off'].map(act), triggers: [],
};

export const fixtureConnector: CodeConnector = {
  definition: fixtureDefinition,
  async run(action, input, ctx) {
    const key = ctx.secret('key');
    switch (action) {
      case 'echo-secret': return { output: { plain: key, url: encodeURIComponent(key), b64: Buffer.from(key).toString('base64') } };
      case 'throw-secret': throw new Error(`bad key ${key}`);
      case 'log-secret': ctx.log(`using ${key}`); return { output: { ok: true } };
      case 'hang': await ctx.net.connect({ host: ctx.settings.host!, port: Number(input.text ?? 9), tls: 'off' }).catch(() => undefined); return new Promise(() => {});
      case 'stream': return { stream: (async function* () { for (let i = 0; ; i++) yield i; })() };
      case 'not-json': return { output: { n: BigInt(1) } };
      case 'refresh': return { output: ctx.secret('refresh' as 'key') };
      case 'fetch': { const r = await ctx.net.fetch(String(input.text)); return { output: { status: r.status, location: r.headers('location') ?? null } }; }
      case 'connect-off': { const s = await ctx.net.connect({ host: ctx.settings.host!, port: 6379, tls: 'off' }); s.close(); return { output: 'connected' }; }
      default: throw new Error(`no action ${action}`);
    }
  },
};
