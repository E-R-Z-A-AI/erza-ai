import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';
import { ConnectionManager } from '../../server/src/features/connections/manager.ts';
import type { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import type { OAuthFlow } from '../../server/src/features/connections/oauth.ts';
import type { ConnectionStore } from '../../server/src/features/connections/store.ts';
import { harness } from '../support/connectors.ts';

const TOKEN = 'pd-token-0123456789abcdef';
const make = (o: Partial<Parameters<typeof harness>[1]> = {}) => harness('pipedrive', { settings: { company: 'acme' }, creds: { key: TOKEN }, ...o });

describe('pipedrive', () => {
  it('runs every action and the trigger against its recorded answer, with the token in a header only', async () => {
    const h = make();
    const inputs: Record<string, Record<string, unknown>> = { 'create-person': { name: 'Sample Person' }, 'create-deal': { title: 'New deal', value: 1200 }, 'update-deal': { id: 42, status: 'won' }, 'add-note': { content: 'Called back', deal_id: 42 }, 'delete-deal': { id: 42 } };
    for (const [action, input] of Object.entries(inputs)) {
      const out = await h.calls.execute('c1', 'pipedrive', action, input);
      expect(out.ok, action).toBe(true);
    }
    expect(h.seen.every((s) => !s.url.includes(TOKEN) && (s.init?.headers as Record<string, string>)['x-api-token'] === TOKEN)).toBe(true);
    const polled = await h.calls.poll(h.rec, h.def, h.def.triggers[0] as never, undefined);
    expect((polled.body as { data: unknown[] }).data).toHaveLength(1);
  });

  it('the cursor paginator follows next_start, marks the list untrusted, and stops at the page cap', async () => {
    const h = make();
    const out = await h.calls.execute('c1', 'pipedrive', 'list-deals', {});
    expect((out.output as { deals: { id: number }[] }).deals.map((d) => d.id)).toEqual([2, 1, 0]);
    expect(h.seen.map((s) => new URL(s.url).searchParams.get('start'))).toEqual([null, '100']);
    expect(h.def.actions.find((a) => a.id === 'list-deals')?.untrusted).toBe(true);

    let pages = 0;
    const endless = make({ env: { ACC_CONNECTION_ACTION_PAGES: '2' }, fetchFn: async () => { pages += 1; return Response.json({ success: true, data: Array.from({ length: 100 }, (_, i) => ({ id: i })), additional_data: { pagination: { next_start: pages * 100 } } }); } });
    const capped = await endless.calls.execute('c1', 'pipedrive', 'list-deals', {});
    expect(pages).toBe(2);
    expect((capped.output as { deals: unknown[] }).deals).toHaveLength(200);
  });

  it('success false in a 200 answer fails the call, and the token is in no returned or thrown text', async () => {
    const echo = make({ fetchFn: async (_u, init) => Response.json({ success: false, error: `bad token ${(init?.headers as Record<string, string>)['x-api-token']}` }) });
    const out = await echo.calls.execute('c1', 'pipedrive', 'create-deal', { title: 'x' });
    expect(out.ok).toBe(false);
    expect(out.failure).toMatch(/refused: bad token \[hidden\]/);
    expect(JSON.stringify(out)).not.toContain(TOKEN);
    const broken = make({ fetchFn: async () => { throw new TypeError('fetch failed', { cause: { code: `ECONNRESET ${TOKEN}` } }); } });
    const thrown = await broken.calls.execute('c1', 'pipedrive', 'create-deal', { title: 'x' }).catch((e: Error) => e.message);
    expect(String(thrown)).not.toContain(TOKEN);
  });

  it('delete-deal asks first, and a company with a dot, slash or at sign is refused', () => {
    const h = make();
    expect(h.calls.describe('c1', 'pipedrive', 'delete-deal', { id: 42 }).risky).toBe('delete');
    expect(h.calls.describe('c1', 'pipedrive', 'update-deal', { id: 42 }).risky).toBeUndefined();
    const manager = new ConnectionManager({ config: loadConfig({ ACC_DATA_DIR: 'C:/x' }), store: {} as ConnectionStore, catalog: h.catalog as ServiceCatalog, oauth: {} as OAuthFlow });
    for (const bad of ['a.b', 'a/b', 'a@b']) expect(() => manager.setSettings(h.def, { company: bad }), bad).toThrow(/does not look right/);
    expect(manager.setSettings(h.def, { company: 'acme' })).toEqual({ company: 'acme' });
  });
});
