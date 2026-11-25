import { describe } from 'vitest';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import { engineConformance } from '../support/engine-conformance.ts';

describe('the own runner', () => {
  engineConformance('own', ({ runs, lang }) => new OwnRunner({
    runs, lang, limits: { leaseMs: 5_000, stepLimit: 200, stepTimeoutMs: 30_000, expressionSteps: 10_000, eventPage: 500 },
  }));
});
