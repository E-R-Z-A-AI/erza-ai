import type { DecisionService } from '../../models/index.ts';
import type { RuntimeBindings } from './port.ts';

export const NO_DECISIONS_MODEL = 'This step needs a decisions model, and none is ready: set one up under Models.';

export function decideStep({ service, threshold }: { service: () => DecisionService | null; threshold: number }): NonNullable<RuntimeBindings['decide']> {
  return {
    threshold,
    async ask(req) {
      const decisions = service();
      if (!decisions) throw new Error(NO_DECISIONS_MODEL);
      return decisions.ask(req.state, req.questions, req.signal);
    },
  };
}
