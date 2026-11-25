import type { ConformanceSample } from '../../module.ts';
import { straight, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'act', type: 'service.action', config: { connection: 'c1', service: 'gmail', action: 'list-messages', output: 'out' } }, { out: text() }), input: {}, expect: { status: 'finished', state: { out: 'service-says' } }
};
