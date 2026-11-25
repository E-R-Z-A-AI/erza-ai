import type { AccessTable } from '../access/index.ts';

export const trialAccess: AccessTable = {
  'GET /api/trial': { action: 'trial.read' },
  'GET /api/trial/export': { action: 'trial.read' },
  'GET /api/trial/marks/:sessionId': { action: 'trial.read' },
  'PUT /api/trial/marks/:sessionId': { action: 'trial.change' },
};
