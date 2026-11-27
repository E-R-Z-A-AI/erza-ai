import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import type { HandoffRecordListResponse, HarnessStream, HarnessWorkspace, StreamLook, StreamStates } from '../../../../contracts/api.ts';
import { when } from '../../shared/format.ts';
import { Markdown } from '../../shared/Markdown.tsx';
import { STATUS, type StateLook } from '../../shared/status.ts';
import { useResource } from '../../shared/useResource.ts';
import { Bay, Bidi, Facts, Field, Notice, StateCell, StateText, Strip } from '../../shared/ui.tsx';
import { streamLook } from './looks.ts';
import { CloseStream } from './StreamActions.tsx';
import { emptyOnly, Plain, RecordPanel, SessionButton, Split, Technical, type Desk } from './parts.tsx';

const STALE = { ...STATUS.stale, hint: 'Older than the project limit for open handoffs' };

const STREAM_WORDS: Record<string, string> = {
  open: 'Work is in progress and nothing is waiting on you.',
  'waiting-owner': 'It is waiting for you: the agent stopped until you answer.',
  blocked: 'It is stuck and cannot go on without help.',
};

const FINISHED = (line: string): StateLook => ({ label: line, tone: 'warn', icon: CheckCircle2 });

const STREAM_COLUMNS = [{ label: 'Stream and next step', className: 'flex-1' }, { label: 'Owner', className: 'sm:w-28' }, { label: 'Updated', className: 'sm:w-32' }];

export function HandoffsTab({ ws, desk, selected, onSelect, onChanged }: { ws: HarnessWorkspace; desk: Desk; selected: string | null; onSelect: (id: string | null) => void; onChanged: () => void | Promise<void> }) {
  const states = useResource<StreamStates>(`/api/projects/${desk.projectId}/harness/streams`);
  const auto = useResource<HandoffRecordListResponse>(`/api/projects/${desk.projectId}/handoff-records`);
  const [said, setSaid] = useState<string | null>(null);
  const open = ws.handoffs.find((h) => h.id === selected) ?? null;
  const look = (id: string) => states.data?.looks.find((l) => l.id === id);
  const closed = states.data?.closed ?? [];
  return (
    <div className="space-y-5">
      {said && <Notice tone="ok" title="Stream closed">{said}</Notice>}
      <Split
        list={(
          <>
            <Bay title="Latest first" count={emptyOnly(ws.handoffs.length)} columns={open ? STREAM_COLUMNS.filter((c) => c.label === 'Stream and next step') : STREAM_COLUMNS}
              empty={closed.length ? `No open stream. Closed recently: ${closed.map((c) => c.id).join(', ')}.` : 'No open stream. Work that outlives a chat gets one handoff record, and is deleted when it closes.'}>
              {ws.handoffs.map((h) => (
                <Strip key={h.id} selected={h.id === selected} onSelect={() => onSelect(h.id === selected ? null : h.id)} label={`Stream ${h.id}`} state={<StateCell look={streamLook(h.fields.status)} size="sm" />}>
                  <div className="min-w-0 flex-1 px-3 py-1">
                    <div className="font-mono text-note font-semibold break-all">{h.id}</div>
                    <Bidi className="line-clamp-2 text-body break-words">{h.fields.next || 'No next step written.'}</Bidi>
                    {look(h.id)?.finished && <div className="mt-0.5 text-meta"><StateText look={FINISHED(look(h.id)!.line)} /></div>}
                    {open && <div className="mt-0.5 text-meta text-faint">{h.fields.updated || '—'}{h.stale && <span className="ms-1.5"><StateText look={STALE} /></span>}</div>}
                  </div>
                  {!open && <Field label="Owner" className="sm:w-28"><Bidi>{h.fields.owner || '—'}</Bidi></Field>}
                  {!open && <Field label="Updated" className="sm:w-32">{h.fields.updated || '—'}{h.stale && <span className="ms-1.5"><StateText look={STALE} /></span>}</Field>}
                </Strip>
              ))}
            </Bay>
            <Bay title="Automatic handoffs" count={auto.data?.total ?? 0} sub="Written by ERZA after each chat turn, newest first."
              empty="No chat of this project has written a handoff record yet.">
              {auto.data?.records.map((r) => (
                <li key={r.id} className="px-3 py-1.5">
                  <a href={`#/sessions/${encodeURIComponent(desk.projectId)}/${encodeURIComponent(r.sessionId)}`} className="block min-w-0 hover:underline">
                    <Bidi className="line-clamp-2 text-body break-words">{r.goal}</Bidi>
                  </a>
                  <div className="mt-0.5 text-meta text-faint">{when(r.updatedAt)} · {r.open} open {r.open === 1 ? 'item' : 'items'}</div>
                </li>
              ))}
              {auto.data && auto.data.total > auto.data.records.length && <li className="px-3 py-1.5 text-meta text-faint">and {auto.data.total - auto.data.records.length} older</li>}
            </Bay>
            {closed.length > 0 && (
              <Bay title="Closed recently" sub={`Deleted in the last ${states.data!.closedDays} days, read from git.`}>
                {closed.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-1.5">
                    <span className="font-mono text-note font-semibold break-all">{c.id}</span>
                    <Bidi className="min-w-0 flex-1 text-body break-words">{c.subject}</Bidi>
                    <span className="text-meta text-faint">{c.uncommitted ? 'just now' : c.at.slice(0, 10)}</span>
                  </li>
                ))}
              </Bay>
            )}
          </>
        )}
        detail={open && <StreamRecord stream={open} look={look(open.id)} desk={desk} onClose={() => onSelect(null)} onClosed={(m) => { setSaid(m); onSelect(null); void states.reload(); void onChanged(); }} />}
      />
    </div>
  );
}

