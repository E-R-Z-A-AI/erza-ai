import type { AgentProfile, LocalServer, ProviderMode, ProviderPreset } from '../../../../contracts/api.ts';
import { isLocal } from '../../shared/place.ts';
import { openAiBase } from '../api-providers/index.ts';
import type { ResolvedProfile } from '../sessions/index.ts';
import { RUNTIME_ENDPOINT, type ProviderLookup } from './store.ts';
import type { ProbeLog } from './probes.ts';

export const LOCAL_PREFIX = 'local:';

// The server is named by its provider id, or by its preset's id when it was found at the preset's usual address.
const serverKey = (s: LocalServer) => s.providerId ?? s.preset?.id ?? null;

// Chat models on this computer that say they call tools, listed as Codex profiles without being added by hand.
// Embedding and OCR-only models never say "completion", and a server that does not report tools lists none.
export class LocalAgents {
  private readonly servers: () => Promise<LocalServer[]>;
  private readonly presets: ProviderPreset[];
  private readonly provider: ProviderLookup;
  private readonly probes: ProbeLog;
  private readonly home: () => string;
  private readonly ollamaContext: number;

  constructor(servers: () => Promise<LocalServer[]>, presets: ProviderPreset[], provider: ProviderLookup, probes: ProbeLog, home: () => string, ollamaContext = 0) {
    this.ollamaContext = ollamaContext;
    this.servers = servers;
    this.presets = presets;
    this.provider = provider;
    this.probes = probes;
    this.home = home;
  }

  async list(modes: ProviderMode[], available: boolean): Promise<AgentProfile[]> {
    const servers = await this.servers().catch(() => []);
    return servers.filter((s) => s.running && serverKey(s)).flatMap((s) => {
      const base = openAiBase(s.protocol, s.baseUrl);
      return s.models.filter((m) => m.chat && m.tools === true).map((m): AgentProfile => {
        const probe = this.probes.get(base, m.id);
        return {
          id: `${LOCAL_PREFIX}${serverKey(s)}:${m.id}`, label: m.id, runtime: 'codex', model: m.id, local: true, service: s.label,
          description: `${m.id} on this computer, through ${s.label}, driven by the Codex runtime.`,
          modes, available, problem: available ? null : 'This bridge does not provide the Codex runtime.', builtin: false, discovered: true, ...(probe ? { probe } : {}),
        };
      });
    });
  }

  // Synchronous like every resolve: the address comes from the registry or the preset, never from a listing.
  resolve(id: string): ResolvedProfile | null {
    const rest = id.slice(LOCAL_PREFIX.length);
    const cut = rest.indexOf(':');
    if (cut <= 0 || cut === rest.length - 1) return null;
    const key = rest.slice(0, cut);
    const model = rest.slice(cut + 1);
    const server = this.provider(key) ?? this.presets.find((p) => p.id === key && p.local);
    // Only an address on this computer: a cloud provider needs the person's consent, which a profile of their own carries.
    if (!server || !isLocal(server.baseUrl) || !RUNTIME_ENDPOINT.codex!.protocols.includes(server.protocol)) return null;
    const baseUrl = openAiBase(server.protocol, server.baseUrl);
    const home = this.home();
    if (server.protocol === 'ollama' && this.ollamaContext > 0) {
      const derived = `${model}-erza${Math.round(this.ollamaContext / 1024)}k`;
      return { id, runtime: 'codex', model: derived, launch: { baseUrl, contextWindow: this.ollamaContext, ollama: { base: server.baseUrl.replace(/\/+$/, ''), model: derived, from: model, numCtx: this.ollamaContext }, ...(home ? { home } : {}) } };
    }
    const context = this.probes.get(baseUrl, model)?.context;
    return { id, runtime: 'codex', model, launch: { baseUrl, ...(context ? { contextWindow: context } : {}), ...(home ? { home } : {}) } };
  }
}
