import type { RuntimeBindings, StepRequest } from '../engine/port.ts';
import type { CheckModel } from './guard-engine.ts';

// The model check of a guard goes through the same policy gate as a model step, and its answer is never shown as a token.
export const modelChecker = (b: Pick<RuntimeBindings, 'gate' | 'model'>, base: StepRequest): CheckModel => async (profileId, prompt) => {
  const refusal = await b.gate({ kind: 'model', runId: base.runId, nodeId: base.nodeId, scope: base.scope, projectId: base.projectId, profileId });
  if (refusal) throw new Error(refusal);
  return b.model({ ...base, emit: () => {}, profileId, prompt });
};
