import { describe, expect, it } from 'vitest';
import { ERZA_BROWSER_TOOLS } from '../../contracts/agent-tools.ts';
import { registerBrowserTools } from '../../mcp-server/browser-tools.ts';
import { toolOfRoute } from '../../server/src/features/agent-tools/tool-names.ts';

type Handler = (args: unknown) => Promise<{ content: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean }>;

function setup(answer: () => unknown) {
  const tools = new Map<string, Handler>();
  const calls: { route: string; args: unknown }[] = [];
  const server = { registerTool: (name: string, _c: unknown, h: Handler) => { tools.set(name, h); } };
  const bridge = async (route: string, args: unknown) => { calls.push({ route, args }); return answer(); };
  registerBrowserTools(server as never, bridge as never);
  return { tools, calls };
}

describe('the browser MCP tools', () => {
  it('registers exactly the fourteen browser tools', () => {
    expect([...setup(() => ({ text: '' })).tools.keys()].sort()).toEqual([...ERZA_BROWSER_TOOLS].sort());
  });

  it('calls browser/<verb> with the given arguments, and a deny rule covers each route', async () => {
    const { tools, calls } = setup(() => ({ text: 'ok' }));
    for (const name of ERZA_BROWSER_TOOLS) {
      const args = { marker: name };
      expect((await tools.get(name)!(args)).isError).toBeUndefined();
      const route = `browser/${name.slice('browser_'.length).replace(/_/g, '-')}`;
      expect(calls.at(-1)).toEqual({ route, args });
      expect(toolOfRoute(route)).toBe(name);
    }
    expect(toolOfRoute('browser/ask-person')).toBe('browser_ask_person');
  });

  it('adds an image part when the server sends one', async () => {
    const r = await setup(() => ({ text: 'shot', image: 'AAAA' })).tools.get('browser_screenshot')!({});
    expect(r.content).toEqual([{ type: 'text', text: 'shot' }, { type: 'image', data: 'AAAA', mimeType: 'image/jpeg' }]);
  });

  it('turns a bridge error into an error result', async () => {
    const { tools } = setup(() => { throw new Error('The person is using the browser.'); });
    expect(await tools.get('browser_click')!({ ref: 'e1' })).toEqual({ content: [{ type: 'text', text: 'The person is using the browser.' }], isError: true });
  });
});
