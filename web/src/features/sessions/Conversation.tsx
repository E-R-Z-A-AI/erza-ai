import { Play, ShieldX } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';
import type { SessionRecord } from '../../../../contracts/api.ts';
import { duration, ticking } from '../../shared/format.ts';
import { settings } from '../../shared/settings.ts';
import { SESSION, UNANSWERED, lookOf } from '../../shared/status.ts';
import { tokenWords } from '../../shared/usage.ts';
import { Bidi, Notice, Output, StateCell, StateText, cx } from '../../shared/ui.tsx';
import { Approval, type DecideFn, type Decision } from './Approval.tsx';
import { failureHelp } from './failureHelp.ts';
import { Reply, Request } from './Messages.tsx';
import { PersonalSpace, RememberContext } from './RememberAction.tsx';
import { hookBlocked, hookReason, notesOf, turnEnds, type ConversationEntry } from './timeline.ts';
import { TurnSummary } from './TurnSummary.tsx';
import { Work } from './Work.tsx';

export type { Decision } from './Approval.tsx';

// A runtime can report dozens of servers from its own plugins; a short list reads inline, a long one as counts.
function RuntimeServers({ servers }: { servers: { name: string; status: string }[] }) {
  const all = servers.map((s) => `${s.name} (${s.status})`).join(', ');
  if (servers.length <= settings.runtimeServersInline) return <span className="block">Connections the agent has: {all}</span>;
  const counts = [...servers.reduce((m, s) => m.set(s.status, (m.get(s.status) ?? 0) + 1), new Map<string, number>())].map(([status, n]) => `${n} ${status}`).join(', ');
  return (
    <details className="mt-0.5">
      <summary className="cursor-pointer select-none">The agent has {servers.length} connections of its own: {counts}</summary>
      <span className="block">{all}</span>
    </details>
  );
}

// A runtime often repeats its error as a reply and in the turn result; the error notice says it once.
const repeats = (said: Set<string>, text: string) => { const t = text.trim(); return !!t && [...said].some((m) => m.includes(t)); };

interface EntryProps { why: { projectId: string; sessionId: string }; entry: ConversationEntry; busy: string | null; onDecide: DecideFn; approvalTimeoutMs: number | null; afterCancel: boolean; onResend?: (text: string) => void; turnEnd: boolean; lastRequest: boolean; said: Set<string>; unanswered: boolean; modeName: (mode: string) => string | undefined }

function Entry({ why, entry, busy, onDecide, approvalTimeoutMs, afterCancel, onResend, turnEnd, lastRequest, said, unanswered, modeName }: EntryProps) {
  if (entry.type === 'work') return <Work steps={entry.steps} />;
  if (entry.type === 'approval') return <Approval event={entry.event} busy={busy} onDecide={onDecide} timeoutMs={approvalTimeoutMs} why={why} />;
  const e = entry.event;
  switch (e.kind) {
    case 'prompt': return <Request text={e.text} onResend={onResend} resending={busy === 'continue'} quiet={!lastRequest} />;
    case 'text': return repeats(said, e.text) ? null : <Reply text={e.text} actions={turnEnd} />;
    case 'init': {
      const mode = e.permissionMode ? modeName(e.permissionMode) : undefined;
      return (
      <div className="flex items-start gap-2 px-1.5 text-meta break-all text-faint">
        <Play aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <span>
          Chat started{e.model ? ` with ${e.model}` : ''}{e.cwd ? <> in <span title={e.cwd}>{e.cwd.split(/[\\/]/).filter(Boolean).at(-1)}</span></> : ''}.{mode ? ` Mode: ${mode}.` : ''}
          {Array.isArray(e.mcpServers) && e.mcpServers.length > 0 && <RuntimeServers servers={e.mcpServers} />}
        </span>
      </div>
      );
    }
    case 'hook': return (
      <div className="flex items-start gap-3 rounded-panel border border-bad/30 bg-bad-soft px-3.5 py-3">
        <ShieldX aria-hidden className="mt-0.5 size-4 shrink-0 text-bad" />
        <div className="min-w-0 flex-1">
          <div className="text-body font-semibold text-bad">Blocked by hook <span className="font-mono font-normal">{e.name || e.event}</span></div>
          <Bidi as="div" className="mt-0.5 text-note break-words">{hookBlocked({ exitCode: e.exitCode, output: e.output }) ? hookReason(e.output) : e.output}</Bidi>
          <div className="mt-1 text-meta text-muted">{e.event}{e.exitCode !== null ? ` · exit ${e.exitCode}` : ''}. The edit it refused was not made.</div>
        </div>
      </div>
    );
    case 'result': {
      const facts = [
        e.turns != null && `${e.turns} model turns`,
        e.durationMs != null && `took ${duration(e.durationMs)}`,
        e.costUsd != null && `est. $${e.costUsd.toFixed(4)}`,
        e.usage && tokenWords({ input: e.usage.input_tokens ?? 0, cached: e.usage.cached_input_tokens ?? 0, output: e.usage.output_tokens ?? 0 }),
      ].filter(Boolean).join(' · ');
      const told = !!e.text && repeats(said, e.text);
      const quiet = e.ok || afterCancel;
      return (
        <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-meta', quiet || told ? 'px-1.5 text-faint' : 'rounded-panel border border-bad/30 bg-bad-soft px-3.5 py-2.5 text-note')}>
          {quiet ? <StateText look={e.ok ? (unanswered ? UNANSWERED : { ...SESSION.completed, label: 'Done' }) : { ...SESSION.cancelled, label: 'Turn interrupted by your cancel' }} />
            : <><StateCell look={SESSION.failed} size="sm" /><span className="font-semibold">{e.subtype === 'success' ? 'The turn ended without an answer' : `Turn ended: ${e.subtype}`}</span></>}
          {quiet ? <TurnSummary e={e} /> : facts && <span className="text-muted">{facts}</span>}
          {e.text && !e.ok && !told && (afterCancel
            ? <div className="w-full"><Output label="Agent detail" text={e.text} /></div>
            : <><Bidi as="div" className="w-full break-words whitespace-pre-wrap text-ink">{e.text}</Bidi><Help text={e.text} /></>)}
        </div>
      );
    }
    case 'error': return <Notice tone="bad" title="The turn failed"><Bidi className="break-words">{e.message}</Bidi><Help text={e.message} /></Notice>;
    case 'status': {
      if (['starting', 'completed', 'failed'].includes(e.status) || ((e.status === 'running' || e.status === 'awaiting-approval') && !e.message)) return null;
      const stop = e.status === 'cancelled' ? (e.stop === 'unconfirmed' ? 'Stop not confirmed: the agent did not end its turn in time.' : e.stop === 'confirmed' ? 'Stop confirmed: the agent ended its turn.' : e.message) : e.status === 'cancelling' ? null : e.message;
      return (
        <div className="flex items-center gap-3 text-meta text-muted">
          <span aria-hidden className="h-px flex-1 bg-rule" />
          <StateCell look={{ ...lookOf(SESSION, e.status), ...(e.status === 'running' && { label: 'Next turn' }), ...(e.status === 'cancelling' && { label: 'Stop requested' }), spin: false }} size="sm" />
          {stop && <span className="max-w-[60%] text-center">{stop}</span>}
          <span className="tabular-nums text-faint">{new Date(e.at).toLocaleTimeString()}</span>
          <span aria-hidden className="h-px flex-1 bg-rule" />
        </div>
      );
    }
    default: return null;
  }
}

