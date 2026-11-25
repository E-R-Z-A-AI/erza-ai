import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProvidersResponse } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';

const CANARY = 'sk-erza-setup-canary-0123456789abcdef';

function filesWith(dir: string, text: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name)).filter((f) => fs.readFileSync(f).includes(text));
}

describe.skipIf(process.platform !== 'win32')('setup screen 4: a key', () => {
  it('is kept only in the vault, the test waits for consent, and Run setup again keeps it', async () => {
    const a = makeApp();
    const added = await a.json<ProvidersResponse>('/api/providers', { method: 'POST', body: { label: 'Canary', protocol: 'openai-compatible', baseUrl: 'https://api.canary.invalid/v1', key: { kind: 'none' }, notes: '' } });
    const id = added.body.providers.find((p) => p.label === 'Canary')!.id;
    await a.json('/api/setup', { method: 'PUT', body: { step: 'keys', language: 'ar' } });
    expect((await a.request(`/api/providers/${id}/key`, { method: 'PUT', body: { value: CANARY } })).status).toBe(200);
    expect(await a.services.apiProviders.vault.get(id)).toBe(CANARY);

    const early = await a.request(`/api/providers/${id}/test`, { method: 'POST' });
    expect(early.status).toBe(409);
    expect(((await early.json()) as { error: string }).error).toMatch(/Agree to send requests to api\.canary\.invalid first/);

    await a.json('/api/setup', { method: 'PUT', body: { step: 'project' } });
    expect(filesWith(a.config.dataDir, CANARY)).toEqual([]);

    expect((await a.json('/api/setup/reset', { method: 'POST' })).status).toBe(200);
    expect((await a.json<ProvidersResponse>('/api/providers')).body.providers.some((p) => p.id === id)).toBe(true);
    expect(await a.services.apiProviders.vault.get(id)).toBe(CANARY);
  });
});
