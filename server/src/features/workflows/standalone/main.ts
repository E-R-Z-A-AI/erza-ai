import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import { readiness } from './bundle/ready.ts';
import { holdLock } from './bundle/lock.ts';
import { rollback, upgrade } from './bundle/upgrade.ts';
import { checkRelease, recordRelease, verifyBundle } from './bundle/verify.ts';
import { profileOf, runnerBindings } from './bindings.ts';
import { Conversations } from './chat/conversations.ts';
import { feedbackFile } from './chat/feedback.ts';
import { loadLimits } from './chat/limits.ts';
import { logLine } from './chat/log.ts';
import { Usage } from './chat/usage.ts';
import { runnerConfig, type RunnerConfig } from './config.ts';
import { TelegramTransport } from './channels/telegram/transport.ts';
import { loadChannels, Texts } from './channels/telegram/texts.ts';
import { egressFetch } from './egress.ts';
import { Desk } from './handoff/desk.ts';
import { HandoffStore } from './handoff/store.ts';
import { loadDotEnv, missingEnv } from './env.ts';
import { runEvals } from './evals.ts';
import { Host, toDecision, type EnvSchema } from './host.ts';
import { judgeOf } from './judge.ts';
import { adminServer } from './http/admin-server.ts';
import { serve } from './http/server.ts';
import { EmbeddingMismatch, embeddingProblem, loadPack, type LoadedPack } from './knowledge/pack.ts';
import { FileRunStore } from './store.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) as T;
const flag = (args: string[], name: string): string | undefined => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args[i + 1]; };

async function health(host: string, port: number): Promise<number> {
  try {
    const res = await fetch(`http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}/readyz`, { signal: AbortSignal.timeout(5_000) });
    return res.ok ? 0 : 1;
  } catch { return 1; }
}

