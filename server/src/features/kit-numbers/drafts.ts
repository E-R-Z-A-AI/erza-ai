import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { KitDocDraft } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { runProcess } from '../../shared/process.ts';
import type { Store } from '../../shared/store.ts';
import { Ladder, LadderState, type RungInput, type Tried } from '../ladder/index.ts';
import type { ChatService } from '../models/index.ts';
import { isoDay, type DriftResult } from './commands.ts';
import { applyEdits, envelopeSchema, parseEdits, targetSections } from './envelope.ts';

const FILE = 'kit-drafts.json';

// A finding opens with the doc it is about in backticks, as `doc` or `doc:line`.
export function findingsByDoc(findings: string[]): Map<string, string[]> {
  const docs = new Map<string, string[]>();
  for (const f of findings) {
    const doc = /^`([^`:]+)(?::\d+)?`/.exec(f)?.[1];
    if (doc) docs.set(doc, [...(docs.get(doc) ?? []), f]);
  }
  return docs;
}

// The model sometimes fences the whole file anyway.
export const unfenced = (text: string): string => {
  const m = /^\s*```[\w-]*\r?\n([\s\S]*?)\r?\n```\s*$/.exec(text);
  return m ? m[1] : text;
};

const inRepo = (root: string, doc: string) => {
  const full = path.resolve(root, doc);
  const rel = path.relative(root, full);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? full : null;
};

// Paths in backticks on lines the draft adds that do not exist in the repository: the kit's own drift rule, applied
// to the fix. A local model asked to repair a wrong path tends to guess another one.
export function inventedPaths(root: string, before: string, after: string): string[] {
  const old = new Set(before.split(/\r?\n/));
  const named = after.split(/\r?\n/).filter((l) => !old.has(l)).flatMap((l) => [...l.matchAll(/`([^`\s]+\/[^`\s]*)`/g)].map((m) => m[1].replace(/:\d+$/, '')));
  return [...new Set(named)].filter((p) => !/^[a-z]+:\/\/|[*?{]/i.test(p) && inRepo(root, p) !== null && !fs.existsSync(inRepo(root, p)!));
}

// Lines the draft removes that no finding points at. Findings name their line (`doc:57`); a removed line more than
// NEAR lines from every named one is a deletion nobody asked for. Findings without line numbers allow any change.
const NEAR = 2;
export function unaskedRemovals(findings: string[], before: string, after: string): number[] {
  const named = findings.map((f) => Number(/^`[^`:]+:(\d+)`/.exec(f)?.[1])).filter((n) => n > 0);
  if (!named.length) return [];
  const left = new Map<string, number>();
  for (const l of after.split(/\r?\n/)) left.set(l, (left.get(l) ?? 0) + 1);
  const removed: number[] = [];
  before.split(/\r?\n/).forEach((l, i) => {
    const n = left.get(l) ?? 0;
    if (n) left.set(l, n - 1);
    else if (l.trim() && !named.some((k) => Math.abs(k - (i + 1)) <= NEAR)) removed.push(i + 1);
  });
  return removed;
}

// Share of the doc's non-blank lines the draft removes or rewrites. A drift finding asks for an update; a local model
// asked to update a long runbook replaced it with a summary.
export function rewrittenShare(before: string, after: string): number {
  const left = new Map<string, number>();
  for (const l of after.split(/\r?\n/)) left.set(l, (left.get(l) ?? 0) + 1);
  const lines = before.split(/\r?\n/).filter((l) => l.trim());
  let gone = 0;
  for (const l of lines) {
    const n = left.get(l) ?? 0;
    if (n) left.set(l, n - 1);
    else gone++;
  }
  return lines.length ? gone / lines.length : 0;
}

// Doc changes drafted from drift findings, kept in ERZA's own folder; the doc is only written when a person approves.
export class DocDrafts {
  private readonly config: Config;
  private readonly store: Store;
  private readonly ladder: Ladder;

  constructor(config: Config, store: Store, chat: () => ChatService | null, ladder?: Ladder) {
    this.config = config;
    this.store = store;
    this.ladder = ladder ?? new Ladder(config, new LadderState(store), () => {}, { local: chat, api: () => null });
  }

