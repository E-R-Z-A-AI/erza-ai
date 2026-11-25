import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import { fenceUntrusted, withUntrustedNotice } from '../../../shared/untrusted.ts';
import type { RuntimeBindings } from '../engine/port.ts';
import { parseJudge, type Judge } from './evals.ts';

const LABEL_CHARS = 40;
// The model binding fills {{env.*}} in a prompt, so braces in an answer must never reach it whole.
const fence = (text: string, source: string) => fenceUntrusted(text.replace(/\{\{/g, '{ {'), source, LABEL_CHARS);
const SYSTEM = 'You grade an assistant\'s answer. Reply with JSON only: {"faithfulness": <0 to 1>, "relevance": <0 to 1>}. faithfulness is the share of the answer\'s claims that the passages support. relevance is how well the answer addresses the question.';

// The judge asks the model of the bundle's first answer or model step, so it needs no profile the client did not already set up.
export function judgeOf(def: WorkflowDefinition, bindings: RuntimeBindings, timeoutMs: number): Judge | undefined {
  const node = def.nodes.find((n) => n.type === 'knowledge.answer' || n.type === 'model.call');
  const profileId = (node?.config as { profileId?: string } | undefined)?.profileId;
  if (!profileId) return undefined;
  return async (question, answer, passages) => {
    const prompt = withUntrustedNotice([
      `Question:\n${fence(question, 'question')}`,
      `Passages:\n${passages.map((p, i) => fence(p, `passage ${i + 1}`)).join('\n') || '(none)'}`,
      `Answer:\n${fence(answer, 'answer')}`,
    ].join('\n\n'));
    const out = await bindings.model({ runId: 'judge', nodeId: 'judge', attempt: 1, scope: { kind: 'client', id: 'runner' }, runAs: 'runner', projectId: null, signal: AbortSignal.timeout(timeoutMs), emit: () => {}, profileId, system: SYSTEM, prompt });
    return parseJudge(out.text);
  };
}
