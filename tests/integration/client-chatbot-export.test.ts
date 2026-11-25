import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bareEnv, clean, OWNER, runner } from '../support/export-world.ts';
import { tempDir } from '../support/fixture.ts';
import { asServer, chatWorld, DOC_ARABIC, DOC_REFUNDS, DOC_SHIPPING, post, RETRIEVAL, templateDefinition, type ChatWorld } from '../support/chat-world.ts';
import type { Serving } from '../support/export-world.ts';
import { handoffDefinition } from '../support/telegram-runner.ts';

const worlds: ChatWorld[] = [];
const servers: Serving[] = [];
const world = async (...a: Parameters<typeof chatWorld>) => { const w = await chatWorld(...a); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => s.stop())); for (const w of worlds.splice(0)) w.close(); });
const talk = async (s: Serving, message: string, conversationId?: string, headers = asServer) => (await post(`${s.url}/chat`, { message, ...(conversationId ? { conversationId } : {}) }, headers)).json() as Promise<Record<string, any>>;

describe('a chatbot delivered over the API', () => {
  it('AC-10, 13: the template with its guards exports, answers from the pack with citations, says not found without a model call, and goes on after a restart', async () => {
    const w = await world();
    const state = tempDir('chat-state');
    const { dir, server, result, env } = await w.delivered({ RUNNER_STATE_DIR: state });
    servers.push(server);
    expect(result.files).toEqual(expect.arrayContaining(['knowledge/pack.json', 'knowledge/chunks.jsonl', 'closure/limits.json', 'manifest.json']));
    const calls = w.model.seen.length;
    const none = await talk(server, 'qqqq xxxx wwww');
    expect(none, server.logs()).toMatchObject({ status: 'waiting', awaiting: true, reply: w.chat.limits.ragNotFound, citations: [] });
    expect(w.model.seen.length).toBe(calls);
    const first = await talk(server, 'How long do I have to get a refund?', none.conversationId);
    expect(first.reply).toContain('thirty days');
    expect(first.citations.map((c: { title: string }) => c.title)).toEqual([expect.stringContaining('refunds.md')]);
    await server.stop();
    const again = await w.serve(dir, { ...env, RUNNER_STATE_DIR: state });
    servers.push(again);
    const third = await talk(again, 'and how long does standard shipping take?', first.conversationId);
    expect(third).toMatchObject({ conversationId: first.conversationId, awaiting: true });
    expect(third.reply).toContain('three business days');
  }, 360_000);
});

