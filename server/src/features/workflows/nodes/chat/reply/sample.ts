import type { ConformanceSample } from '../../module.ts';
import { anything, straight, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'say', type: 'chat.reply', config: { message: 'Hello', history: 'history' } }, { history: anything, reply: text() }, { id: 'start', type: 'trigger.chat', config: { reply: 'reply' } }), input: { message: 'hi' }, expect: { status: 'finished' }
};