  list(): KitDocDraft[] { return this.store.readJsonOrAside<KitDocDraft[]>(FILE, [], Array.isArray); }
  waiting(): KitDocDraft[] { return this.list().filter((d) => d.state === 'waiting'); }
  get(id: string): KitDocDraft {
    const d = this.list().find((x) => x.id === id);
    if (!d) throw new HttpError('No such draft.', 404);
    return d;
  }

  private save(all: KitDocDraft[]): void {
    const waiting = all.filter((d) => d.state === 'waiting');
    const decided = all.filter((d) => d.state !== 'waiting').slice(0, this.config.kitDraftLimit);
    this.store.writeJson(FILE, [...waiting.slice(0, this.config.kitDraftLimit), ...decided]);
  }

  // One draft per doc the findings name; a doc already waiting for a decision is not drafted twice.
  async draft(projectId: string, root: string, drift: DriftResult): Promise<{ drafted: number; skipped: string[] }> {
    const skipped: string[] = [];
    const history = await this.history(root);
    let drafted = 0;
    const made: string[] = [];
    let covered = 0;
    for (const [doc, findings] of findingsByDoc(drift.findings)) {
      const full = inRepo(root, doc);
      if (!full || !fs.existsSync(full)) { skipped.push(`${doc}: does not exist, so there is nothing to edit.`); continue; }
      if (this.waiting().some((d) => d.projectId === projectId && d.doc === doc)) { skipped.push(`${doc}: a draft is already waiting.`); continue; }
      const before = fs.readFileSync(full, 'utf8');
      if (before.length > this.config.kitDraftDocChars) { skipped.push(`${doc}: longer than ${this.config.kitDraftDocChars} characters.`); continue; }
      const climbed = await this.ladder.climb('doc-draft', (input) => this.attempt(input, { root, doc, findings, before, history }), projectId);
      if (climbed.value === null) { skipped.push(`${doc}: ${climbed.why}`); continue; }
      const after = climbed.value;
      const draft: KitDocDraft = { id: randomUUID(), projectId, doc, findings, proposalFile: drift.written, createdAt: new Date().toISOString(), before, after, state: 'waiting', ...(climbed.rung ? { rung: climbed.rung } : {}) };
      this.save([draft, ...this.list()]);
      made.push(draft.id);
      covered += findings.length;
      drafted++;
    }
    // The report closes with its drafts only when they cover all of it; otherwise it stays in the inbox for the rest.
    if (made.length && covered < drift.findings.length) this.save(this.list().map((d) => (made.includes(d.id) ? { ...d, proposalFile: null } : d)));
    return { drafted, skipped };
  }

