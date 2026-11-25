import { randomUUID } from 'node:crypto';
import type { AuditActor, AuditRow, CommandRule, CommandSuggestion } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';
import { commandKind, matches, parsePattern, patternProblem, patternText, touchesProtected } from './command-pattern.ts';
import { isAnswer, offerable, tallyAnswers } from './command-suggest.ts';
import { cmdName, simpleCommand } from './command-lexer.ts';
import { commandDanger } from './danger.ts';
import { isProtected } from './protected.ts';
import { isKitCommand } from './kit-runner.ts';
import { DAY_MS } from '../../shared/time.ts';

const FILE = 'command-rules.json';
// An option naming a file the command writes its output to: a rule allows running a command, not overwriting a file.
const OUTPUT_OPTION = /^(--output(-document)?|-outfile)([=:]|$)/i;

// They reach another machine or run a package by name: allowed for a session only as the exact command, never suggested as a rule.
const EXACT_ONLY = new Set(['git push', 'gh api', 'ssh', 'scp', 'docker run', 'docker exec', 'podman run', 'podman exec', 'kubectl exec', 'npm exec', 'npm x', 'pnpm exec', 'yarn exec', 'pnpm dlx', 'yarn dlx', 'npx', 'bunx', 'bun x']);
const exactOnly = (words: string[]) => { const program = cmdName(words[0] ?? ''); return EXACT_ONLY.has(program) || EXACT_ONLY.has(`${program} ${words[1] ?? ''}`); };

// declined: suggestions the person asked never to see again.
interface Kept { rules: CommandRule[]; declined: string[] }

// Each project's command rules, and the commands ERZA offers as rules from what the person kept allowing.
export class CommandRules {
  private readonly config: Config;
  private readonly store: Store;
  private readonly history: (projectId: string) => AuditRow[];
  private readonly audit: Audit;
  private readonly file: Record<string, Kept>;
  private readonly offered = new Set<string>();
  private readonly answers = new Map<string, AuditRow[]>();

