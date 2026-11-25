import type { StepExecutor } from '../../engine/steps.ts';
import { step as reply } from './reply/step.ts';
import { step as replyWait } from './reply_wait/step.ts';
import { step as handoff } from './handoff/step.ts';

export const STEPS: Record<string, StepExecutor> = {
  'chat.reply': reply,
  'chat.reply_wait': replyWait,
  'chat.handoff': handoff,
};
