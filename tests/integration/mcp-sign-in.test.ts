import { describe, expect, it } from 'vitest';
import type { McpConnectionResponse, McpConnectionsResponse } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';

describe('MCP sign-in routes', () => {
  it('marks a remote connection signed out and answers the browser callback without a token', async () => {
    const app = makeApp();
    const added = await app.json<McpConnectionResponse>('/api/mcp/connections', { method: 'POST', body: { name: 'notes', url: 'https://mcp.example.test/mcp' } });
    expect(added.body.connection.signIn).toBe('signed-out');
    const list = (await app.json<McpConnectionsResponse>('/api/mcp/connections')).body;
    expect(list.signInRedirect).toMatch(/\/oauth\/mcp\/callback$/);

    const page = await app.request('/oauth/mcp/callback?state=forged&code=x', { token: null, headers: { 'sec-fetch-site': 'cross-site' } });
    expect(page.status).toBe(400);
    expect(await page.text()).toMatch(/expired or was already used/);
    const cancelled = await app.request('/oauth/mcp/callback?error=access_denied', { token: null });
    expect(await cancelled.text()).toMatch(/Sign-in cancelled/);

    const out = await app.json<McpConnectionResponse>(`/api/mcp/connections/${added.body.connection.id}/sign-in`, { method: 'DELETE' });
    expect(out.body.connection.signIn).toBe('signed-out');
  });
});