// The chat, admin, usage and model secrets must be four different values.
function sharedSecrets(config: RunnerConfig): string | null {
  const named: [string, string | null][] = [['RUNNER_HTTP_TOKEN', config.httpToken], ['RUNNER_SESSION_SECRET', config.sessionSecret], ['RUNNER_ADMIN_TOKEN', config.adminToken], ['RUNNER_USAGE_TOKEN', config.usageToken], ['RUNNER_TELEGRAM_BOT_TOKEN', config.telegram.token]];
  const used = named.filter((n) => !!n[1]);
  const twin = used.find((a, i) => used.some((b, j) => j !== i && a[1] === b[1]));
  return twin ? `${twin[0]} has the same value as another RUNNER_* secret; each must be different.` : null;
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  loadDotEnv(path.join(root, '.env'), process.env);
  const config = runnerConfig(process.env);
  if (command === 'health') return health(config.host, config.port);
  if (command === 'upgrade' || command === 'rollback') {
    const live = flag(args, 'live');
    const state = flag(args, 'state') ?? config.stateDir;
    if (!live || !state) { console.error('Give --live <the live release folder> and --state <the state folder> (or RUNNER_STATE_DIR).'); return 2; }
    const step = command === 'upgrade' ? upgrade(root, path.resolve(live), path.resolve(state), process.env) : rollback(path.resolve(live), path.resolve(state));
    (step.ok ? console.log : console.error)(step.message);
    return step.ok ? 0 : 1;
  }

  const strict = command === 'serve' || command === 'verify';
  const verified = verifyBundle(root, { trustedKeys: config.trustedKeys, requireSignature: strict, deployment: config.deployment, requireDeployment: command === 'serve' });
  if (!verified.ok) { logLine('bundle.refused'); console.error(`REFUSED ${verified.reason}`); return 1; }
  if (command === 'verify') { console.log(`Verified release ${verified.manifest.release} for ${verified.manifest.audience}, signed by key ${verified.manifest.keyId}.`); return 0; }

  const stateDir = config.stateDir ?? path.join(root, '.runs');
  const store = new FileRunStore(stateDir);
  const schema = read<EnvSchema>('env.schema.json');
  const def = read<{ definition: WorkflowDefinition }>('workflow.json').definition;
  const limits = loadLimits(root);
  let pack: LoadedPack | null = null;
  let packProblem: string | null = null;
  let mismatch: string | null = null;
  try { pack = loadPack(root); } catch (e) { packProblem = (e as Error).message; if (e instanceof EmbeddingMismatch) mismatch = packProblem; }
  if (pack?.pack.embedding) { let p = null; try { p = profileOf(root, pack.pack.embedding.profileId); } catch { /* named below */ } mismatch = embeddingProblem(pack.pack, p); }
  const chatBundle = def.nodes.find((n) => n.id === def.entry)?.type === 'trigger.chat';
  const channels = chatBundle ? loadChannels(root) : null;
  // A token read from RUNNER_TELEGRAM_BOT_TOKEN_FILE counts as set, like the variable.
  if (channels?.telegram && config.telegram.token) process.env.RUNNER_TELEGRAM_BOT_TOKEN = config.telegram.token;
  const usage = command === 'serve' ? new Usage(stateDir, verified.manifest.release) : null;
  const chatParts = limits ? { limits, pack, onUsage: (u: { model: string; inputTokens: number; outputTokens: number }) => usage?.change((c) => { const t = (c.tokens[u.model] ??= { input: 0, output: 0 }); t.input += u.inputTokens; t.output += u.outputTokens; }) } : null;
  const hosts = [...schema.egressHosts, ...config.egressExtraHosts];
  const bindings = runnerBindings(root, config, process.env, hosts, chatParts);
  const host = new Host({ def, schema, store, bindings, config, env: process.env });
  const judge = judgeOf(def, bindings, config.stepTimeoutMs);
  const show = (e: unknown) => process.stderr.write(`${JSON.stringify(e)}\n`);
  const conversationsOf = (u: Usage) => new Conversations({ host, store, config, def, limits: limits!, usage: u, workflowHash: verified.manifest.workflowHash });

  if (command === 'serve') {
    if (mismatch) { console.error(`REFUSED ${mismatch}`); return 1; }
    const floor = checkRelease(stateDir, verified.manifest, args.includes('--allow-downgrade'));
    if (floor) { console.error(`REFUSED ${floor}`); return 1; }
    const twin = sharedSecrets(config);
    if (twin) { console.error(`REFUSED ${twin}`); return 1; }
    if (config.adminToken && config.adminToken.length < config.adminTokenMin) { console.error(`REFUSED RUNNER_ADMIN_TOKEN is shorter than ${config.adminTokenMin} characters (RUNNER_ADMIN_TOKEN_MIN); use a long random value.`); return 1; }
    holdLock(stateDir);
    recordRelease(stateDir, verified.manifest);
    logLine('bundle.verified', { release: verified.manifest.release });
    const missing = () => [...missingEnv(schema, process.env), ...(chatBundle && config.allowedOrigins.length && !config.sessionSecret ? ['RUNNER_SESSION_SECRET'] : [])];
    const conversations = chatBundle && limits && usage ? conversationsOf(usage) : null;
    const telegram = channels?.telegram && config.telegram.token && conversations && usage
      ? new TelegramTransport({ config, stateDir, fetchFn: egressFetch(hosts), texts: new Texts(channels.telegram), conversations, usage, allowBotChange: args.includes('--allow-bot-change') })
      : null;
    const desk = telegram && conversations && usage && channels?.telegram?.handoff ? new Desk({
      store: new HandoffStore(stateDir), config: config.telegram, texts: new Texts(channels.telegram), usage, sender: telegram.sender, conversations,
      locale: (chatId) => telegram.chats.get(chatId)?.locale ?? channels.telegram!.locales[0]!,
      deliver: (chatId, locale, reply, before) => telegram.visitor.deliver(chatId, locale, reply, before),
    }) : null;
    if (desk && telegram && conversations) { telegram.attach(desk); conversations.attach(desk); }
    const channelProblems = (): string[] => (!channels?.telegram ? [] : telegram ? [telegram.problem()].filter((p): p is string => !!p) : ['telegram token missing']);
    const ready = () => readiness({ verified, missing: missing(), stateDir, pack: chatBundle ? (packProblem ? { ok: false, reason: packProblem } : pack ? { ok: true, reason: '' } : null) : null, channels: channelProblems() });
    const chat = conversations && usage ? { conversations, usage, newSid: Conversations.newSid } : undefined;
    setInterval(() => { void host.wake(); if (conversations) void conversations.sweep(); void telegram?.sweep(); }, config.sweepMs).unref();
    void telegram?.start();
    if (conversations && usage && limits && config.adminToken) {
      const evals = async () => {
        const result = await runEvals(root, host, store, { conversations, pack, limits, ...(judge ? { judge } : {}) });
        usage.change((c) => { c.evals = { cases: result.passed + result.failed.length, passed: result.passed, ranAt: new Date().toISOString() }; });
        return result;
      };
      const feedback = () => feedbackFile(conversations, limits.ragNotFound, { audience: verified.manifest.audience, release: verified.manifest.release });
      adminServer({ conversations, usage, feedback, evals, ...(desk ? { staff: { pair: () => desk.pair(), unpair: () => desk.unpair() } } : {}) }, config).listen(config.adminPort, config.adminHost);
    }
    serve(host, config, { ready, hooks: { host, def, store, env: process.env }, ...(chat ? { chat, widget: { root, limits } } : {}) }).listen(config.port, config.host, () => console.log(`Listening on http://${config.host}:${config.port}/run`));
    return new Promise(() => {});
  }
  if (command === 'evals') {
    const scratch = limits && chatBundle ? new Usage(fs.mkdtempSync(path.join(os.tmpdir(), 'runner-evals-')), verified.manifest.release) : null;
    const chat = limits && scratch ? { conversations: conversationsOf(scratch), pack, limits, ...(judge ? { judge } : {}) } : null;
    const { passed, failed, judged } = await runEvals(root, host, store, chat, { offline: args.includes('--offline') });
    for (const f of failed) console.error(`FAIL ${f}`);
    for (const j of judged) console.log(`JUDGE ${j.name}: ${'error' in j ? j.error : `faithfulness ${j.faithfulness}, relevance ${j.relevance}`}`);
    console.log(`${passed} passed, ${failed.length} failed`);
    return failed.length ? 1 : 0;
  }
  if (command === 'run') {
    const resume = flag(args, 'resume');
    const inputFile = flag(args, 'input');
    const runId = flag(args, 'run-id');
    const run = resume
      ? await host.resume(resume, toDecision(flag(args, 'decision')), show)
      : await host.start(inputFile ? JSON.parse(fs.readFileSync(inputFile, 'utf8')) : null, show, runId ? { runId } : {});
    console.log(JSON.stringify({ runId: run.id, status: run.status, output: run.output, failure: run.failure, waitingOn: Object.values(run.interrupts).filter((i) => i.state === 'open') }));
    return run.status === 'failed' ? 1 : 0;
  }
  console.error('Usage: main.ts run --input <file> [--resume <runId> --decision <approve|reject|text>] | serve [--allow-downgrade] [--allow-bot-change] | verify | health | evals [--offline] | upgrade --live <folder> --state <folder> (run from the new release) | rollback --live <folder> --state <folder>');
  return 2;
}

main().then((code) => process.exit(code), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
