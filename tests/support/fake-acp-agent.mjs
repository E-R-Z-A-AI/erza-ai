// A stand-in ACP agent (https://agentclientprotocol.com), JSON-RPC 2.0 over stdio, so the ACP adapter can be tested
// without a model. The prompt picks the script: "permission", "hang" (waits until cancelled), or a plain answer.
// FAKE_ACP_COMMANDS (a JSON list of names) is what it advertises as slash commands after a session starts.
// Every message it receives is appended to the file FAKE_ACP_LOG names, when set.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const log = (m) => { if (process.env.FAKE_ACP_LOG) fs.appendFileSync(process.env.FAKE_ACP_LOG, `${JSON.stringify(m)}\n`); };
let nextId = 500;
const waiting = new Map();
const ask = (method, params) => new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); send({ id, method, params }); });
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
const say = (sessionId, text) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const advertise = (sessionId) => {
  if (process.env.FAKE_ACP_COMMANDS) update(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: JSON.parse(process.env.FAKE_ACP_COMMANDS).map((name) => ({ name, description: name })) });
};
let cwd = process.cwd();
let pendingPrompt = null;

// .acp-scripts.json in the working folder maps a phrase of the prompt to files to write ({ path: text }, null deletes),
// each through a reported edit, so a test sees real file-tool output without a model. A path starting with ? is only read.
function scripted(text) {
  try {
    const scripts = JSON.parse(fs.readFileSync(path.join(cwd, '.acp-scripts.json'), 'utf8'));
    return Object.entries(scripts).find(([phrase]) => text.includes(phrase))?.[1] ?? null;
  } catch { return null; }
}

async function prompt(id, { sessionId, prompt: blocks }) {
  const text = blocks.map((b) => b.text ?? '').join('');
  const files = scripted(text);
  if (files) {
    let n = 0;
    for (const [rel, body] of Object.entries(files)) {
      const toolCallId = `w${++n}`;
      if (rel.startsWith('?')) {
        const read = path.resolve(cwd, rel.slice(1));
        update(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: `Read ${read}`, kind: 'read', status: 'in_progress', locations: [{ path: read }], rawInput: { path: read } });
        update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'read' } }] });
        continue;
      }
      const file = path.join(cwd, rel);
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: `${body === null ? 'Delete' : 'Write'} ${rel}`, kind: body === null ? 'delete' : 'edit', status: 'in_progress', locations: [{ path: file }], rawInput: { path: file } });
      if (body === null) fs.rmSync(file, { force: true });
      else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'done' } }] });
      await new Promise((r) => setTimeout(r, 30));
    }
    say(sessionId, `Wrote ${n} file${n === 1 ? '' : 's'}.`);
    send({ id, result: { stopReason: 'end_turn' } });
    return;
  }
  if (text.includes('permission')) {
    const file = path.join(cwd, 'notes.md');
    say(sessionId, 'Writing the notes.');
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Write notes.md', kind: 'edit', status: 'pending', locations: [{ path: file }], rawInput: { path: file } });
    const answer = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 't1' }, options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }, { optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
    const chosen = answer.outcome?.optionId ?? answer.outcome?.outcome;
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: chosen === 'ok' ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: chosen === 'ok' ? 'wrote' : 'refused' } }] });
    update(sessionId, { sessionUpdate: 'plan', entries: [{ content: 'write notes', priority: 'high', status: 'completed' }] });
    say(sessionId, `Done: ${chosen}`);
    send({ id, result: { stopReason: 'end_turn' } });
    return;
  }
  if (/\bhang\b/.test(text)) {
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 't2', title: 'npm test', kind: 'execute', status: 'pending', rawInput: { command: 'npm test' } });
    pendingPrompt = id;
    const answer = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 't2' }, options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
    log({ permissionAnswer: answer });
    return;
  }
  say(sessionId, 'Hello ');
  say(sessionId, `from ACP in ${path.basename(cwd)}`);
  send({ id, result: { stopReason: 'end_turn' } });
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  log(msg);
  if (msg.id !== undefined && !msg.method) { waiting.get(msg.id)?.(msg.result ?? {}); waiting.delete(msg.id); return; }
  switch (msg.method) {
    case 'initialize': send({ id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, mcpCapabilities: { http: false, sse: false } }, authMethods: [] } }); return;
    case 'session/new': cwd = msg.params.cwd; send({ id: msg.id, result: { sessionId: 'acp-session-1' } }); advertise('acp-session-1'); return;
    case 'session/load':
      cwd = msg.params.cwd;
      say(msg.params.sessionId, 'replayed from before');
      send({ id: msg.id, result: {} });
      advertise(msg.params.sessionId);
      return;
    case 'session/prompt': void prompt(msg.id, msg.params); return;
    case 'session/cancel':
      if (pendingPrompt !== null) { send({ id: pendingPrompt, result: { stopReason: 'cancelled' } }); pendingPrompt = null; }
      return;
    default: if (msg.id !== undefined) send({ id: msg.id, error: { code: -32601, message: `fake: ${msg.method}` } });
  }
});
