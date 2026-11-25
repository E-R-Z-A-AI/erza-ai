import type { WorkflowPreset } from '../../../../contracts/workflows.ts';
import type { ServiceCatalog } from './catalog.ts';
import type { ConnectionStore } from './store.ts';

const connectionPlaceholder = (service: string) => `{{connection:${service}}}`;
const key = (id: string) => id.replace(/-/g, '_');

// Every action and trigger of every known service, as palette entries; the first usable account of a service is the one a new step starts with.
export function servicePresets(catalog: ServiceCatalog, store: ConnectionStore): WorkflowPreset[] {
  const accounts = store.list().filter((r) => !r.reconnect);
  return catalog.list().flatMap((s) => {
    const mine = accounts.find((r) => r.service === s.id);
    const connection = mine?.id ?? connectionPlaceholder(s.name);
    const connect = { service: s.id, connected: Boolean(mine) };
    const brand = s.brand;
    const actions = s.actions.map((a): WorkflowPreset => {
      const need = a.input.required ?? [];
      return {
        id: `${s.id}.${a.id}`, service: s.name, brand, category: s.category, title: a.title, summary: `${a.summary}${a.risky ? ' Asks you first.' : ''}`, type: 'service.action', connect,
        config: { connection, service: s.id, action: a.id, input: Object.fromEntries(need.map((k) => [k, a.input.properties[k]?.type === 'string' ? '' : a.input.properties[k]?.type === 'array' ? [] : a.input.properties[k]?.type === 'object' ? {} : 0])), output: key(a.id) },
        fields: need.map((k) => ({ path: `input.${k}`, label: a.input.properties[k]?.title ?? k })),
        inputs: Object.keys(a.input.properties).sort((x, y) => Number(need.includes(y)) - Number(need.includes(x))).map((k) => ({ key: k, label: a.input.properties[k]?.title ?? k, required: need.includes(k), hint: a.input.properties[k]?.description ?? null })),
      };
    });
    const triggers = s.triggers.map((t): WorkflowPreset => ({
      id: `${s.id}.trigger.${t.id}`, service: s.name, brand, category: s.category, title: t.title, summary: t.summary, type: 'trigger.service', connect, config: { connection, service: s.id, trigger: t.id }, fields: [],
    }));
    return [...actions, ...triggers];
  });
}
