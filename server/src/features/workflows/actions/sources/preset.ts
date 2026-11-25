import type { WorkflowPreset } from '../../../../../../contracts/workflows.ts';
import { SECRET_REF } from '../../nodes/tool/secret-ref.ts';
import type { ActionDescriptor } from '../port.ts';

const READS = new Set(['GET', 'HEAD']);

export function presetActions(presets: readonly WorkflowPreset[]): ActionDescriptor[] {
  return presets.map((p): ActionDescriptor => {
    const method = String((p.config as { method?: unknown }).method ?? 'GET').toUpperCase();
    const secrets = [...JSON.stringify(p.config).matchAll(SECRET_REF)].length > 0;
    return {
      id: `preset:${p.id}`, title: `${p.service}: ${p.title}`, summary: p.summary, inputSchema: { type: 'object', properties: {} },
      needs: secrets ? ['network', 'secrets'] : ['network'], risk: READS.has(method) ? null : 'send',
      ...(p.type === 'http.request' ? {} : { unavailable: 'Only HTTP presets can be called as actions.' }),
    };
  });
}
