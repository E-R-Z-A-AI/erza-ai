import type { ConformanceSample } from '../../module.ts';
import { anything, around, edge, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around([{ id: 'staff', type: 'chat.handoff', config: { history: 'history' } }], [edge('start', 'staff'), edge('staff', 'end', 'back'), edge('staff', 'end', 'timeout'), edge('staff', 'end', 'unavailable')], { history: anything, reply: text() }, { id: 'start', type: 'trigger.chat', config: { reply: 'reply' } }), input: { message: 'I want a person' }, expect: { status: 'parked' },
};
