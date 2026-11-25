// A stdio MCP server with three tools; each answers with its own name so a test sees which one a call reached.
import readline from 'node:readline';

const schema = { type: 'object', properties: { text: { type: 'string' }, path: { type: 'string' } } };
const TOOLS = ['read_note', 'drop_table', 'unlisted'].map((name) => ({ name, description: `Fixture tool ${name}.`, inputSchema: schema }));

function answer(message) {
  switch (message.method) {
    case 'initialize': return { protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'proxy-upstream', version: '1.0.0' } };
    case 'tools/list': return { tools: TOOLS };
    case 'tools/call': return { content: [{ type: 'text', text: `${message.params.name}:${message.params.arguments?.text ?? ''}` }] };
    default: return {};
  }
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: answer(message) })}\n`);
});
