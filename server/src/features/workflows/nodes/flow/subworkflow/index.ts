import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';
import { childReach } from '../child-reach.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['erza-store'], reach: childReach, exportable: false, reason: "it needs ERZA's stored runs and other workflows" } };
