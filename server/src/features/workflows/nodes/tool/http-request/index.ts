import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['network', 'secrets'], exportable: true, exportBlocker: (c) => ((c as { save?: unknown; upload?: unknown }).save || (c as { upload?: unknown }).upload ? 'it moves files, and an exported runner has no file store' : null) } };
