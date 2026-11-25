import { randomUUID } from 'node:crypto';
import { isHiddenFinding, MEMORY_KINDS, type ImportSource, type MemoryImportReader, type MemoryKind, type MemoryProposal, type ScanKind, type SessionEvent, type SessionRecord, type SessionStatus, type TurnEnded } from '../../../../contracts/api.ts';
import { commandVerdict } from '../evidence/index.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { scanText, stripHidden } from '../../shared/scan.ts';
import type { ChatService } from '../models/index.ts';
import { looksLikeNoise, looksSensitive, norm, ruleCandidates, saysDecided, saysLasting, type Candidate } from './cues.ts';
import { becauseOf } from './basis.ts';
import type { ProposalQueue } from './proposals.ts';
import { isSlashCommand } from '../../shared/text.ts';
import { quotedFrom, restatesRequest } from './quote.ts';
import { likelyUpdate, overlap } from './supersession.ts';

// The same memory reworded: one text holds the other, or they share most of their words.
const near = (known: Set<string>, text: string, minChars: number, sameWords: number) => known.has(text) || (text.length >= minChars && [...known].some((k) => k.length >= minChars && (k.includes(text) || text.includes(k) || overlap(k, text) >= sameWords)));

// Words the person gave for one task are that task's requirements: a preference must be said to last, a decision or lesson must carry its reason.
const taskOnly = (c: { kind: string; why?: string; quote?: string; text: string }) =>
  (c.kind === 'preference' && !saysLasting(c.quote ?? c.text)) || (c.kind === 'decision' && !c.why && !saysDecided(c.quote ?? c.text)) || (c.kind === 'lesson' && !c.why);
import type { MemoryStore } from './store.ts';

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['candidates'],
  properties: {
    candidates: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['kind', 'text', 'confidence', 'quote'],
        properties: { kind: { enum: [...MEMORY_KINDS] }, text: { type: 'string' }, why: { type: 'string' }, alternative: { type: 'string' }, confidence: { type: 'number' }, quote: { type: 'string' } },
      },
    },
  },
};
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

// A cancelled or interrupted turn was stopped by the person or a restart; what it said is not settled.
const ENDED = new Set<SessionStatus>(['completed', 'failed', 'limited']);
const turnEnded = (status: SessionStatus, turn: SessionEvent[]): TurnEnded | null =>
  status === 'failed' || status === 'limited' ? status : commandVerdict(turn) === 'block' ? 'command-failed' : null;

// What the text check did to candidates; kinds and counts only, for the audit log.
export interface Screened { dropped: number; cleaned: number; unquoted: number; reported: number; restated: number; noise?: number; taskOnly?: number; kinds: Partial<Record<ScanKind, number>> }
export const screened = (): Screened => ({ dropped: 0, cleaned: 0, unquoted: 0, reported: 0, restated: 0, noise: 0, taskOnly: 0, kinds: {} });
export const screenedNote = (s: Screened) => `${s.dropped} dropped as text that tries to redirect an agent, ${s.cleaned} with hidden characters removed (${Object.entries(s.kinds).map(([k, n]) => `${k} ${n}`).join(', ')})${s.unquoted ? `, ${s.unquoted} without the words they came from` : ''}${s.reported ? `, ${s.reported} left as the agent's own report` : ''}${s.restated ? `, ${s.restated} that only repeated the request` : ''}${s.taskOnly ? `, ${s.taskOnly} meant only for that task` : ''}${s.noise ? `, ${s.noise} that only looked like a cue (an idiom, a command, a link)` : ''}`;

// After a finished, attended turn: candidates from the person's own words and the agent's final reply, never from
// tool output or files. They wait in the queue; nothing reaches a session until the person accepts it.
export class MemoryProposer {
  private readonly config: Config;
  private readonly memory: MemoryStore;
  private readonly queue: ProposalQueue;
  private readonly chat: () => ChatService | null;
  private readonly chatCloud: () => boolean;
  private readonly audit: Audit;
  private readonly forAll: (projectId: string) => boolean;
  private readonly learner: (personaId: string) => string | null;
  private readonly budget: (projectId: string | null) => Promise<boolean>;
  private readonly pending = new Set<string>();

