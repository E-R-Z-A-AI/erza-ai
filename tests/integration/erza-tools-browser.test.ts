import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { ERZA_BROWSER_TOOLS } from '../../contracts/agent-tools.ts';
import { erzaToolsSpec } from '../../server/src/features/agent-tools/spec.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

// The runtime starts erza-tools with only the environment the spec gives it, so the browser switch must travel in it.
async function toolsOf(browser: '1' | '0'): Promise<string[]> {
  const config = loadConfig({ ...isolatedEnv(tempDir('erza-tools-browser')), ACC_BROWSER_ENABLED: browser });
  const spec = erzaToolsSpec(config)('p1');
  if (spec.transport !== 'stdio') throw new Error('erza-tools runs over stdio');
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: spec.command, args: spec.args, env: { ...spec.env, PATH: process.env.PATH ?? '' }, stderr: 'ignore' }));
  try { return (await client.listTools()).tools.map((t) => t.name); } finally { await client.close(); }
}

describe('the browser tools reach an agent session through erza-tools', () => {
  it('lists every browser tool when the browser is on in ERZA, and none when it is off', async () => {
    const on = await toolsOf('1');
    for (const name of ERZA_BROWSER_TOOLS) expect(on).toContain(name);
    expect((await toolsOf('0')).filter((t) => t.startsWith('browser_'))).toEqual([]);
  }, 60_000);
});
