import type { AccessTable } from '../access/index.ts';

export const personasAccess: AccessTable = {
  'GET /api/personas': { action: 'personas.read' },
  'GET /api/persona-presets': { action: 'personas.read' },
  'GET /api/personas/:id/tests': { action: 'personas.read' },
  'GET /api/personas/:id/notes': { action: 'personas.read' },
  'DELETE /api/personas/:id/notes/:noteId': { action: 'personas.change' },
  'POST /api/personas': { action: 'personas.change' },
  'DELETE /api/personas/:id': { action: 'personas.change' },
  'PUT /api/personas/:id': { action: 'personas.change' },
  'PUT /api/personas/:id/placement': { action: 'personas.change' },
  'PUT /api/personas/:id/placement/:projectId': { action: 'personas.change' },
  'DELETE /api/personas/:id/placement/:projectId': { action: 'personas.change' },
  'PUT /api/personas/:id/tests': { action: 'personas.change' },
  'POST /api/personas/compile-preview': { action: 'personas.try' },
  'POST /api/personas/try': { action: 'personas.try' },
  'POST /api/personas/tests/run': { action: 'personas.try' },
};