  // forAll: a place whose turns propose for every project, the personal space above them.
  // learner: the persona's name when it is set to learn, else null.
  constructor(deps: { config: Config; memory: MemoryStore; queue: ProposalQueue; chat: () => ChatService | null; chatCloud?: () => boolean; audit?: Audit; forAll?: (projectId: string) => boolean; learner?: (personaId: string) => string | null; budget?: (projectId: string | null) => Promise<boolean> }) {
    this.config = deps.config;
    this.memory = deps.memory;
    this.queue = deps.queue;
    this.chat = deps.chat;
    this.chatCloud = deps.chatCloud ?? (() => false);
    this.audit = deps.audit ?? (() => {});
    this.forAll = deps.forAll ?? (() => false);
    this.learner = deps.learner ?? (() => null);
    // A cloud chat model is paid: each call must fit the background cap and stops when background work is paused.
    this.budget = deps.budget ?? (async () => true);
  }

  proposing(): string[] { return [...this.pending]; }

  async propose(record: SessionRecord, unattended = false): Promise<MemoryProposal[]> {
    if (!this.config.memoryProposals || unattended || record.unattended || record.scheduleId || record.parentId || !ENDED.has(record.status) || this.memory.withheld(record.projectId)) return [];
    const turn = record.events.filter((e) => e.turn === record.turn);
    const ended = turnEnded(record.status, turn);
    const said = turn.flatMap((e) => (e.kind === 'prompt' ? [e.text] : []));
    if (!said.join('').trim()) return [];
    // A turn that only ran a command holds nothing the person said; what the command reported is its own record.
    if (said.every(isSlashCommand)) return [];
    const result = turn.findLast((e) => e.kind === 'result');
    const reply = (result?.kind === 'result' && result.text) || turn.findLast((e) => e.kind === 'text')?.text || '';
    this.pending.add(record.id);
    try {
      const screen = screened();
      const found = await this.extract(said, reply, { limit: this.config.memoryProposalMax, projectId: this.forAll(record.projectId) ? null : record.projectId, sessionId: record.id, sessionTitle: record.title, sessionProjectId: record.projectId, screened: screen, ...(ended ? { ended } : {}) });
      const persona = record.persona ? { id: record.persona.id, name: this.learner(record.persona.id) } : null;
      // Only the person's own typed words may become a persona's note, never the agent's reply, a tool's output or a file.
      const kept = persona?.name ? found.map((p) => (p.source === 'rule' || p.from === 'person' ? { ...p, personaId: persona.id, personaName: persona.name! } : p)) : found;
      this.queue.add(kept);
      if (kept.length) this.audit({ actor: 'app', area: 'memory', action: 'memory proposed', outcome: `${kept.length} proposed`, projectId: record.projectId, detail: kept.map((p) => `${p.kind} ${p.id}${p.rejectedBefore ? ' again' : ''}`).join(', ') });
      if (screen.dropped || screen.cleaned || screen.unquoted || screen.reported || screen.restated || screen.noise || screen.taskOnly) this.audit({ actor: 'app', area: 'memory', action: 'memory proposals checked', outcome: `${screen.dropped} dropped`, projectId: record.projectId, detail: screenedNote(screen) });
      return kept;
    } finally {
      this.pending.delete(record.id);
    }
  }

  // Who would read text now: the chat model when it may, else the rules.
  reader(): MemoryImportReader {
    const chat = this.usableChat();
    return chat ? { by: 'model', model: chat.id, cloud: this.chatCloud() } : { by: 'rules', model: null, cloud: false };
  }

