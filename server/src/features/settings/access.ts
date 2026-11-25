import type { AccessTable } from '../access/index.ts';
import { projectValuesAccess } from './project-values-routes.ts';

export const settingsAccess: AccessTable = {
  'GET /api/settings': { action: 'settings.read' },
  ...projectValuesAccess,
  'DELETE /api/settings/:key': { action: 'settings.change' },
  'PUT /api/settings/:key': { action: 'settings.change' },
};
