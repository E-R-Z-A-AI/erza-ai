import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['network', 'person'], untrusted: true, reach: (c) => ({ connections: [{ connectionId: (c as { connection: string }).connection, scopes: [`tool:${(c as { tool: string }).tool}`] }] }), exportable: false, reason: 'it calls the MCP connections of this computer, which a client does not have' } };
