import { Bot } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TaskRow } from '../../../../contracts/api.ts';
import { Bidi, Button, DetailPanel, Notice, StateCell } from '../../shared/ui.tsx';
import { flowLines } from '../../shared/words.ts';
import { evidenceLook, taskLook } from './looks.ts';
import { continueDraft, EVIDENCE_WORDS, fromRow, NO_REASON, STATE_WORDS } from './plain.ts';
import { ApproveButton } from './ProtectedDialogs.tsx';
import { TaskEditor } from './TaskEditor.tsx';
import { TaskInstructions } from './TaskInstructions.tsx';

const PLAIN_SECTIONS = new Set(['goal', 'out of scope', 'acceptance']);

export function TaskDetailPanel({ projectId, task, all, onSelect, onClose, onSession, onChanged }: {
  projectId: string; task: TaskRow; all: TaskRow[]; onSelect: (id: string) => void; onClose: () => void; onSession?: (draft: string) => void; onChanged: () => void;
}) {
  const d = task.detail;
  const plain = fromRow(task);
  const scope = task.id.split('/')[0];
  const resolve = (need: string) => {
    const ref = need.split(':')[0].trim();
    const id = ref.includes('/') ? ref : `${scope}/${ref}`;
    return all.find((t) => t.id === id) ?? null;
  };
  const ev = evidenceLook(task.state, task.evidence.status);
  return (
    <DetailPanel label={`Task ${task.id}`} anchor={task.id} onClose={onClose}>
      <div className="min-w-0 pe-8">
        <div className="font-mono text-note break-all text-faint">{task.id}</div>
        <h2 className="text-title-lg font-semibold break-words"><Bidi>{task.title || 'Untitled task'}</Bidi></h2>
      </div>
      <div className="flex flex-wrap gap-2"><StateCell look={taskLook(task.state)} size="sm" /><StateCell look={ev} size="sm" /></div>

      <Plain title="What it is for">
        {plain.goal ? <Bidi as="p" className="whitespace-pre-line">{plain.goal}</Bidi> : <p className="text-faint">No goal is written in its contract yet.</p>}
        {plain.outOfScope && <Bidi as="p" className="mt-1 whitespace-pre-line text-muted">Left out: {plain.outOfScope}</Bidi>}
      </Plain>

      <Plain title="Where it stands">
        <p>{STATE_WORDS[task.state] ?? `State: ${task.state}.`}{task.owner && <> Owned by <Bidi>{task.owner}</Bidi>.</>}</p>
        <p className="text-muted">{EVIDENCE_WORDS[task.evidence.status] ?? 'Its checks are not loaded.'}</p>
      </Plain>

      {task.state === 'blocked' && (
        <Notice tone="warn" title="Why it is blocked">
          <Bidi as="p" className="whitespace-pre-line">{plain.reason ?? NO_REASON}</Bidi>
          {d && <div className="mt-2"><ApproveButton projectId={projectId} task={plain} onSaved={onChanged} /></div>}
        </Notice>
      )}

      <Plain title="What done means">
        {plain.accept.length ? <ul className="list-disc space-y-0.5 ps-5">{plain.accept.map((a) => <li key={a}><Bidi>{a}</Bidi></li>)}</ul> : <p className="text-faint">No acceptance points are written in its contract yet.</p>}
      </Plain>

      {onSession && <div><Button icon={Bot} onClick={() => onSession(continueDraft(plain))} title="Prefills the chat composer; nothing starts until you send it">Continue in a chat</Button></div>}

      {d && <TaskEditor key={`e-${task.id}`} projectId={projectId} task={plain} onSaved={onChanged} />}
      {d && <TaskInstructions key={`i-${task.id}`} projectId={projectId} task={plain} onSaved={onChanged} />}
      {!d && <Notice tone="warn" title="Contract file not found">The report names this task but no matching CONTRACT.md was found.</Notice>}

      <details className="rounded-box border border-rule">
        <summary className="cursor-pointer select-none px-3 py-2 text-body font-semibold">Technical details</summary>
        <div className="space-y-5 border-t border-rule p-3">
          <dl className="grid grid-cols-[112px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-body">
            <dt className="text-faint">Owner</dt><dd className="break-words"><Bidi>{task.owner || '—'}</Bidi></dd>
            <dt className="text-faint">Folder</dt><dd className="font-mono text-meta break-all">{d?.folder ?? '—'}</dd>
            <dt className="text-faint">Worktree</dt><dd className="font-mono text-meta break-all">{d?.fields.worktree || '—'}</dd>
            <dt className="text-faint">Evidence</dt>
            <dd>{task.evidence.when ? `accept ran ${task.evidence.when}` : 'no accept run recorded'}{task.evidence.recorded && <div className="font-mono text-meta break-all text-faint">recorded {task.evidence.recorded}{task.evidence.current && task.evidence.current !== task.evidence.recorded ? ` · now ${task.evidence.current}` : ''}</div>}</dd>
            <dt className="text-faint">Context</dt><dd>{task.tokens != null ? `${task.tokens} tokens of ${task.budget ?? '—'}` : '—'}</dd>
          </dl>
          {d && <Paths title="May write" items={d.writes} />}
          {d && d.needs.length > 0 && (
            <div>
              <h3 className="mb-1 text-meta font-semibold text-muted">Needs</h3>
              <ul className="space-y-1 text-body">
                {d.needs.map((n) => {
                  const dep = resolve(n);
                  return (
                    <li key={n} className="flex flex-wrap items-center gap-2">
                      <code className="text-meta break-all">{n}</code>
                      {dep ? <button type="button" className="text-note text-live hover:underline" onClick={() => onSelect(dep.id)}>{dep.id} · {dep.state}</button> : /@[0-9a-f]{64}$/.test(n) ? <span className="text-meta text-faint">pinned file</span> : <span className="text-meta text-bad">no such task in this scope</span>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {d && <Paths title="Provides" items={d.provides} />}
          {d && <Paths title="Reads first" items={d.readsFirst} />}
          {d?.accept.length ? <Paths title="Acceptance commands" items={d.accept} /> : null}
          {d?.sections.filter((s) => !PLAIN_SECTIONS.has(s.heading.toLowerCase())).map((s) => <TextSection key={`c-${s.heading}`} heading={s.heading} text={s.text} />)}
          {d?.reportSections.length ? <div className="border-t border-rule pt-3 text-meta font-semibold text-muted">From REPORT.md</div> : null}
          {d?.reportSections.map((s) => <TextSection key={`r-${s.heading}`} heading={s.heading} text={s.text} />)}
        </div>
      </details>
    </DetailPanel>
  );
}

function Plain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-1">
      <h3 className="text-meta font-semibold text-muted">{title}</h3>
      <div className="text-body">{children}</div>
    </section>
  );
}

function Paths({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="mb-1 text-meta font-semibold text-muted">{title}</h3>
      <ul className="flex flex-wrap gap-1.5">{items.map((p) => <li key={p} className="min-w-0"><code dir="auto" className="bidi rounded-cell bg-sunk px-1.5 py-0.5 text-meta break-all">{p}</code></li>)}</ul>
    </div>
  );
}

function TextSection({ heading, text }: { heading: string; text: string }) {
  return (
    <div>
      <h3 className="mb-1 text-meta font-semibold text-muted"><Bidi>{heading}</Bidi></h3>
      <Bidi as="div" className="max-h-64 overflow-auto text-body break-words whitespace-pre-wrap">{flowLines(text)}</Bidi>
    </div>
  );
}
