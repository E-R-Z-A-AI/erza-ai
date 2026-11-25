import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'read', type: 'browser.page', config: { url: 'https://example.com/', extract: 'text', output: 'page' } }, { page: anything }), input: {},
  expect: { status: 'finished', state: { page: { url: 'https://example.com/', title: 'Example', status: 200, content: 'Example page' } } },
};