// How long the turn has been going, counted from the request: waiting reads as alive when the number moves.
function Help({ text }: { text: string }) {
  const next = failureHelp(text);
  return next ? <p className="mt-1.5 w-full font-medium text-ink">What to do: {next}</p> : null;
}

function Since({ at }: { at: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return <span className="tabular-nums text-faint"> for {ticking(now - new Date(at).getTime())}</span>;
}

export function Conversation({ entries, record, hasEarlier, busy, onDecide, approvalTimeoutMs = null, active, onGo, onResend, modeName = () => undefined }: {
  entries: ConversationEntry[]; record: SessionRecord; hasEarlier: boolean; busy: string | null; onDecide: DecideFn; approvalTimeoutMs?: number | null; active: boolean; onGo?: (view: string) => void; onResend?: (text: string) => void; modeName?: (mode: string) => string | undefined;
}) {
  const everywhere = useContext(PersonalSpace);
  // Sessions from before requests were kept show the stored first line in the request's place.
  const legacy = !hasEarlier && !record.events.some((e) => e.kind === 'prompt');
  const lastRequest = entries.findLast((x) => x.type === 'event' && x.event.kind === 'prompt')?.key;
  const startedAt = record.events.findLast((e) => e.kind === 'prompt' && e.turn === record.turn)?.at;
  const ends = turnEnds(entries);
  // A failure the runtime reported as an error is not told a second time at the turn's end.
  const said = new Set(entries.flatMap((x) => (x.type === 'event' && x.event.kind === 'error' ? [x.event.message.trim()] : [])));
  const expired = new Set(record.events.flatMap((e) => (e.kind === 'approval' && e.state === 'expired' ? [e.turn] : [])));
  // A cancel request colours what follows in its turn; the next request starts a fresh turn.
  let cancelled = false;
  return (
    <RememberContext value={{ projectId: record.projectId, onGo, everywhere }}>
      <ol aria-label="Chat events" className="space-y-3">
        {legacy && <li><Request text={record.title} firstLineOnly /></li>}
        {entries.map((entry, i) => {
          const prompt = entry.type === 'event' && entry.event.kind === 'prompt';
          if (prompt) cancelled = false;
          if (entry.type === 'event' && entry.event.kind === 'status' && entry.event.status === 'cancelling') cancelled = true;
          return (
            <li key={entry.key} id={prompt ? `turn-${entry.key}` : undefined} data-seq={entry.type === 'event' ? entry.event.seq : undefined} data-notes={entry.type === 'work' ? notesOf(entry) : undefined} className={cx(prompt && 'scroll-mt-28', prompt && i > 0 && 'pt-5')}>
              <Entry why={{ projectId: record.projectId, sessionId: record.id }} entry={entry} busy={busy} onDecide={onDecide} approvalTimeoutMs={approvalTimeoutMs} afterCancel={cancelled} onResend={entry.key === lastRequest ? onResend : undefined} turnEnd={ends.has(entry.key)} lastRequest={entry.key === lastRequest} said={said} unanswered={entry.type === 'event' && expired.has(entry.event.turn)} modeName={modeName} />
            </li>
          );
        })}
        {active && (
          <li className="px-1.5 text-note text-muted">
            <span role="status" className="flex items-center gap-2"><span className="size-2 animate-pulse rounded-full bg-live" aria-hidden />{record.status === 'cancelling' ? 'Waiting for the agent to stop…' : record.status === 'awaiting-approval' ? 'Waiting for your decision…' : 'Working'}{startedAt && <Since at={startedAt} />}</span>
          </li>
        )}
      </ol>
    </RememberContext>
  );
}
