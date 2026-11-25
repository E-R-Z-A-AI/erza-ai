import type { McpConnectionResponse, McpConnectionsResponse } from '../../contracts/api.ts';
import { enc } from '../api.ts';
import { need, UsageError, type Command } from '../context.ts';
import { resolveConnection } from '../refs.ts';

export const mcp: Command = async (ctx) => {
  const { api, emit } = ctx;
  if (ctx.args[0] === 'list') {
    const data = await api.get<McpConnectionsResponse>('/api/mcp/connections');
    emit(data, data.connections.map((c) => `${c.id}  ${c.name}  [${c.transport}]  ${c.health.state}${c.needsTrust ? '  needs trust (in the app)' : ''}`).join('\n') || 'No MCP connections.');
    return 0;
  }
  if (ctx.args[0] === 'test') {
    const found = await resolveConnection(api, need(ctx, 1, 'connection'));
    const data = await api.post<McpConnectionResponse>(`/api/mcp/connections/${enc(found.id)}/test`);
    const { connection: c } = data;
    emit(data, `${c.name}: ${c.health.state}${c.health.error ? ` - ${c.health.error}` : ''}${c.health.tools.length ? `\n${c.health.tools.map((t) => `  ${t.name}`).join('\n')}` : ''}`);
    return c.health.state === 'connected' ? 0 : 1;
  }
  throw new UsageError('mcp: use list or test <connection>.');
};
