import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['erza-store', 'person'], exportable: false, reason: "it offers a memory to ERZA's Inbox, which a client does not have" } };
