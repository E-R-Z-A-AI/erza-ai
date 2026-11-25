import type { AssistantRouteResponse, AssistantTurn } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { ChannelLang } from '../../shared/config/approval-channels.ts';
import type { OwnerChatConfig } from '../../shared/config/owner-chat.ts';
import { RateLimiter } from '../../shared/rate-limit.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import { outsideText, type AskSource, type ChannelCard, type ChatReply, type PairedText, type TextHandler } from '../approval-channels/index.ts';
import ar from './strings.ar.json' with { type: 'json' };
import en from './strings.en.json' with { type: 'json' };

type LineKey = keyof typeof en;
const TABLES: Record<ChannelLang, Record<LineKey, string>> = { en, ar };

export interface OwnerChatDeps {
  config: OwnerChatConfig & { approvalChannelLang: ChannelLang; assistantHistoryTurns: number };
  // The Home chat's own answering path, in process: the same decisions, proposals and audit as typing it on Home.
  ask: (text: string, history: AssistantTurn[]) => Promise<AssistantRouteResponse>;
  confirm: (proposalId: string) => Promise<void>;
  reject: (proposalId: string) => Promise<void>;
  store: Store;
  audit: Audit;
  now?: () => number;
}

interface Offered { id: string; label: string; text: string; projectId: string | null; expiresAt: number; risk: string | null }
interface DayCount { day: string; count: number }

const FILE = 'owner-chat.json';
const MAX_OFFERED = 20;
// Control and direction marks out of what the person typed, so nothing hidden rides along into the request.
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F‎‏؜‪-‮⁦-⁩]/g;

class Refused extends Error {}

// Talking with ERZA from the paired chat: limits first, then the Home chat's path; a request to act comes back as buttons, never acts by itself.
export function createOwnerChat(d: OwnerChatDeps): { handle: TextHandler; proposals: AskSource } {
  const c = d.config;
  const now = () => d.now?.() ?? Date.now();
  const t = (key: LineKey, vars: Record<string, string> = {}) => TABLES[c.approvalChannelLang][key].replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
  const limiter = new RateLimiter({ perMinute: c.ownerChatPerMin, burst: c.ownerChatBurst, maxKeys: 4 }, now);
  const history: AssistantTurn[] = [];
  const offered = new Map<string, Offered>();
  const refused = (reason: string): ChatReply => {
    d.audit({ actor: 'app', area: 'approvals', action: 'owner chat refused', detail: '', outcome: reason });
    return { text: t(reason as LineKey) };
  };

  // The day's count is kept on disk, so a restart does not reset the daily limit; no text is stored.
  const countToday = (): boolean => {
    const day = new Date(now()).toISOString().slice(0, 10);
    const saved = d.store.readJsonOrAside<DayCount>(FILE, { day, count: 0 }, isRecord);
    const count = saved.day === day && typeof saved.count === 'number' ? saved.count : 0;
    if (count >= c.ownerChatPerDay) return false;
    d.store.writeJson(FILE, { day, count: count + 1 } satisfies DayCount);
    return true;
  };

  const cardOf = (o: Offered): ChannelCard => ({
    kind: 'proposal', projectId: o.projectId, runId: 'proposal', interruptId: o.id, workflowId: 'proposal',
    workflowName: t('proposalTitle'), step: o.label, question: o.text, why: '', preview: '',
    onApprove: t('proposalApprove'), onReject: t('proposalReject'), risk: o.risk,
    dueAt: o.expiresAt, since: new Date(now()).toISOString(), canNote: false, remember: null,
  });

  const reply = (r: AssistantRouteResponse, text: string): ChatReply => {
    if (r.proposal && r.proposalId) {
      if (r.proposal.route !== 'session') { void d.reject(r.proposalId).catch(() => {}); return { text: t('openErza', { label: r.proposal.label }) }; }
      // A flagged request repeats in full what will start, not the label's shortened words.
      const risk = r.proposal.risk.length ? `${r.proposal.label.split(': ')[0]}: ${text}` : null;
      const o: Offered = { id: r.proposalId, label: r.proposal.label, text, projectId: r.proposal.target, expiresAt: Date.parse(r.proposal.expiresAt), risk };
      offered.set(o.id, o);
      while (offered.size > MAX_OFFERED) offered.delete(offered.keys().next().value!);
      return { text: t('proposal'), ask: cardOf(o) };
    }
    if (r.choice) return { text: t('choice', { question: r.choice.question, options: r.choice.candidates.map((p) => `- ${p.name}`).join('\n') }) };
    if (r.answer) return { text: r.answer.text };
    return { text: t('failed') };
  };

  const handle: TextHandler = async (m: PairedText) => {
    const text = m.text.replace(HIDDEN, '').trim();
    if (now() - m.sentAt > c.ownerChatMaxAgeMs) return refused('late');
    if (text.length > c.ownerChatMessageChars) return refused('tooLong');
    if (limiter.take('owner') > 0) return refused('tooFast');
    if (!countToday()) return refused('dayCap');
    let timer: NodeJS.Timeout | undefined;
    try {
      const r = await Promise.race([
        d.ask(text, [...history]),
        new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Refused('timeout')), c.ownerChatTimeoutMs); timer.unref?.(); }),
      ]);
      const out = reply(r, text);
      const shown = outsideText(redactSecrets(out.text).text, c.ownerChatReplyChars);
      history.push({ asked: text, answered: shown });
      while (history.length > d.config.assistantHistoryTurns) history.shift();
      d.audit({ actor: 'person', area: 'approvals', action: 'owner chat answered', detail: `${r.proposal ? `proposal ${r.proposal.route}` : r.choice ? 'choice' : r.decision.route} · ${text.length} chars in · ${shown.length} chars out`, outcome: out.ask ? 'buttons sent' : 'answered' });
      return { ...out, text: shown };
    } catch (e) {
      d.audit({ actor: 'app', area: 'approvals', action: 'owner chat refused', detail: '', outcome: e instanceof Refused ? 'timeout' : 'failed' });
      return { text: t('failed') };
    } finally { clearTimeout(timer); }
  };

  const proposals: AskSource = {
    open: async (_runId, id) => { const o = offered.get(id); return o && o.expiresAt > now() ? cardOf(o) : null; },
    decide: async (_runId, id, decision) => {
      if (!offered.delete(id)) throw new Error('This request is no longer open.');
      await (decision === 'approve' ? d.confirm(id) : d.reject(id));
    },
  };
  return { handle, proposals };
}
