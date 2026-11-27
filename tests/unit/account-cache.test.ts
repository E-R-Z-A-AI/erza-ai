import { describe, expect, it } from 'vitest';
import { AccountCache } from '../../server/src/features/routing/accounts.ts';
import type { ProviderAdapter } from '../../server/src/features/sessions/index.ts';

const missing = { descriptor: { id: 'codex' }, account: () => { throw new Error('The Codex executable was not found'); } } as unknown as ProviderAdapter;

describe('the account cache', () => {
  it('keeps an agent whose program is missing as unreadable instead of failing every agent', async () => {
    const cache = new AccountCache(() => [missing], 60_000);
    await cache.warm(['codex'], 1000);
    expect(cache.get('codex')).toMatchObject({ signedIn: null, detail: expect.stringContaining('could not be read') });
  });
});
