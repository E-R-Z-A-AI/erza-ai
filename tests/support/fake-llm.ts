import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface LlmReply { calls?: { name: string; args: unknown }[]; text?: string; wordMs?: number }
export type LlmScript = (turn: number, messages: { role: string; content?: unknown }[], toolChoice?: unknown) => LlmReply;
export interface FakeLlm { url: string; requests: { model: string; stream: boolean; messages: { role: string; content?: unknown }[]; tools: string[]; toolChoice?: unknown; responseFormat?: unknown }[]; close(): Promise<void> }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// An OpenAI-compatible chat endpoint that streams. The turn is how many tool rounds the history already holds, so a restarted caller replays the same script.
export async function startFakeLlm(script: LlmScript): Promise<FakeLlm> {
  const requests: FakeLlm['requests'] = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    const messages = (body.messages ?? []) as FakeLlm['requests'][number]['messages'];
    const turn = messages.filter((m) => m.role === 'assistant' && (m as { tool_calls?: unknown[] }).tool_calls?.length).length;
    requests.push({ model: body.model, stream: Boolean(body.stream), messages, tools: (body.tools ?? []).map((t: { function: { name: string } }) => t.function.name), toolChoice: body.tool_choice, responseFormat: body.response_format });
    const reply = script(turn, messages, body.tool_choice);
    const usage = { prompt_tokens: 100 + turn * 10, completion_tokens: 20, total_tokens: 120 + turn * 10 };
    const base = { id: `chatcmpl-${requests.length}`, object: 'chat.completion.chunk', created: 1, model: body.model };
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const send = (delta: unknown, finish: string | null = null) => res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    send({ role: 'assistant', content: '' });
    if (reply.calls?.length) {
      reply.calls.forEach((c, i) => {
        const args = JSON.stringify(c.args);
        send({ tool_calls: [{ index: i, id: `call_${turn}_${i}`, type: 'function', function: { name: c.name, arguments: '' } }] });
        send({ tool_calls: [{ index: i, function: { arguments: args } }] });
      });
      send({}, 'tool_calls');
    } else {
      for (const word of (reply.text ?? '').split(' ')) { send({ content: word === '' ? word : `${word}${reply.text!.endsWith(word) ? '' : ' '}` }); if (reply.wordMs) await sleep(reply.wordMs); }
      send({}, 'stop');
    }
    res.write(`data: ${JSON.stringify({ ...base, choices: [], usage })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, requests, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
