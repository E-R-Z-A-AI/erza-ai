import type { ConformanceSample } from '../../module.ts';
import { text, triggered } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: triggered({ id: 'start', type: 'trigger.chat', config: { reply: 'reply' } }, { reply: text() }), input: { message: 'hi' }, expect: { status: 'finished' }
};
