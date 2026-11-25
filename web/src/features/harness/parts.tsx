import { Bot } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TaskRow } from '../../../../contracts/api.ts';
import { Bidi, Button, DetailPanel, StateText, cx } from '../../shared/ui.tsx';
import { evidenceLook, taskLook } from '../tasks/index.ts';
import { HarnessDoc } from './HarnessDoc.tsx';
import type { Tab } from './openingTab.ts';

export type { Tab } from './openingTab.ts';

// What every tab shares: the project, the task rows for cross-links, and the two ways out of a record.
export interface Desk {
  projectId: string;
  tasks: Map<string, TaskRow>;
  jump: (tab: Tab, key: string) => void;
  // apart: the session starts in a separate copy, so what it writes is reviewed before it reaches the project.
  toSession: (draft: string, apart?: boolean) => void;
}

// The tab already names the list and counts it; a bay under it shows its count only to say it is empty.
export const emptyOnly = (n: number): number | undefined => (n ? undefined : 0);

// A list beside the open record; the record gets the width, since it is mostly prose.
export function Split({ list, detail }: { list: ReactNode; detail: ReactNode }) {
  return (
    <div className={cx('grid gap-5', !!detail && 'xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]')}>
      <div className="min-w-0 space-y-5">{list}</div>
      {detail}
    </div>
  );
}

export function RecordPanel({ label, path, title, stamps, onClose, children, projectId, doc = true }: { label: string; path: string; title: string; stamps?: ReactNode; onClose: () => void; children?: ReactNode; projectId: string; doc?: boolean }) {
  return (
    <DetailPanel label={label} anchor={path} onClose={onClose}>
      <div className="space-y-2 pe-10">
        <div className="font-mono text-meta break-all text-faint">{path}</div>
        <h2 className="display text-title-lg font-semibold break-words"><Bidi>{title}</Bidi></h2>
        {stamps && <div className="flex flex-wrap gap-2">{stamps}</div>}
      </div>
      {children}
      {doc && <div className="border-t border-rule pt-5"><HarnessDoc projectId={projectId} path={path} /></div>}
    </DetailPanel>
  );
}

export function Technical({ children }: { children: ReactNode }) {
  return (
    <details className="rounded-box border border-rule">
      <summary className="cursor-pointer select-none px-3 py-2 text-body font-semibold">Technical details</summary>
      <div className="space-y-5 border-t border-rule p-3">{children}</div>
    </details>
  );
}

export function Plain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-1">
      <h3 className="text-meta font-semibold text-muted">{title}</h3>
      <div className="text-body">{children}</div>
    </section>
  );
}

export function Links({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
  return (
    <div>
      <h3 className="mb-1.5 text-meta font-semibold text-muted">{title}</h3>
      {children.length ? <ul className="space-y-1">{children}</ul> : <p className="text-body text-faint">{empty}</p>}
    </div>
  );
}

export function TaskLink({ id, desk }: { id: string; desk: Desk }) {
  const t = desk.tasks.get(id);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
      <button type="button" onClick={() => desk.jump('tasks', id)} className="min-w-0 text-start text-body text-live hover:underline">
        <span className="font-mono text-note">{id}</span>{t?.title && <> · <Bidi>{t.title}</Bidi></>}
      </button>
      {t && <span className="flex gap-3 text-meta"><StateText look={taskLook(t.state)} /><StateText look={evidenceLook(t.state, t.evidence.status)} /></span>}
    </li>
  );
}

export function DocLink({ path, label, onOpen }: { path: string; label: string; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="text-start text-body text-live hover:underline" title={path}><Bidi>{label}</Bidi></button>
    </li>
  );
}

export function SessionButton({ children, draft, desk }: { children: ReactNode; draft: string; desk: Desk }) {
  return <Button icon={Bot} onClick={() => desk.toSession(draft)} title="Prefills the chat composer; nothing starts until you send it">{children}</Button>;
}
