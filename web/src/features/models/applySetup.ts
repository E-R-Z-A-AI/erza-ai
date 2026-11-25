import type { ModelCategory, ModelsResponse, ProvidersResponse, SetupItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';

export interface SetupOutcome { category: ModelCategory; ok: boolean; detail: string }

// One service at a time through the same endpoints the cards use; a server on this computer is added as a provider first.
async function applyOne(item: SetupItem, added: Map<string, string>): Promise<SetupOutcome> {
  const { choice, category } = item;
  if (!choice) return { category, ok: false, detail: 'Nothing to apply.' };
  try {
    const { label, protocol, baseUrl } = choice.provider;
    let providerId = choice.provider.id ?? added.get(`${protocol} ${baseUrl}`) ?? null;
    if (!providerId) {
      const next = await api<ProvidersResponse>('/api/providers', { method: 'POST', body: { label, protocol, baseUrl, key: { kind: 'none' }, notes: 'Added by Quick setup.' } });
      providerId = next.providers.filter((p) => !p.implicit && p.baseUrl === baseUrl && p.protocol === protocol).at(-1)?.id ?? null;
      if (!providerId) throw new Error('The provider could not be added.');
      added.set(`${protocol} ${baseUrl}`, providerId);
    }
    await api<ModelsResponse>(`/api/models/${category}`, { method: 'PUT', body: { providerId, model: choice.model, enabled: true, ...(choice.dimensions ? { dimensions: choice.dimensions } : {}) } });
    const tested = await api<ModelsResponse>(`/api/models/${category}/test`, { method: 'POST' });
    const health = tested.categories.find((c) => c.category === category)!.health;
    return { category, ok: health.state === 'ok', detail: health.detail };
  } catch (e) {
    return { category, ok: false, detail: (e as Error).message };
  }
}

export async function applySetup(items: SetupItem[]): Promise<SetupOutcome[]> {
  const out: SetupOutcome[] = [];
  const added = new Map<string, string>();
  for (const item of items.filter((i) => i.choice && !i.keep)) out.push(await applyOne(item, added));
  return out;
}
