import { ArrowDown } from 'lucide-react';
import { NextPersona } from '../personas/index.ts';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { isActiveSession, SAMPLE_NOTICE, type ProviderDescriptor, type SessionEvent, type SessionRecord, type SessionResponse, type TaskSpend } from '../../../../contracts/api.ts';
import { api, streamSession } from '../../shared/api.ts';
import { clearDetails, readDetails, readDraft, saveDraft } from '../../shared/draft.ts';
import { settings } from '../../shared/settings.ts';
import { Button, Notice, Skeleton, cx } from '../../shared/ui.tsx';
import { SessionMark } from '../trial/index.ts';
import { BrowserOffHint } from '../browser/index.ts';
import { Composer } from './Composer.tsx';
import { isDocked, readDock, storeDock, useDocked } from './useDock.ts';
import { QueuedMessages } from './QueuedMessages.tsx';
import { RetryStronger } from '../routing/index.ts';
import { decodeQueue, dropSent, editBack, EMPTY_QUEUE, encodeQueue, enqueue, hold, joinQueue, removeAt, turnEnded } from './queue.ts';
import { Conversation, type Decision } from './Conversation.tsx';
import { DangerConfirm } from './DangerConfirm.tsx';
import { SaveAsSkill } from '../skills/index.ts';
import { HandoffAction } from './HandoffAction.tsx';
import { BypassedLabel, isDangerous } from './RuntimeModeSelect.tsx';
import { PlanPanel } from '../plans/index.ts';
import { TeamPanel } from '../team/index.ts';
import { DataLabelsPanel } from '../data-guard/index.ts';
import { SessionContext } from './SessionContext.tsx';
import { SessionHeader } from './SessionHeader.tsx';
import { TurnList } from './TurnList.tsx';
import { appendEvents, toConversation, toTimeline } from './timeline.ts';
import { useFollowLatest } from './useFollowLatest.ts';
import { useLandOnMessage } from './useLandOnMessage.ts';
import { useSources } from './useSources.ts';
import { canCompact, compactWhy, liveShare } from './ContextChip.tsx';
import { liveCostOf } from './liveCost.ts';
import { HandoffRecordPanel } from './HandoffRecordPanel.tsx';

const wide = isDocked;

