import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ExportSummary, WorkflowVersion } from '../../../../contracts/workflows.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError } from '../../shared/http.ts';
import { CHANNELS_FILE, exportBlockerOf, notShippedReason, transformTemplateSources, RUNNER_CHAT_SETTINGS, RUNNER_LIMITS, RUNNER_TELEGRAM_SETTINGS, runnerFiles, shipped, STATE_VERSION, type EvalCase } from '../workflows/index.ts';
import { TELEGRAM_DATA_FLOWS, TELEGRAM_HOST, TELEGRAM_TOKEN, telegramChannel } from './channels/telegram.ts';
import { runBundleEvals } from './chat/evals.ts';
import { handoffProblems, isChatBundle } from './chat/lint.ts';
import { prepareChat, type ChatAddition, type ChatPrepareDeps } from './chat/prepare.ts';
import type { ExportOptions } from './options.ts';
import { resolveClosure, hashOf, Unresolved, type ClosureEntry, type ClosureSource } from './closure.ts';
import { buildEnvSchema, undeclaredSecrets, type EnvSchema } from './env-schema.ts';
import { summaryOf } from './summary.ts';
import { lint } from './lint.ts';
import { readme } from './readme.ts';
import { dataFlows, licenseText } from './deploy/documents.ts';
import { deployFiles } from './deploy/docker.ts';
import { signedManifest, type BundleText } from './sign/manifest.ts';
import type { SignerSource } from './sign/signer.ts';
import type { ExportRecord, ExportStore } from './store.ts';

export type { EvalCase };
export interface ExportDeps {
  dir: string;
  store: ExportStore;
  source: ClosureSource;
  audit: Audit;
  // The owner's own identifiers and paths, which no exported file may contain.
  private: (version: WorkflowVersion) => string[];
  version: (workflowId: string, versionId: string | null) => Promise<WorkflowVersion>;
  isPublished: (workflowId: string, versionId: string) => Promise<boolean>;
  signer: SignerSource;
  nodeImage: string;
  licenseText: string | null;
  chat?: ChatPrepareDeps & { evalEnv: () => NodeJS.ProcessEnv; evalTimeoutMs: number };
  // The behaviour settings every bundle carries in closure/limits.json; a chat bundle's come with its chat settings.
  limits?: ChatPrepareDeps['limits'];
}
export type { ExportOptions };
export interface ExportResult { record: ExportRecord; path: string; files: string[]; summary: ExportSummary; publicKey: string }
export interface Bundle { version: WorkflowVersion; text: Map<string, BundleText>; summary: ExportSummary; envSchema: EnvSchema; closureEntries: number; audience: string; release: number; workflowHash: string; knowledgeHash: string | null; chat: ChatAddition | null; dataset: EvalCase[] }
const AUDIENCE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const MIN_NODE = '22.18';

const refuse = (message: string) => new HttpError(message, 422, 'export-refused');
const RUNNER_PACKAGE = { name: 'erza-workflow-runner', private: true, type: 'module', engines: { node: '>=22.18' }, scripts: { start: 'node standalone/main.ts run', serve: 'node standalone/main.ts serve', evals: 'node standalone/main.ts evals' } };
const LOCKFILE = { name: RUNNER_PACKAGE.name, lockfileVersion: 3, requires: true, packages: { '': { name: RUNNER_PACKAGE.name, engines: RUNNER_PACKAGE.engines } } };

export class ExportService {
  private readonly d: ExportDeps;
  constructor(deps: ExportDeps) { this.d = deps; }

