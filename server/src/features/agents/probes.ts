import type { AgentProbeRecord, AgentProbeResponse } from '../../../../contracts/api.ts';
import type { Store } from '../../shared/store.ts';

const FILE = 'agent-probes.json';
const key = (baseUrl: string, model: string) => `${baseUrl.replace(/\/+$/, '')}|${model}`;

// The last tool test of each model at each address, so the picker can say tested or not without asking the model again.
export class ProbeLog {
  private readonly store: Store;
  private items: Record<string, AgentProbeRecord>;

  constructor(store: Store) {
    this.store = store;
    try {
      const raw = store.readJson<{ probes?: unknown }>(FILE, { probes: {} }).probes;
      this.items = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, AgentProbeRecord> : {};
    } catch {
      store.quarantine(FILE);
      this.items = {};
    }
  }

  get(baseUrl: string, model: string): AgentProbeRecord | undefined { return this.items[key(baseUrl, model)]; }

  set(baseUrl: string, model: string, result: AgentProbeResponse): AgentProbeRecord {
    const kept = { ...result, at: new Date().toISOString() };
    this.items[key(baseUrl, model)] = kept;
    this.store.writeJson(FILE, { probes: this.items });
    return kept;
  }
}