export function SessionDetail({ id, providers, approvalTimeoutMs = null, handoffAt = null, handoffBlockCompact = false, onChanged, onOpen, onGo, onDelete }: {
  approvalTimeoutMs?: number | null;
  handoffAt?: number | null;
  handoffBlockCompact?: boolean;
  id: string; providers: ProviderDescriptor[]; onChanged: () => void; onOpen: (id: string) => void; onGo?: (view: string) => void; onDelete?: (id: string, title: string) => void;
}) {
  const [record, setRecord] = useState<SessionRecord | null>(null);
  const [provider, setProvider] = useState<ProviderDescriptor | null>(null);
  const [spend, setSpend] = useState<TaskSpend | null>(null);
  const [events, setEvents] = useState<SessionEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [followUp, setFollowUpState] = useState(() => readDraft(`session:${id}`));
  const setFollowUp = (text: string) => { setFollowUpState(text); saveDraft(`session:${id}`, text); };
  const sources = useSources(`session:${id}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [streamGen, setStreamGen] = useState(0);
  const [shown, setShown] = useState(settings.timelineWindow);
  const [details, setDetails] = useState(() => (wide() ? readDock() : readDetails(id)));
  const docked = useDocked();
  const setPanel = (open: boolean) => { setDetails(open); if (wide()) storeDock(open); };
  useEffect(() => clearDetails(id), [id]);
  const [pending, setPending] = useState<string | null>(null);
  const [dangerAck, setDangerAck] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [queue, setQueue] = useState(() => decodeQueue(readDraft(`queue:${id}`)));
  const fromQueue = useRef<string | null>(null);
  const sendNext = useRef<(text: string) => void>(() => {});
  const seen = useRef<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  // The parent re-renders on every list poll; the stream must not restart with it.
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const status = record?.status;

  useEffect(() => saveDraft(`queue:${id}`, encodeQueue(queue)), [id, queue]);

  useEffect(() => {
    if (status === 'awaiting-approval') setQueue((q) => hold(q, 'approval'));
  }, [status, queue.items.length]);

  useEffect(() => {
    if (!status) return;
    const before = seen.current;
    seen.current = status;
    if (isActiveSession(status)) return;
    const ended = turnEnded(queue, status, before !== null && isActiveSession(before));
    setQueue(ended.queue);
    if (ended.send) sendNext.current(ended.send);
  }, [status]);

  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      const r = await api<SessionResponse>(`/api/sessions/${id}`, { signal: abort.signal });
      setRecord(r.session);
      setProvider(r.provider);
      setSpend(r.taskSpend ?? null);
      setEvents(r.session.events);
      return r.session;
    };
    (async () => {
      try {
        const first = await load();
        if (!isActiveSession(first.status)) return;
        await streamSession(id, first.events.at(-1)?.seq ?? 0, (batch) => {
          setEvents((held) => appendEvents(held, batch));
          const status = batch.findLast((e) => e.kind === 'status');
          const init = batch.findLast((e) => e.kind === 'init');
          setRecord((rec) => rec && {
            ...rec,
            ...(status?.kind === 'status' ? { status: status.status } : {}),
            ...(init?.kind === 'init' ? { providerSessionId: rec.providerSessionId ?? init.providerSessionId, model: init.model ?? rec.model } : {}),
          });
        }, abort.signal);
        await load();
        changed.current();
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setError((e as Error).message);
      }
    })();
    return () => abort.abort();
  }, [id, streamGen]);

  useEffect(() => {
    if (!details || wide()) return;
    panel.current?.querySelector<HTMLButtonElement>('button[aria-label="Close details"]')?.focus();
  }, [details]);

  const entries = useMemo(() => toConversation(toTimeline(events), settings.narrationFoldChars), [events]);
  const share = useMemo(() => liveShare(events) ?? (record?.context ? record.context.used / record.context.window : null), [events, record?.context]);
  const { away, jump } = useFollowLatest(events.length, record !== null);
  useLandOnMessage(id, entries, setShown);
  if (!record) return error ? <Notice tone="bad" title="Could not load the chat">{error}</Notice> : <Skeleton rows={2} label="Loading chat…" />;

  const active = isActiveSession(record.status);
  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label); setError(null);
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const dangerous = Boolean(record.dangerous) || isDangerous(provider, record.mode);
  const cancel = () => act('cancel', async () => { await api(`/api/sessions/${id}/cancel`, { method: 'POST' }); onChanged(); });
  const decide = (approvalId: string, decision: Decision, answers?: Record<string, string>) => act(approvalId, () => api(`/api/sessions/${id}/approvals/${approvalId}`, { method: 'POST', body: { decision, ...(answers ? { answers } : {}) } }));
  const resume = (prompt: string) => act('continue', async () => {
    await api(`/api/sessions/${id}/continue`, { method: 'POST', body: { prompt, ...(dangerous ? { confirmDangerous: true } : {}) } });
    if (prompt === fromQueue.current) { fromQueue.current = null; setQueue((q) => dropSent(q, prompt)); }
    else if (prompt === sources.compose(followUp)) { setFollowUp(''); sources.clear(); }
    setRecord((r) => (r ? { ...r, status: 'running' } : r));
    setStreamGen((g) => g + 1);
    jump();
    changed.current();
  });
  // A bypassed session asks once per visit before it takes more work.
  const send = (prompt: string) => { if (dangerous && !dangerAck) setPending(prompt); else void resume(prompt); };
  sendNext.current = (text) => { fromQueue.current = text; send(text); };
  const modeLabel = record.bypassed ? 'Bypass (isolated)' : provider?.modes.find((m) => m.value === record.mode)?.label ?? record.mode;
  const hidden = Math.max(0, entries.length - shown);
  const jumpTo = (key: string) => { setShown(entries.length); if (!wide()) setDetails(false); requestAnimationFrame(() => document.getElementById(`turn-${key}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })); };
  const continuable = Boolean(record.providerSessionId && provider?.capabilities.resume);
  const resumable = !active && continuable;
  const canQueue = active && continuable && record.status !== 'cancelling' && queue.items.length < settings.queuedMessages;
  const toComposer = () => requestAnimationFrame(() => dock.current?.querySelector('textarea')?.focus());
  const queued = (
    <QueuedMessages queue={queue} limit={settings.queuedMessages} canSendNow={resumable && busy === null} sending={busy === 'continue' && fromQueue.current !== null}
      onEdit={(i) => { const back = editBack(queue, i, followUp); setQueue(back.queue); setFollowUp(back.draft); toComposer(); }}
      onRemove={(i) => { setQueue((q) => removeAt(q, i)); toComposer(); }}
      onSendNow={() => sendNext.current(joinQueue(queue))} onDiscard={() => setQueue(EMPTY_QUEUE)} />
  );
  const rename = async (title: string) => {
    let done = false;
    await act('rename', async () => {
      const r = await api<SessionResponse>(`/api/sessions/${id}`, { method: 'PATCH', body: { title } });
      setRecord((rec) => rec && { ...rec, title: r.session.title });
      changed.current();
      done = true;
    });
    return done;
  };
  const handoff = !active && <HandoffAction sessionId={id} current={record.provider} providers={providers} prompt={sources.compose(followUp)} onSwitched={onOpen} />;
  const compact = () => act('compact', async () => {
    await api(`/api/sessions/${id}/compact`, { method: 'POST' });
    setRecord((r) => (r ? { ...r, status: 'running' } : r));
    setStreamGen((g) => g + 1);
    jump();
    changed.current();
  });
  const compactNote = compactWhy(provider, handoffBlockCompact, record.agentCommands);
  // Same agent, fresh context; a bypass mode is not carried over, so the new session starts in the agent's default.
  const freshStart = () => act('fresh', async () => {
    const body = { provider: record.provider, ...(record.profileId ? { profileId: record.profileId } : {}), ...(record.dangerous ? {} : { mode: record.mode }), ...(followUp.trim() ? { prompt: sources.compose(followUp).trim() } : {}) };
    const r = await api<{ session: SessionRecord }>(`/api/sessions/${id}/handoff`, { method: 'POST', body });
    onOpen(r.session.id);
  });

  return (
    <div className="flex min-h-full flex-1 gap-5">
      <section aria-label="Chat" style={{ '--session-read-w': `${settings.sessionReadRem}rem` } as CSSProperties} className="flex min-w-0 flex-1 flex-col">
        <SessionHeader record={record} spend={spend} runtime={provider?.name ?? record.provider} modeLabel={modeLabel} active={active} dangerous={dangerous} studyLimit={provider?.study && !provider.study.enforced ? provider.study.limit : null} unchecked={provider?.modes.find((m) => m.value === record.mode)?.unchecked ?? null} details={details}
          liveCost={liveCostOf(events, active)} share={share} threshold={handoffAt} compactNote={canCompact(provider, record.agentCommands) ? null : compactNote} renaming={busy === 'rename'} onRename={rename} onDelete={onDelete && (() => onDelete(id, record.title))} onDetails={() => setPanel(!details)} />

        <div className={cx(details ? 'me-auto' : 'mx-auto', 'w-full max-w-(--session-read-w) flex-1 space-y-4 py-6')}>
          {error && <Notice tone="bad" title="Action failed">{error}</Notice>}
          {record.droppedEvents > 0 && <Notice tone="neutral" title={`${record.droppedEvents} earlier events were dropped`}>Only the latest events are kept per chat.</Notice>}
          {hidden > 0 && <Button tone="quiet" onClick={() => setShown((n) => n + settings.timelineWindow)}>Show {Math.min(hidden, settings.timelineWindow)} earlier of {hidden} hidden</Button>}
          <Conversation entries={entries.slice(hidden)} record={record} hasEarlier={hidden > 0} busy={busy} onDecide={decide} approvalTimeoutMs={approvalTimeoutMs} active={active} onGo={onGo} onResend={resumable ? send : undefined} modeName={(m) => provider?.modes.find((x) => x.value === m)?.label} />
          {record.sample && <Notice tone="neutral" title={SAMPLE_NOTICE}>This chat is recorded sample data, so it cannot be continued.</Notice>}
          {!record.sample && !active && !provider && <Notice tone="warn" title="Agent not available">This chat ran on “{record.provider}”, which this bridge does not provide, so it cannot be continued here.</Notice>}
          {!active && provider && !record.providerSessionId && record.status !== 'completed' && <Notice tone="neutral" title="Nothing to continue">The chat ended before the agent assigned it an id. Start a new chat instead.</Notice>}
          {record.status === 'interrupted' && <Notice tone="warn" title="Interrupted">The bridge stopped while this chat ran. The agent's process was not kept, so it cannot be reattached; what it did before is above.{resumable ? ' Sending a message starts a new turn in the same chat.' : ''}</Notice>}
          {active && share !== null && handoffAt !== null && share >= handoffAt && (
            <Notice tone="warn" title={`The context is ${Math.round(share * 100)}% full`}>
              When this turn ends, continue in a fresh chat so nothing the agent was told is lost to compaction.
            </Notice>
          )}
          {!active && record.contextFull && !record.handoffTo && (
            <Notice tone="warn" title={`The context is ${Math.round(record.contextFull * 100)}% full`}>
              Before the agent compacts it and drops what it was told, continue in a fresh chat that carries this conversation on. Your message below goes with it.
              <span className="mt-2 flex gap-2">
                <Button busy={busy === 'fresh'} onClick={() => void freshStart()}>Continue in a fresh chat</Button>
                {canCompact(provider, record.agentCommands) && <Button tone="quiet" busy={busy === 'compact'} disabled={handoffBlockCompact} title={compactNote ?? 'Have the agent summarise the chat so far. Your decisions are told to it again word for word.'} onClick={() => void compact()}>Compact</Button>}
              </span>
            </Notice>
          )}
          {!active && !record.contextFull && record.contextBlind && !record.handoffTo && (
            <Notice tone="warn" title="ERZA cannot see how full the context is">
              This agent has not reported its context for several turns, so a fresh chat now is the safe choice. Your message below goes with it.
              <span className="mt-2 flex"><Button busy={busy === 'fresh'} onClick={() => void freshStart()}>Continue in a fresh chat</Button></span>
            </Notice>
          )}
          {record.status === 'failed' && record.routing && <RetryStronger sessionId={id} onStarted={onOpen} />}
          {!active && !resumable && handoff && <div>{handoff}</div>}
          <NextPersona record={record} onOpen={onOpen} />
          {record.status === 'completed' && <SaveAsSkill sessionId={record.id} status={record.status} />}
          {record.status === 'completed' && <SessionMark key={record.id} sessionId={record.id} />}
        </div>

        {(active || resumable) && (
          <div ref={dock} className={cx(details ? 'me-auto' : 'mx-auto', 'sticky bottom-(--dock-b) z-10 w-full max-w-(--session-read-w) bg-linear-to-b from-transparent to-ground to-30% pt-6 pb-4')}>
            {away && (
              <button type="button" onClick={jump}
                className="absolute start-1/2 top-0 inline-flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-rule-strong bg-paper px-3 text-note text-ink shadow-pop hover:bg-raised rtl:translate-x-1/2">
                <ArrowDown aria-hidden className="size-4" />Jump to latest
              </button>
            )}
            {record.sample ? null : <Composer label="Message" value={followUp} onChange={setFollowUp} canSend={resumable || canQueue} busy={busy === 'continue'} onGo={onGo} above={<>{queued}{followUp && <BrowserOffHint text={followUp} projectId={record.projectId} onGo={onGo} />}</>} files={{ projectId: record.projectId, sessionId: id, sources }} tools={handoff}
              placeholder={record.status === 'awaiting-approval' ? 'Waiting for your decision above' : active ? 'Your next message waits for this turn' : 'Reply to continue'}
              onSend={() => { const text = sources.compose(followUp); if (!active) send(text); else if (canQueue) { setQueue((q) => enqueue(q, text, settings.queuedMessages)); setFollowUp(''); sources.clear(); } }}
              onStop={active && provider?.capabilities.cancel !== false ? () => void cancel() : undefined} stopping={busy === 'cancel' || record.status === 'cancelling'}
              controls={<span className="inline-flex min-w-0 items-center gap-2 ps-1.5 text-note text-muted"><span className="truncate">{provider?.name ?? record.provider} · {modeLabel}</span>{dangerous && <BypassedLabel />}</span>} />}
          </div>
        )}
      </section>

      {details && (
        <div ref={panel} className="contents" onKeyDown={(e) => { if (e.key === 'Escape' && !wide()) setDetails(false); }}>
          {!docked && <div aria-hidden className="fixed inset-0 z-30 bg-black/45" onClick={() => setDetails(false)} />}
          <SessionContext record={record} spend={spend} provider={provider} events={events} onGo={onGo} onClose={() => setPanel(false)}
            className={docked ? 'sticky top-8 max-h-[calc(100dvh-4rem)] w-72 shrink-0 self-start overflow-y-auto rounded-panel shadow-card'
              : 'fixed inset-y-0 end-0 z-40 w-[min(32rem,100vw)] overflow-y-auto shadow-pop'}>
            <HandoffRecordPanel sessionId={record.id} refreshKey={active ? record.turn - 1 : record.turn} />
            <PlanPanel sessionId={record.id} onOpen={onOpen} />
            <TeamPanel sessionId={record.id} isLead={Boolean(record.team)} onOpen={onOpen} />
            <DataLabelsPanel sessionId={record.id} refreshKey={events.length} unattended={record.unattended === true} />
            <TurnList entries={entries} onJump={jumpTo} />
          </SessionContext>
        </div>
      )}
      <DangerConfirm open={pending !== null} runtime={provider?.name ?? record.provider} runtimeId={record.provider} unsandboxed={provider?.modes.find((m) => m.value === record.mode)?.unsandboxed === true} mode={modeLabel} onCancel={() => setPending(null)}
        onConfirm={() => { const text = pending ?? ''; setPending(null); setDangerAck(true); void resume(text); }} />
    </div>
  );
}
