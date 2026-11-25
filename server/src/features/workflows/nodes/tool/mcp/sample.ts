import type { ConformanceSample } from '../../module.ts';
import { straight, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'call', type: 'tool.mcp', config: { connection: 'shop', tool: 'lookup', output: 'out' } }, { out: text() }), input: {}, expect: { status: 'finished', state: { out: 'tool-says' } }
};
