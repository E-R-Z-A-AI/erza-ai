import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec, usesV2, WebhookConfig } from './spec.ts';
import { step } from './step.ts';

const parsed = (c: unknown) => WebhookConfig.safeParse(c);

export const node: NodeModule = {
  spec, step, sample,
  traits: {
    needs: ['secrets'], untrusted: true, exportable: true,
    // The runner takes only signed POST calls answered at once; it would read any other mode's secret as a signing key.
    exportBlocker: (c) => { const p = parsed(c); if (!p.success) return 'its settings are not valid'; return usesV2(p.data) ? 'the runner takes only signed POST webhooks answered at once, not token, service, GET, wait-for-reply or exposed ones' : null; },
    reach: (c) => { const p = parsed(c); return p.success ? { inbound: p.data.exposure, secrets: p.data.secret ? [p.data.secret] : [], ...(p.data.connection ? { connections: [{ connectionId: p.data.connection, scopes: [] }] } : {}) } : { inbound: 'local', secrets: [] }; },
  },
};
