export interface ConversationSteps {
  // The words said, or null when nothing was.
  listen(signal: AbortSignal): Promise<string | null>;
  // Asks the assistant and resolves once its answer has been read out.
  reply(text: string, signal: AbortSignal): Promise<void>;
  isStop(text: string): boolean;
  idleRounds: number;
}

// Listen, answer, listen again, until a stop phrase, the signal, or a few rounds of silence.
export async function converse(steps: ConversationSteps, signal: AbortSignal): Promise<'stopped' | 'ended' | 'quiet'> {
  let idle = 0;
  while (!signal.aborted) {
    const said = await steps.listen(signal);
    if (signal.aborted) break;
    if (!said) { if (++idle >= steps.idleRounds) return 'quiet'; continue; }
    idle = 0;
    if (steps.isStop(said)) return 'stopped';
    await steps.reply(said, signal);
  }
  return 'ended';
}