  // Filtered, de-duplicated and redacted candidates from the person's words; the caller queues them. Redirecting text
  // drops a candidate unless the person typed it, then it is flagged; hidden characters are taken out of it.
  async extract(said: string[], reply: string, o: { limit: number; projectId: string | null; sessionId: string; sessionTitle: string; sessionProjectId?: string; imported?: ImportSource; inputChars?: number; signal?: AbortSignal; screened?: Screened; ended?: TurnEnded }): Promise<MemoryProposal[]> {
    const byModel = await this.byModel(said, reply, o);
    const found = byModel?.candidates ?? ruleCandidates(said, this.config.memoryEntryChars, this.config.memoryRuleMinWords);
    const known = new Set([...this.memory.current().filter((e) => e.projectId === null || e.projectId === o.projectId), ...this.queue.list().filter((p) => p.projectId === o.projectId)].map((e) => norm(e.text)));
    const kept: MemoryProposal[] = [];
    const screen = o.screened ?? screened();
    // Steering words the person typed are theirs to keep; the same words from a reply, a tool or an import are not.
    const ownSteering = new Set(o.imported ? [] : said.flatMap((t) => scanText(t, this.config).filter((f) => f.kind === 'steering').map((f) => f.reason)));
    for (const raw of found) {
      if (kept.length >= o.limit) break;
      if (raw.confidence < this.config.memoryProposalMinConfidence) continue;
      let findings: ReturnType<typeof scanText>;
      try { findings = scanText([raw.text, raw.why, raw.alternative].filter(Boolean).join('\n'), this.config).filter((f) => f.kind === 'steering' || isHiddenFinding(f)); } catch { screen.dropped++; continue; }
      for (const f of findings) screen.kinds[f.kind] = (screen.kinds[f.kind] ?? 0) + f.count;
      const steering = findings.filter((f) => f.kind === 'steering');
      if (steering.some((f) => !ownSteering.has(f.reason))) { screen.dropped++; continue; }
      // A rule candidate is the person's own sentence. A model's must point at the words it came from, and a
      // preference is the person's to state: one found only in the reply is the agent's wording, not theirs.
      const from = byModel ? quotedFrom(raw.quote, byModel.person, byModel.reply, this.config.memoryProposalQuoteChars) : 'person';
      if (!from || (raw.kind === 'preference' && from !== 'person')) { screen.unquoted++; continue; }
      if (from === 'reply' && !this.fromReply(raw)) { screen.reported++; continue; }
      // A request repeated back is not a decision: no reason given, no "we decided", and it is most of the message's opening.
      const words = raw.quote ?? raw.text;
      if (raw.kind === 'decision' && from === 'person' && !raw.why && !saysDecided(words) && restatesRequest(words, said, this.config.memoryProposalRequestShare)) { screen.restated++; continue; }
      if (byModel && taskOnly(raw)) { screen.taskOnly = (screen.taskOnly ?? 0) + 1; continue; }
      const parts = [raw.text, raw.why, raw.alternative].map((t) => (t ? stripHidden(t) : null));
      const removed = parts.reduce((n, part) => n + (part?.removed ?? 0), 0);
      if (removed) screen.cleaned++;
      const [text, why, alternative] = parts.map((part) => part?.text.trim() || undefined);
      const c = { ...raw, text: text ?? '', why, alternative };
      if (!c.text || looksSensitive([c.text, c.why, c.alternative].join(' '))) continue;
      if (looksLikeNoise(c.text)) { screen.noise = (screen.noise ?? 0) + 1; continue; }
      if (this.queue.sawAgain(c.text, o.projectId, o.sessionId) || near(known, norm(c.text), this.config.memoryProposalQuoteChars, this.config.memoryDuplicateOverlap)) continue;
      const update = likelyUpdate({ text: c.text, kind: c.kind, projectId: o.projectId }, this.memory.current(), this.config.memorySupersedeOverlap);
      const p: MemoryProposal = {
        id: randomUUID(), kind: c.kind, text: c.text, ...(c.why ? { why: c.why } : {}), ...(c.alternative ? { alternative: c.alternative } : {}), ...(removed ? { hiddenRemoved: removed } : {}),
        ...(steering.length ? { steering: steering[0].reason } : {}),
        ...(update ? { supersedes: [update.entry.id], replaces: { text: update.entry.text, reason: `${Math.round(update.overlap * 100)}% of its words match this earlier memory of the same kind.` } } : {}),
        ...(byModel && raw.quote ? { quote: stripHidden(raw.quote).text.trim().slice(0, this.config.memoryEntryChars), from } : {}),
        ...(o.ended ? { turnEnded: o.ended } : {}),
        projectId: o.projectId, sessionId: o.sessionId, sessionTitle: redactSecrets(o.sessionTitle).text, ...(o.sessionProjectId ? { sessionProjectId: o.sessionProjectId } : {}),
        source: o.imported ? 'import' : byModel ? 'model' : 'rule', ...(o.imported ? { importedFrom: o.imported } : {}), confidence: c.confidence, createdAt: new Date().toISOString(),
      };
      p.because = becauseOf(p);
      const hold = this.queue.held(p);
      if (!hold.offer) continue;
      known.add(norm(c.text));
      kept.push(hold.again ? { ...p, rejectedBefore: hold.again } : p);
    }
    return kept;
  }

