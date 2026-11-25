import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['network', 'secrets', 'person'], untrusted: true, reach: (c) => { const { connection, service, action } = c as { connection: string; service: string; action: string }; return { connections: [{ connectionId: connection, scopes: [`service:${service}/${action}`] }] }; }, exportable: false, reason: 'it calls a connected service with tokens kept in the vault of ERZA, which a client does not have' } };