function StreamRecord({ stream: h, look, desk, onClose, onClosed }: { stream: HarnessStream; look: StreamLook | undefined; desk: Desk; onClose: () => void; onClosed: (message: string) => void }) {
  return (
    <RecordPanel label={`Stream ${h.id}`} path={h.path} title={h.fields.next || h.id} projectId={desk.projectId} onClose={onClose} doc={false}
      stamps={<><StateCell look={streamLook(h.fields.status)} size="sm" />{h.stale && <StateCell look={STALE} size="sm" />}</>}>
      <Plain title="What is next"><Bidi as="p" className="whitespace-pre-line">{h.fields.next || 'No next step is written.'}</Bidi></Plain>
      <Plain title="Where it stands"><p>{STREAM_WORDS[h.fields.status ?? ''] ?? `Status: ${h.fields.status || 'not stated'}.`} Owned by <Bidi>{h.fields.owner || 'nobody'}</Bidi>, last updated {h.fields.updated || 'on no stated date'}.{h.stale && ' It is older than the project allows, so it may be out of date.'}</p></Plain>
      {look && (look.finished || look.evidence.length > 0) && (
        <Plain title={look.finished ? 'It looks finished' : 'What the project shows'}>
          {look.finished && <p className="font-medium">{look.line}</p>}
          <ul className="mt-1 list-disc space-y-0.5 ps-5 text-muted">{look.evidence.map((e) => <li key={e}><Bidi>{e}</Bidi></li>)}</ul>
        </Plain>
      )}
      <div className="flex flex-wrap items-start gap-2">
        <SessionButton desk={desk} draft={`Check the handoff stream ${h.id} (${h.path}) against the real state of the work: its tasks, the commits since ${h.fields.updated || 'it was written'} and the chats. ${look?.finished ? `${look.line} ` : ''}If the work is done, close it with the kit's workflow handoff close ${h.id}; otherwise update its status, next step and updated date. Show me what you found before you change it.`}>Update or close in a chat</SessionButton>
        <CloseStream projectId={desk.projectId} id={h.id} onClosed={onClosed} />
      </div>
      <div><SessionButton desk={desk} draft={`Pick up the handoff stream ${h.id} (${h.path}). Next step: ${h.fields.next || 'read the stream'}. Update that stream file when you stop.`}>Pick up in a chat</SessionButton></div>
      {h.body && <div className="text-body"><Markdown text={h.body} /></div>}
      <Technical>
        <Facts rows={[['Paths', h.paths.length ? <span key="p" className="flex flex-wrap gap-1.5">{h.paths.map((p) => <code key={p} className="rounded-cell bg-sunk px-1.5 py-0.5 text-meta break-all">{p}</code>)}</span> : '—']]} />
      </Technical>
    </RecordPanel>
  );
}
