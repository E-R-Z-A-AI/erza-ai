import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { FormConfig, spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = {
  spec, step, sample,
  traits: {
    needs: [], untrusted: true, exportable: false, reason: 'its form pages are served by ERZA',
    reach: (c) => { const p = FormConfig.safeParse(c); return p.success ? { inbound: p.data.exposure, secrets: p.data.secret ? [p.data.secret] : [] } : { inbound: 'local' }; },
  },
};
