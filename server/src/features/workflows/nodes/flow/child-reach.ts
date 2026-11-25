import type { NodeReachFacts } from '../module.ts';
import { ANY_HOST } from '../../permissions/scan.ts';

export const childReach = (config: unknown): NodeReachFacts => {
  const id = (config as { workflowId?: unknown }).workflowId;
  return { workflows: [typeof id === 'string' ? id : ANY_HOST] };
};