  private async attempt({ rung, chat, cli, refusals }: RungInput, job: { root: string; doc: string; findings: string[]; before: string; history: string }): Promise<Tried<string>> {
    const { root, doc, findings, before, history } = job;
    const lf = before.replace(/\r\n/g, '\n');
    const redo = refusals.length ? ['', 'Earlier attempts were refused for these reasons; avoid them:', ...refusals.map((r) => `- ${r}`)] : [];
    const head = [`File: ${doc}`, '', 'Findings:', ...findings.map((f) => `- ${f}`), '', 'Recent commits of the code:', history, ''];
    let after: string;
    if (cli || (rung === 'local' && this.config.ladderEnvelope)) {
      const user = [...head, cli ? 'The whole file:' : 'The part of the file to change:', cli ? lf : targetSections(lf, findings), ...redo].join('\n');
      const raw = cli
        ? (await cli([this.config.kitDraftEditPrompt, '', user].join('\n'))).text
        : await chat!.complete([{ role: 'system', content: this.config.kitDraftEditPrompt }, { role: 'user', content: user }], { maxTokens: this.config.kitDraftMaxTokens, whole: true, json: envelopeSchema(doc) });
      const parsed = parseEdits(raw, doc);
      if ('code' in parsed) return { kind: 'refused', ...parsed };
      const applied = applyEdits(lf, parsed.edits);
      if ('code' in applied) return { kind: 'refused', ...applied };
      after = applied.text;
    } else {
      const user = [...head, 'The current file:', before, ...redo].join('\n');
      after = unfenced(await chat!.complete([{ role: 'system', content: this.config.kitDraftPrompt }, { role: 'user', content: user }], { maxTokens: this.config.kitDraftMaxTokens, whole: true }));
    }
    // The doc keeps its own line endings and final newline: otherwise every line would show as changed.
    const eol = before.includes('\r\n') ? '\r\n' : '\n';
    after = after.replace(/\r?\n/g, eol);
    if (before.endsWith('\n') && !after.endsWith('\n')) after += eol;
    if (!after.trim() || after.trim() === before.trim()) return { kind: 'nothing', reason: 'the model found nothing to change.' };
    const invented = inventedPaths(root, before, after);
    if (invented.length) return { kind: 'refused', code: 'invented-path', reason: `the model's change names ${invented.map((p) => `\`${p}\``).join(', ')}, which does not exist, so it was not offered.` };
    const share = rewrittenShare(before, after);
    if (share > this.config.kitDraftMaxRewriteShare) return { kind: 'refused', code: 'rewrite-share', reason: `the model's change rewrites ${Math.round(share * 100)}% of its lines, more than an update needs, so it was not offered.` };
    const unasked = unaskedRemovals(findings, before, after);
    if (unasked.length) return { kind: 'refused', code: 'unasked-removal', reason: `the model's change also removes line(s) ${unasked.slice(0, 5).join(', ')}, which no finding names, so it was not offered.` };
    return { kind: 'accepted', value: after };
  }

  // Written only while the doc is still exactly what the draft was made from; otherwise the draft is stale.
  apply(id: string, root: string, by: string): KitDocDraft {
    const d = this.get(id);
    if (d.state !== 'waiting') throw new HttpError(`This draft is already ${d.state}.`, 409);
    const full = inRepo(root, d.doc);
    if (!full) throw new HttpError('The draft names a file outside the project.', 400);
    const now = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (now !== d.before) return this.decide(id, 'stale', by, 'The doc changed after this draft was made; nothing was written.');
    // Beside the doc, then renamed over it: a write that fails leaves the doc as it was.
    const temp = `${full}.${randomUUID()}.erza-draft`;
    try {
      fs.writeFileSync(temp, d.after, 'utf8');
      fs.renameSync(temp, full);
    } catch (error) {
      fs.rmSync(temp, { force: true });
      throw new HttpError(`${d.doc} could not be written, and is unchanged: ${(error as Error).message}`, 409);
    }
    return this.decide(id, 'applied', by);
  }

  reject(id: string, by: string): KitDocDraft {
    if (this.get(id).state !== 'waiting') throw new HttpError('This draft is already decided.', 409);
    return this.decide(id, 'rejected', by);
  }

  // Whether every draft from one drift report has been decided, so the report itself can be closed.
  settled(projectId: string, proposalFile: string): boolean {
    return !this.list().some((d) => d.projectId === projectId && d.proposalFile === proposalFile && d.state === 'waiting');
  }

  forgetProject(projectId: string): void { this.save(this.list().filter((d) => d.projectId !== projectId)); }

  private decide(id: string, state: KitDocDraft['state'], by: string, problem?: string): KitDocDraft {
    let done: KitDocDraft | null = null;
    this.save(this.list().map((d) => (d.id === id ? (done = { ...d, state, decidedBy: by, decidedAt: new Date().toISOString(), ...(problem ? { problem } : {}) }) : d)));
    return done!;
  }

  private async history(root: string): Promise<string> {
    const run = await runProcess(this.config.git, ['-C', root, 'log', '--no-merges', `--since=${isoDay(this.config.driftDays)}`, '--format=%h %ad %s', '--date=short', '--stat=120'], { cwd: root, timeoutMs: this.config.diagnosticTimeoutMs, outputLimitChars: this.config.kitDraftLogChars });
    return run.outcome === 'exited' && run.exitCode === 0 ? run.stdout.trim().slice(0, this.config.kitDraftLogChars) || '(no commits)' : '(the history could not be read)';
  }
}