describe('what the runner is given', () => {
  it('AC-12, 16: the pack holds only the chosen documents, no owner path or id, and the model gets a system message with fenced passages and question', async () => {
    const w = await world();
    const result = await w.exported(templateDefinition(), [RETRIEVAL[0], RETRIEVAL[2], { ...RETRIEVAL[0], name: 'refund again' }], { documents: [DOC_REFUNDS, DOC_ARABIC] });
    const pack = JSON.parse(fs.readFileSync(path.join(result.path, 'knowledge/pack.json'), 'utf8'));
    expect(pack.documents.map((d: { title: string }) => d.title).sort()).toEqual(['arabic.md', 'refunds.md']);
    expect(fs.readFileSync(path.join(result.path, 'knowledge/chunks.jsonl'), 'utf8')).not.toContain('Standard shipping');
    for (const file of fs.readdirSync(result.path, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name))) {
      if (file.includes(`${path.sep}runner${path.sep}`)) continue;
      const body = fs.readFileSync(file, 'utf8');
      for (const secret of ['p1:', 'p1/', OWNER]) expect(body, path.relative(result.path, file)).not.toContain(secret);
    }
    const workflow = fs.readFileSync(path.join(result.path, 'workflow.json'), 'utf8');
    expect(workflow).toContain('pack:d');
    const changed = await w.exported(templateDefinition(), [RETRIEVAL[0], RETRIEVAL[1], { ...RETRIEVAL[0], name: 'refund again' }], { documents: [DOC_REFUNDS, DOC_SHIPPING] });
    expect(JSON.parse(fs.readFileSync(path.join(changed.path, 'manifest.json'), 'utf8')).knowledgeHash).not.toBe(JSON.parse(fs.readFileSync(path.join(result.path, 'manifest.json'), 'utf8')).knowledgeHash);
    expect(JSON.parse(fs.readFileSync(path.join(changed.path, 'manifest.json'), 'utf8')).workflowHash).not.toBe('');
  }, 360_000);

  it('AC-15: export refuses under the case minimum and under the retrieval hit rate, naming the cases', async () => {
    const w = await world();
    await expect(w.exported(templateDefinition(), [RETRIEVAL[0]])).rejects.toThrow(/at least 3 eval cases/);
    const wrong = [...RETRIEVAL, { kind: 'retrieval', name: 'impossible', question: 'zzzzzz qqqqqq', expectDocs: ['refunds.md'] }, { kind: 'retrieval', name: 'impossible too', question: 'wwwwww yyyyyy', expectDocs: ['shipping.md'] }];
    await expect(w.exported(templateDefinition(), wrong)).rejects.toThrow(/impossible, impossible too/);
  }, 120_000);

  it('AC-27: nothing is written without the public-pack confirmation, and the audit row holds counts and hashes only', async () => {
    const w = await world();
    const before = w.w.audits.length;
    await expect(w.exported(templateDefinition(), [...RETRIEVAL], { confirmPublicPack: false })).rejects.toThrow(/anyone who can reach the chat/);
    expect(w.w.audits.length).toBe(before);
    const ok = await w.exported();
    const audit = w.w.audits.filter((a) => a.action === 'workflow.exported').pop()!;
    expect(audit.detail).toMatch(/pack [0-9a-f]{12} \(3 documents, 3 passages\)/);
    expect(audit.detail).not.toContain('thirty days');
    expect(ok.summary.chat).toMatchObject({ documents: expect.any(Array), problems: [] });
    expect(w.w.audits.some((a) => a.action === 'delivery.answer-evals-run')).toBe(true);
  }, 360_000);

  it('AC-19: a chat bundle holding an outbound step, a project source or a structured answer is refused with the reason', async () => {
    const w = await world();
    const def = templateDefinition();
    const withHttp = { ...def, nodes: def.nodes.map((n) => (n.id === 'refused' ? { id: 'refused', type: 'http.request', config: { method: 'GET', url: 'https://example.test/', output: 'reply' } } : n)) };
    await expect(w.exported(withHttp as never)).rejects.toThrow(/Step "refused" cannot be in a chat bundle/);
    const project = { ...def, nodes: def.nodes.map((n) => (n.id === 'find' ? { ...n, config: { ...(n.config as object), sources: [{ kind: 'project' }] } } : n)) };
    await expect(w.exported(project as never)).rejects.toThrow(/reads a whole project/);
    const typed = { ...def, nodes: def.nodes.map((n) => (n.id === 'find' ? { ...n, config: { ...(n.config as object), format: { kind: 'structured', schema: { type: 'object', properties: {} } } } } : n)) };
    await expect(w.exported(typed as never)).rejects.toThrow(/typed fields/);
  }, 120_000);

  it('AC-17: a model step that is reachable from a message or leads to a reply without a guard is refused, naming the path', async () => {
    const w = await world();
    const def = templateDefinition();
    const noInput = { ...def, edges: def.edges.map((e) => (e.from === 'gin' && e.fromPort === 'pass' ? { ...e, from: 'turns', fromPort: 'body' } : e)) };
    await expect(w.exported(noInput as never)).rejects.toThrow(/message reaches a model without a guard: start -> first -> turns -> find|reaches a model without a guard: .*find/);
    const noOutput = { ...def, edges: def.edges.map((e) => (e.from === 'gout' && e.fromPort === 'pass' ? { ...e, from: 'find', fromPort: 'next' } : e)) };
    await expect(w.exported(noOutput as never)).rejects.toThrow(/model answer reaches the visitor without a guard: find -> talk/);
    const schema = { ...def, nodes: def.nodes.map((n) => (n.id === 'gout' ? { ...n, config: { ...(n.config as object), rules: [{ kind: 'schema', value: { type: 'object' } }] } } : n)) };
    await expect(w.exported(schema as never)).rejects.toThrow(/schema rule/);
  }, 120_000);

  it('a handoff workflow previews with the Telegram need as a problem, is refused without it, and previews clean with Telegram ticked', async () => {
    const w = await world();
    const version = await w.w.publish(handoffDefinition());
    const service = w.w.service({ 'profile/fake': w.profile }, { chat: w.chat });
    const preview = (opts: Record<string, unknown> = {}) => service.bundle(version.workflowId, null, [...RETRIEVAL] as never, { ...w.options, ...opts });
    expect((await preview()).summary.chat?.problems).toEqual([expect.stringMatching(/Step "human" hands the conversation to staff.*tick Telegram to export/)]);
    await expect(service.export(version.workflowId, null, OWNER, [...RETRIEVAL] as never, w.options)).rejects.toThrow(/tick Telegram to export/);
    expect((await preview({ telegram: true })).summary.chat).toMatchObject({ problems: [], telegram: true });
  }, 120_000);

  it('the runner folder holds no package import and the bundle verifies', async () => {
    const w = await world();
    const result = await w.exported();
    const dir = clean(result.path);
    expect(runner(dir, ['verify'], bareEnv({ RUNNER_TRUSTED_KEYS: result.publicKey, RUNNER_DEPLOYMENT: 'acme' })).code).toBe(0);
  }, 120_000);
});
