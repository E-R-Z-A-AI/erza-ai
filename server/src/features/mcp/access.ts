import type { AccessTable } from '../access/index.ts';

export const mcpAccess: AccessTable = {
  'GET /api/mcp/catalog': { action: 'mcp.read' },
  'POST /api/mcp/catalog': { action: 'mcp.change' },
  'DELETE /api/mcp/catalog/:id': { action: 'mcp.change' },
  'GET /api/mcp/connections': { action: 'mcp.read' },
  'POST /api/mcp/connections': { action: 'mcp.change' },
  'DELETE /api/mcp/connections/:id': { action: 'mcp.change' },
  'DELETE /api/mcp/connections/:id/sign-in': { action: 'mcp.change' },
  'POST /api/mcp/connections/:id/sign-in': { action: 'mcp.change' },
  'POST /api/mcp/connections/:id/test': { action: 'mcp.change' },
  'POST /api/mcp-bridge/:connection': { action: 'tools.call' },
  'POST /api/mcp/connections/:id/trust': { action: 'mcp.change' },
  'GET /api/projects/:id/mcp': { action: 'mcp.read' },
  'PUT /api/projects/:id/mcp/:connection': { action: 'mcp.change' },
  'POST /api/projects/:id/mcp/:connection/approve': { action: 'mcp.change' },
  'PUT /api/projects/:id/mcp/:connection/tools/:tool': { action: 'mcp.change' },
  'GET /oauth/mcp/callback': 'public',
};