  constructor(config: Config, store: Store, history: (projectId: string) => AuditRow[] = () => [], audit: Audit = () => {}) {
    this.config = config;
    this.store = store;
    this.history = history;
    this.audit = audit;
    let raw: unknown = {};
    try { raw = store.readJson<unknown>(FILE, {}); } catch { store.quarantine(FILE); }
    this.file = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, Kept>) : {};
  }

  list(projectId: string): CommandRule[] { return this.kept(projectId).rules; }

  add(projectId: string, text: unknown, root: string, actor: AuditActor = 'person', via = ''): CommandRule {
    if (typeof text !== 'string' || !text.trim()) throw new HttpError('Write the command the rule allows.');
    if (text.length > this.config.approvalRuleChars) throw new HttpError(`A rule names at most ${this.config.approvalRuleChars} characters.`);
    const p = parsePattern(text);
    if (typeof p === 'string') throw new HttpError(p);
    // Running the project's own kit runner is allowed; the protection on its folder is against rewriting it.
    const problem = patternProblem(p, this.check(root), isKitCommand(patternText(p), root));
    if (problem) throw new HttpError(problem);
    const pattern = patternText(p);
    const kept = this.kept(projectId);
    const same = kept.rules.find((r) => r.pattern === pattern);
    if (same) return same;
    if (kept.rules.length >= this.config.approvalRuleLimit) throw new HttpError(`A project keeps at most ${this.config.approvalRuleLimit} rules; remove one first.`, 409);
    const rule: CommandRule = { id: randomUUID(), pattern, addedAt: new Date().toISOString(), uses: 0 };
    this.save(projectId, { rules: [...kept.rules, rule], declined: kept.declined.filter((d) => d !== pattern) });
    this.audit({ actor, area: 'approvals', action: 'command rule added', projectId, detail: pattern + via, outcome: 'added' });
    return rule;
  }

  remove(projectId: string, id: string, via = ''): CommandRule {
    const kept = this.kept(projectId);
    const rule = kept.rules.find((r) => r.id === id);
    if (!rule) throw new HttpError('No such rule.', 404);
    this.save(projectId, { ...kept, rules: kept.rules.filter((r) => r !== rule) });
    this.audit({ actor: 'person', area: 'approvals', action: 'command rule removed', projectId, detail: rule.pattern + via, outcome: 'removed' });
    return rule;
  }

  decline(projectId: string, pattern: unknown): void {
    if (typeof pattern !== 'string' || !pattern.trim()) throw new HttpError('Name the suggestion to stop offering.');
    const kept = this.kept(projectId);
    if (kept.declined.includes(pattern)) return;
    this.save(projectId, { ...kept, declined: [pattern, ...kept.declined].slice(0, this.config.approvalRuleLimit) });
    this.audit({ actor: 'person', area: 'approvals', action: 'command suggestion declined', projectId, outcome: 'declined' });
  }

  match(projectId: string, command: string, root: string): CommandRule | null {
    const pattern = this.matchAny(this.list(projectId).map((r) => r.pattern), command, root);
    return this.list(projectId).find((r) => r.pattern === pattern) ?? null;
  }

  // A flagged command, one naming a protected place or one writing its output to a file is never answered by a rule or a session grant, whatever it says.
  matchAny(patterns: string[], command: string, root: string): string | null {
    const words = simpleCommand(command);
    if (!words || !patterns.length) return null;
    const check = this.check(root);
    if (commandDanger(command, check) || (!isKitCommand(command, root) && touchesProtected(words, check.protects)) || words.some((w) => OUTPUT_OPTION.test(w))) return null;
    return patterns.find((text) => { const p = parsePattern(text); return typeof p !== 'string' && matches(p, words); }) ?? null;
  }

  // A kind grant answers only a command that could itself be offered: no URL, secret or path out of the project.
  matchKind(patterns: string[], command: string, root: string): string | null {
    const words = simpleCommand(command);
    return words && offerable(patternText({ words, tail: '' }), root) ? this.matchAny(patterns, command, root) : null;
  }

  // The kind this command may be allowed as for a session, or null when it or its kind is unsafe to offer.
  kindOf(command: string, root: string): string | null {
    const words = simpleCommand(command);
    if (!words || exactOnly(words) || !this.fits(patternText({ words, tail: '' }), root)) return null;
    const kind = patternText(commandKind(words));
    return this.fits(kind, root) ? kind : null;
  }

  private fits(text: string, root: string): boolean {
    const p = parsePattern(text);
    return typeof p !== 'string' && offerable(text, root) && !patternProblem(p, this.check(root));
  }

  used(projectId: string, id: string): void {
    const kept = this.kept(projectId);
    this.save(projectId, { ...kept, rules: kept.rules.map((r) => (r.id === id ? { ...r, uses: r.uses + 1, lastUsedAt: new Date().toISOString() } : r)) });
  }

  suggestions(projectId: string, root: string): CommandSuggestion[] {
    const since = Date.now() - this.config.approvalSuggestDays * DAY_MS;
    const { declined } = this.kept(projectId);
    const out: CommandSuggestion[] = [];
    for (const [pattern, t] of tallyAnswers(this.answered(projectId, since), since, (exact) => this.fits(exact, root))) {
      if (t.denied || t.unfit || t.times < this.config.approvalSuggestMin || t.sessions.size < this.config.approvalSuggestSessions || declined.includes(pattern)) continue;
      const p = parsePattern(pattern);
      if (typeof p === 'string' || exactOnly(p.words) || !offerable(pattern, root) || patternProblem(p, this.check(root)) || this.match(projectId, pattern, root)) continue;
      out.push({ pattern, times: t.times, sessions: t.sessions.size });
    }
    return out.sort((a, b) => b.times - a.times);
  }

  // At most once per session for each command, on its approval card.
  offer(projectId: string, sessionId: string, command: string, root: string): CommandSuggestion | null {
    const words = simpleCommand(command);
    if (!words) return null;
    const pattern = patternText(commandKind(words));
    const key = `${sessionId}\0${pattern}`;
    if (this.offered.has(key)) return null;
    const found = this.suggestions(projectId, root).find((s) => s.pattern === pattern) ?? null;
    if (found) this.offered.add(key);
    return found;
  }

  // Called for every row the log records, so a project's answers are read from the log once and kept up after that.
  note(row: AuditRow): void {
    if (row.projectId && isAnswer(row)) this.answers.get(row.projectId)?.push(row);
  }

  private answered(projectId: string, since: number): AuditRow[] {
    const held = this.answers.get(projectId) ?? this.history(projectId).filter(isAnswer).reverse();
    const kept = held.filter((r) => Date.parse(r.at) >= since).slice(-this.config.auditListLimit);
    this.answers.set(projectId, kept);
    return kept;
  }

  forgetProject(projectId: string): void {
    this.answers.delete(projectId);
    if (!(projectId in this.file)) return;
    delete this.file[projectId];
    this.store.writeJson(FILE, this.file);
  }

  private check(root: string) {
    return { maxChars: this.config.dangerCheckMaxChars, parseChars: this.config.dangerCheckParseChars, protects: (target: string) => isProtected(target, root, this.config.protectedPaths) };
  }

  private kept(projectId: string): Kept {
    const k = Object.hasOwn(this.file, projectId) ? this.file[projectId] : undefined;
    return { rules: Array.isArray(k?.rules) ? k.rules : [], declined: Array.isArray(k?.declined) ? k.declined : [] };
  }

  private save(projectId: string, kept: Kept): void {
    this.file[projectId] = kept;
    this.store.writeJson(FILE, this.file);
  }
}
