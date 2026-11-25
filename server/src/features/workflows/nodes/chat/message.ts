import { ExpressionSchema } from '../../../../../../contracts/workflows.ts';
import { longWords, stateKey } from '../shared.ts';

export const message = { message: longWords, history: stateKey, citations: ExpressionSchema.optional() };
