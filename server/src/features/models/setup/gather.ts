import { MODEL_CATEGORIES, PROVIDER_PROTOCOLS, type ModelCategory, type SetupCurrent, type SetupResponse, type SetupSource } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { hostOf, isLocal } from '../../../shared/place.ts';
import { detectLocal } from '../../api-providers/index.ts';
import type { ModelFamily } from '../families.ts';
import type { ModelServices } from '../services.ts';
import { protocolsFor } from '../settings.ts';
import { detectMachine } from './machine.ts';
import { recommend, type SetupHost } from './recommend.ts';

// Reads what this computer has: its model servers, the providers ERZA holds and whether each answers, and what each service uses now.
export async function setupFor({ config, models, families, where, arabic }: { config: Config; models: ModelServices; families: ModelFamily[]; where?: 'local' | 'cloud'; arabic?: boolean }): Promise<SetupResponse> {
  const { registry, presets } = models.providers;
  const [machine, servers] = await Promise.all([detectMachine(config), detectLocal(registry.list(), presets, PROVIDER_PROTOCOLS, config)]);
  const hosts: SetupHost[] = servers.map((s) => ({ id: s.providerId, label: s.providerId ? s.label : s.preset?.label ?? s.label, protocol: s.protocol, baseUrl: s.baseUrl, local: true, host: new URL(s.baseUrl).host, running: s.running, models: s.models.map((m) => ({ id: m.id, bytes: m.bytes, chat: m.chat })) }));
  const sources: SetupSource[] = servers.map((s) => ({ label: s.providerId ? s.label : s.preset?.label ?? s.label, protocol: s.protocol, local: true, running: s.running, models: s.models.length, note: s.running ? (s.providerId ? 'Added to ERZA.' : 'Running here; not added to ERZA yet.') : s.problem ?? 'Not running.' }));
  for (const p of registry.list().filter((x) => !isLocal(x.baseUrl))) {
    const listed = await models.providers.models(p.id, false);
    const keyOk = models.providers.keyState(p) !== 'env-missing' && (p.key.kind !== 'stored' || models.providers.keyState(p) === 'stored');
    const running = keyOk && !listed.problem && !!registry.consent(p.id);
    hosts.push({ id: p.id, label: p.label, protocol: p.protocol, baseUrl: p.baseUrl, local: false, host: hostOf(p.baseUrl), running, models: listed.models.map((id) => ({ id, bytes: null, chat: true })) });
    sources.push({ label: p.label, protocol: p.protocol, local: false, running, models: listed.models.length, note: !keyOk ? 'Its key is missing.' : !registry.consent(p.id) ? 'Waiting for your OK to send requests there.' : listed.problem ?? 'The key works.' });
  }
  const current = Object.fromEntries(MODEL_CATEGORIES.map((category): [ModelCategory, SetupCurrent | null] => {
    const { settings, host, problem } = models.status(category);
    if (!settings.adapter || !host) return [category, null];
    const provider = models.settings.provider(category);
    return [category, { providerId: settings.providerId, label: provider?.label ?? host, model: settings.model, ready: problem === null }];
  })) as Record<ModelCategory, SetupCurrent | null>;
  const usesCloud = MODEL_CATEGORIES.some((c) => { const s = models.status(c); return s.cloud && s.consent; });
  const answers = { where: where ?? (usesCloud ? 'cloud' : 'local'), arabic: arabic ?? true } as const;
  const items = recommend({ machine, answers, hosts, current, families, ramShare: config.setupRamShare, serves: (category, protocol) => protocolsFor(category).includes(protocol) });
  return { machine, answers, sources, items };
}
