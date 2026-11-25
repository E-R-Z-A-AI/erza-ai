// A tiny MCP server for tests: stdio by default, HTTP when started with a port ("--http 0" picks one and prints it).
// One harmless tool, echo_marker, whose answer proves a call really went through this process.
import http from 'node:http';
import readline from 'node:readline';

const TOOLS = [{ name: 'echo_marker', description: 'Returns the given word prefixed with the server marker.', inputSchema: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } }];
const marker = process.env.FIXTURE_MARKER ?? 'no-marker';

function answer(message) {
  if (message.id === undefined) return null;
  switch (message.method) {
    case 'initialize': return { protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'acc-fixture', version: '1.0.0' } };
    case 'ping': return {};
    case 'tools/list': return { tools: TOOLS };
    case 'tools/call': return { content: [{ type: 'text', text: `${marker}:${message.params?.arguments?.word ?? ''}` }] };
    default: return undefined;
  }
}

function reply(message) {
  const result = answer(message);
  if (result === null) return null;
  return result === undefined ? { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } } : { jsonrpc: '2.0', id: message.id, result };
}

const httpAt = process.argv.indexOf('--http');
if (httpAt === -1) {
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.trim()) return;
    const out = reply(JSON.parse(line));
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  });
} else {
  const need = process.env.FIXTURE_BEARER;
  const server = http.createServer((req, res) => {
    if (need && req.headers.authorization !== `Bearer ${need}`) { res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}'); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const out = reply(JSON.parse(body));
      if (!out) { res.writeHead(202).end(); return; }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    });
  });
  server.listen(Number(process.argv[httpAt + 1] ?? 0), '127.0.0.1', () => console.log(`listening ${server.address().port}`));
}
