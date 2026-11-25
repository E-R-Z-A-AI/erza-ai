import type { NodeModule } from '../../module.ts';
import { PROJECT_TRAITS } from '../../project/shared.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { ...PROJECT_TRAITS, reason: "it moves a card on ERZA's board, which a client does not have" } };