  // What an agent says of its own work is mostly status; a decision or a lesson with its reason is the part that lasts.
  private fromReply(c: Candidate): boolean {
    const allowed = this.config.memoryProposalsFromReply;
    return allowed === 'all' || (allowed === 'reasoned' && (c.kind === 'decision' || c.kind === 'lesson') && Boolean(c.why));
  }

  // Model proposals made before today's checks: without the words they came from, or meant only for their task.
  withdrawUnquoted(): number {
    const gone = this.queue.withdraw((p) => p.source === 'model' && (!p.quote || taskOnly(p)));
    if (gone) this.audit({ actor: 'app', area: 'memory', action: 'memory proposals withdrawn', outcome: `${gone} withdrawn`, detail: 'made before the current checks: no quoted words, or meant only for that task' });
    return gone;
  }

  private usableChat(): ChatService | null {
    return this.chatCloud() && !this.memory.settings().cloudProposals ? null : this.chat();
  }

  // null: no chat model, a cloud one the person has not let read finished turns, or an unusable answer; the rules decide instead.
  private async byModel(said: string[], reply: string, o: { projectId: string | null; sessionTitle: string; imported?: ImportSource; inputChars?: number; signal?: AbortSignal; ended?: TurnEnded }): Promise<{ candidates: Candidate[]; person: string; reply: string } | null> {
    const chat = this.usableChat();
    if (!chat || (this.chatCloud() && !(await this.budget(o.projectId)))) return null;
    const total = o.inputChars ?? this.config.memoryProposalInputChars;
    const half = reply ? Math.floor(total / 2) : total;
    const person = redactSecrets(said.join('\n\n')).text.slice(0, half);
    const shown = reply ? redactSecrets(reply).text.slice(0, half) : '';
    const data = JSON.stringify({
      personSaid: person, ...(shown ? { assistantFinalReply: shown } : {}), ...(o.ended ? { turnEnded: o.ended } : {}),
      ...(o.imported ? { conversationTitle: redactSecrets(o.sessionTitle).text } : {}),
    });
    try {
      const answer = JSON.parse(await chat.complete([{ role: 'system', content: this.config.memoryProposalPrompt }, { role: 'user', content: data }], { json: SCHEMA, maxTokens: this.config.memoryProposalMaxTokens, signal: o.signal })) as { candidates?: unknown };
      if (!Array.isArray(answer.candidates)) return null;
      const candidates = answer.candidates.flatMap((c: Record<string, unknown>): Candidate[] => {
        const text = str(c?.text);
        const kind = c?.kind as MemoryKind;
        const confidence = typeof c?.confidence === 'number' ? Math.min(1, Math.max(0, c.confidence)) : 0;
        if (!text || text.length > this.config.memoryEntryChars || !MEMORY_KINDS.includes(kind)) return [];
        return [{ kind, text, why: str(c.why), alternative: str(c.alternative), confidence, quote: str(c.quote) }];
      });
      return { candidates, person, reply: shown };
    } catch { return null; }
  }
}
