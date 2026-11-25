import type { ConformanceSample } from '../../module.ts';
import { anything, straight, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'ask', type: 'chat.reply_wait', config: { message: 'Hello?', history: 'history', output: 'answer' } }, { history: anything, answer: text(), reply: text() }, { id: 'start', type: 'trigger.chat', config: { reply: 'reply' } }), input: { message: 'hi' }, expect: { status: 'parked' }
};