  async bundle(workflowId: string, versionId: string | null, evals: EvalCase[] = [], options: ExportOptions = {}): Promise<Bundle> {
    const audience = options.audience ?? 'default';
    if (!AUDIENCE.test(audience)) throw refuse('audience: letters, digits, dot, dash and underscore, at most 64, starting with a letter or digit.');
    const version = await this.d.version(workflowId, versionId);
    const checked = version.definition.nodes.find((n) => n.expects);
    if (checked) throw refuse(`Step "${checked.id}" has an expectation (expects); the exported runner has no project folder to check files in and does not check state either, so a step could pass there that fails in ERZA. Remove the expectation to export.`);
    const lined = version.definition.nodes.find((n) => n.doneWhen);
    if (lined) throw refuse(`Step "${lined.id}" has a "done when" line, which an independent checker inside ERZA decides; the exported runner has no checker, so a step could pass there that fails in ERZA. Remove the line to export.`);
    for (const node of version.definition.nodes) if (!shipped(node.type)) throw refuse(`Step "${node.id}" cannot be exported, because ${notShippedReason(node.type)}.`);
    for (const node of version.definition.nodes) { const blocked = exportBlockerOf(node); if (blocked) throw refuse(`Step "${node.id}" cannot be exported: ${blocked}.`); }
    for (const node of version.definition.nodes) { const t = transformTemplateSources(node)[0]; if (t !== undefined) throw refuse(`Step "${node.id}" has the JSONata template {{ jsonata: ${t.slice(0, 40)} }}, and the exported runner does not run JSONata.`); }

    const chatBundle = isChatBundle(version.definition);
    const embeddingId = chatBundle ? options.embeddingProfileId ?? null : null;
    if (options.embeddingProfileId && !chatBundle) throw refuse('An embedding profile is only used by a chat delivery with a knowledge pack.');
    let closure: { entries: ClosureEntry[]; contents: Map<string, unknown> };
    try { closure = resolveClosure(version, this.d.source, embeddingId ? [{ kind: 'profile', id: embeddingId, by: 'the knowledge pack embeds questions with it' }] : []); } catch (e) { if (e instanceof Unresolved) throw refuse(e.message); throw e; }

    const envSchema = buildEnvSchema(version, closure.contents, embeddingId);
    let chat: ChatAddition | null = null;
    if (chatBundle) {
      if (!this.d.chat) throw refuse('Chat deliveries are not set up in this ERZA.');
      const embedding = embeddingId ? { profileId: embeddingId, model: (closure.contents.get(`profile/${embeddingId}`) as { model: string | null; baseUrl: string | null }) } : null;
      chat = await prepareChat(this.d.chat, version.definition, options, evals, envSchema.egressHosts, embedding);
    }
    const definition = chat?.definition ?? version.definition;
    if (options.telegram && !chat) throw refuse('Telegram answers a chat delivery only: start the workflow with a chat trigger.');
    if (JSON.stringify(definition).includes(TELEGRAM_TOKEN)) throw refuse(`The workflow names ${TELEGRAM_TOKEN}; the bot token is for the runner alone.`);
    const channels = options.telegram ? telegramChannel(options.telegramLines, definition.nodes.some((n) => n.type === 'chat.handoff')) : null;
    if (chat) chat.summary.problems.push(...handoffProblems(definition, channels));
    if (channels) {
      envSchema.egressHosts = [...new Set([...envSchema.egressHosts, TELEGRAM_HOST])].sort();
      envSchema.secrets.push({ name: TELEGRAM_TOKEN, description: 'The token of the own Telegram bot of the client, from BotFather. Set it here only; it is never in the bundle.' });
    }
    if (chat) chat.summary.telegram = !!channels;
    const dataset = chat?.dataset ?? evals;
    const loose = undeclaredSecrets(version, envSchema);
    if (loose.length) throw refuse(`Step "${loose[0]}" names a secret that env.schema.json does not declare; write it as {{secret.NAME}}.`);
    const workflowJson = { schemaVersion: 1, contentHash: chat ? hashOf(definition) : version.contentHash, definition };
    const text = new Map<string, BundleText>();
    const put = (file: string, value: unknown) => text.set(file, `${JSON.stringify(value, null, 2)}\n`);
    put('workflow.json', workflowJson);
    for (const [key, content] of closure.contents) put(`closure/${key}.json`, content);
    put('closure/index.json', closure.entries);
    if (chat) for (const [file, body] of chat.files) text.set(file, body);
    else {
      put('knowledge/knowledge.json', { schemaVersion: 1, sources: [], chunkSettings: null, embeddingModelId: null, prebuiltIndex: null });
      if (this.d.limits) put('closure/limits.json', { ...this.d.limits, linkHosts: [] });
    }
    if (channels) put(CHANNELS_FILE, channels);
    put('env.schema.json', envSchema);
    put('evals/dataset.json', dataset);

    const deploy = deployFiles(this.d.nodeImage);
    if (deploy.kind === 'files') for (const [file, body] of deploy.files) text.set(file, body);
    text.set('DATA-FLOWS.md', `${dataFlows(envSchema, !!chat?.pack)}${channels ? TELEGRAM_DATA_FLOWS : ''}`);
    text.set('LICENSE.md', licenseText(this.d.licenseText));
    const forbidden = this.d.private(version);
    const findings = [
      ...lint(definition, 'workflow.json: definition', { forbidden }),
      ...[...closure.contents].flatMap(([key, content]) => lint(content, `closure/${key}.json`, { forbidden })),
      ...lint(dataset, 'evals/dataset.json', { forbidden }),
    ];
    if (findings.length) throw refuse(findings.map((f) => `${f.where} ${f.problem}.`).join(' '));

    text.set('.env.example', `${[...envSchema.env.map((e) => e.name), ...envSchema.secrets.map((s) => s.name)].map((n) => `${n}=`).join('\n')}\n\n${Object.entries({ ...RUNNER_LIMITS, ...(channels ? RUNNER_TELEGRAM_SETTINGS : {}) }).map(([name, l]) => `# ${l.about}\n# ${name}=${l.fallback}`).join('\n')}\n`);
    text.set('README.md', readme(envSchema, version.contentHash, !!chat, channels ? { handoff: !!channels.telegram?.handoff } : null));
    text.set('runner/package.json', `${JSON.stringify(RUNNER_PACKAGE, null, 2)}\n`);
    text.set('runner/package-lock.json', `${JSON.stringify(LOCKFILE, null, 2)}\n`);
    for (const f of runnerFiles()) text.set(`runner/${f.to}`, f.text);
    for (const [file, body] of text) {
      if (typeof body !== 'string') continue;
      const leaked = forbidden.filter((f) => f.length >= 4).find((f) => body.toLowerCase().includes(f.toLowerCase()));
      if (leaked) throw refuse(`${file} holds an identifier or path that belongs to the owner.`);
    }

    const release = await this.d.store.nextRelease(workflowId, audience);
    const keyId = (await this.d.signer.peek())?.keyId ?? null;
    const summary = summaryOf(version, envSchema, evals.length, await this.d.isPublished(workflowId, version.id), { audience, release, keyId, deploy: deploy.kind === 'files' ? { files: true, note: null } : { files: false, note: deploy.note }, chat: chat?.summary ?? null });
    return { version, text, envSchema, closureEntries: closure.entries.length, summary, audience, release, workflowHash: workflowJson.contentHash, knowledgeHash: chat?.knowledgeHash ?? null, chat, dataset };
  }

  async export(workflowId: string, versionId: string | null, actor: string, evals: EvalCase[] = [], options: ExportOptions = {}): Promise<ExportResult> {
    const b = await this.bundle(workflowId, versionId, evals, options);
    const { version, text, envSchema, closureEntries } = b;
    const problems = b.chat?.summary.problems ?? [];
    if (problems.length) throw refuse(problems.join(' '));
    const signer = await this.d.signer.get();
    const facts = { bundleId: randomUUID(), audience: b.audience, release: b.release, workflowHash: b.workflowHash, knowledgeHash: b.knowledgeHash, minNode: MIN_NODE, stateVersion: STATE_VERSION };
    let ran: { cases: number; passed: number; ranAt: string } | null = null;
    if (b.chat && this.d.chat) {
      const hosts = envSchema.egressHosts.join(', ') || 'no outside host';
      if (!options.confirmModelEvals) throw refuse(`The answer and refusal cases call the model at ${hosts} with passages from the client's documents. Confirm that to export.`);
      const staged = signedManifest(text, { ...facts, evals: null }, signer, new Date());
      const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-stage-'));
      try {
        for (const [file, body] of new Map<string, BundleText>([...text, ['manifest.json', staged.json], ['manifest.sig', `${staged.signature}
`]])) {
          fs.mkdirSync(path.dirname(path.join(stage, file)), { recursive: true });
          fs.writeFileSync(path.join(stage, file), body);
        }
        // The evals never start the bot, but the token is a required secret of the bundle.
        const bot = text.has(CHANNELS_FILE) ? { [TELEGRAM_TOKEN]: 'not-used-by-evals' } : {};
        const result = await runBundleEvals(stage, { ...this.d.chat.evalEnv(), ...bot, RUNNER_STATE_DIR: path.join(stage, '.state') }, this.d.chat.evalTimeoutMs);
        this.d.audit({ actor: 'person', area: 'workflows', action: 'delivery.answer-evals-run', detail: `${hosts}: ${result.cases} cases`, outcome: result.failed.length ? 'refused' : 'ok' });
        if (result.failed.length) throw refuse(`These eval cases failed: ${result.failed.join('; ')}`);
        ran = { cases: result.cases, passed: result.passed, ranAt: new Date().toISOString() };
      } finally { fs.rmSync(stage, { recursive: true, force: true }); }
    }
    const signed = signedManifest(text, { ...facts, evals: ran }, signer, new Date());
    text.set('manifest.json', signed.json);
    text.set('manifest.sig', `${signed.signature}
`);
    const exportId = `export-${randomUUID()}`;
    const out = path.join(this.d.dir, exportId);
    for (const [file, body] of text) {
      fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
      fs.writeFileSync(path.join(out, file), body);
    }
    const summary = { ...b.summary, keyId: signer.keyId };
    const record = await this.d.store.recordExport({
      exportId, workflowVersionId: version.id, actor, envSchemaHash: hashOf(envSchema), workflowId, bundleId: facts.bundleId, audience: b.audience, release: b.release,
      knowledgeHash: b.knowledgeHash, keyId: signer.keyId, evalCases: ran?.cases ?? null, evalPassed: ran?.passed ?? null,
    });
    const pack = b.chat?.pack ? `, pack ${b.knowledgeHash?.slice(0, 12)} (${b.chat.pack.documents.length} documents, ${b.chat.pack.documents.reduce((n, d) => n + d.chunks, 0)} passages)` : '';
    this.d.audit({ actor: 'person', area: 'workflows', action: 'workflow.exported', detail: `${exportId}: version ${version.number} (${version.contentHash.slice(0, 12)}), release ${b.release} for ${b.audience}, bundle ${facts.bundleId}, key ${signer.keyId}${pack}, ${ran ? `${ran.passed} of ${ran.cases} eval cases passed, ` : ''}${closureEntries} closure entries`, outcome: 'ok' });
    return { record, path: out, files: [...text.keys()].sort(), summary, publicKey: signer.publicKey };
  }
}
