import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['erza-store'], exportable: false, reason: "it reads ERZA's memory, which a client does not have" } };
