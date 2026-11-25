import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'fetch', type: 'http.request', config: { method: 'GET', url: 'https://example.com/ping', output: 'out' } }, { out: anything }), input: {}, expect: { status: 'finished', state: { out: { status: 200, ok: true, headers: {}, body: { fine: true } } } }
};
