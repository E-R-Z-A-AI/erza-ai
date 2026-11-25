import type { Policy } from '../../access/index.ts';
import { egressRefusal } from './http-step.ts';
import type { BrowserRun, BrowserStepRequest } from './port.ts';

export interface BrowserStepDeps {
  run: BrowserRun;
  policy: (req: BrowserStepRequest) => Promise<Policy>;
}

// The project's host lists decide before any page opens; a policy that cannot be read refuses.
export function browserStep({ run, policy }: BrowserStepDeps): BrowserRun {
  return async (req, signal) => {
    if (!/^https?:\/\//i.test(req.url)) throw new Error('The address must start with http:// or https://.');
    const refusal = egressRefusal(req.url, await policy(req));
    if (refusal) throw new Error(refusal);
    return run(req, signal);
  };
}
