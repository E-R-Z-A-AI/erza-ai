import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'act', type: 'browser.act', config: { url: 'https://example.com/', actions: [{ do: 'click', target: { role: 'link', name: 'More information' } }], output: 'page' } }, { page: anything }), input: {},
  expect: { status: 'finished', state: { page: { url: 'https://example.com/', title: 'Example', status: 200, content: 'Example page' } } },
};
