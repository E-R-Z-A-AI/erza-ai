import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';
import { loopReach } from './reach.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['model', 'network', 'erza-store', 'person'], untrusted: true, reach: loopReach, exportable: false, reason: 'it calls the MCP connections kept in ERZA and can pause for an approval in the Inbox, and the runner has neither' } };
