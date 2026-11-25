import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'more', type: 'form.page', config: { title: 'One more thing', fields: { email: { type: 'string', format: 'email' } }, output: 'more' } }, { more: anything }, { id: 'start', type: 'trigger.form', config: { title: 'Request' } }),
  input: {}, expect: { status: 'parked' },
};
