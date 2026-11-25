import { fenceUntrusted, withUntrustedNotice } from '../../../shared/untrusted.ts';
import type { RuntimeStepRequest } from './port.ts';

// Another persona's words are data to this one; only a root run a person started by hand has inputs the person wrote.
export function handoffPrompt(req: Pick<RuntimeStepRequest, 'prompt' | 'input' | 'handoff' | 'attended' | 'parentRunId'>, labelChars: number): string {
  const parts = [req.prompt];
  if (req.input !== undefined && req.input !== null) parts.push(req.attended === true && !req.parentRunId ? `Inputs: ${JSON.stringify(req.input)}` : fenceUntrusted(JSON.stringify(req.input), 'run inputs', labelChars));
  for (const h of req.handoff ?? []) {
    parts.push(fenceUntrusted(h.text, `state.${h.key}, written by ${h.from.join(', ') || 'no step'}`, labelChars));
    if (h.truncated) parts.push(`(state.${h.key} was longer; it was cut where the text above ends.)`);
  }
  return withUntrustedNotice(parts.join('\n\n'));
}
