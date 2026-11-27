import { describe, expect, it } from 'vitest';
import { makeApp } from '../support/app.ts';

describe('ACC_API_BODY_BYTES', () => {
  it('refuses a JSON body larger than the limit and reads a smaller one', async () => {
    const app = makeApp({ ACC_API_BODY_BYTES: '200' });
    const big = await app.json<{ error: string }>('/api/memory/entries', { method: 'POST', body: { text: 'x'.repeat(500) } });
    expect(big.status).toBe(413);
    expect((await app.json('/api/memory/entries', { method: 'POST', body: { text: 'ok' } })).status).not.toBe(413);
  });
});
