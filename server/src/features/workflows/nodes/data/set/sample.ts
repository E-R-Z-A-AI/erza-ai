import type { ConformanceSample } from '../../module.ts';
import { cel, straight, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'label', type: 'data.set', config: { sets: [{ key: 'label', value: cel('"set"') }, { key: 'other', value: cel('state.label == null ? "before" : "after"') }] } }, { label: text(), other: text() }),
  input: {}, expect: { status: 'finished', state: { label: 'set', other: 'before' } },
};
