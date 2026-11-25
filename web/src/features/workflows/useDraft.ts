import { useCallback, useEffect, useRef, useState } from 'react';
import type { ValidationIssue, WorkflowDefinition, WorkflowResponse, WorkflowSummary } from '../../../../contracts/workflows.ts';
import { ApiError, api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { hasMissing, tidy } from './layout.ts';
import type { Doc } from './model.ts';
import { SPACING } from './spacing.ts';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'failed';
export interface Conflict { mine: Doc; theirs: { doc: Doc; revision: number } }

// A step with no saved position gets a tidy layout; it is saved with the first edit, so opening a draft never writes to it.
const toDoc = (r: WorkflowResponse): Doc => {
  const def = r.draft.definition as WorkflowDefinition;
  const saved = r.draft.layout?.nodes ?? {};
  return { def, layout: { ...r.draft.layout, nodes: hasMissing(def, saved) ? tidy(def, SPACING) : saved } };
};

// The draft as the builder holds it: edits go in, a save follows each pause, and a save someone else beat is shown, never forced.
export function useDraft(workflowId: string) {
  const [workflow, setWorkflow] = useState<WorkflowSummary | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [history, setHistory] = useState({ past: 0, future: 0 });
  const live = useRef({ doc: null as Doc | null, revision: 0, past: [] as Doc[], future: [] as Doc[], last: { tag: '', at: 0 }, saving: false, again: false, stopped: false });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = useCallback((r: WorkflowResponse) => {
    const d = toDoc(r);
    live.current.doc = d;
    live.current.revision = r.draft.revision;
    setWorkflow(r.workflow); setDoc(d); setIssues(r.issues);
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try { apply(await api<WorkflowResponse>(`/api/workflows/${encodeURIComponent(workflowId)}`)); } catch (e) { setError((e as Error).message); }
  }, [workflowId, apply]);
  useEffect(() => { void load(); return () => { if (timer.current) clearTimeout(timer.current); }; }, [load]);

  const flush = useCallback(async (): Promise<void> => {
    const l = live.current;
    if (l.stopped || !l.doc) return;
    if (l.saving) { l.again = true; return; }
    l.saving = true; setSave('saving'); setSaveError(null);
    const sent = l.doc;
    try {
      const r = await api<WorkflowResponse>(`/api/workflows/${encodeURIComponent(workflowId)}/draft`, { method: 'PUT', body: { revision: l.revision, definition: sent.def, layout: sent.layout } });
      l.revision = r.draft.revision;
      setWorkflow(r.workflow); setIssues(r.issues);
    } catch (e) {
      l.saving = false;
      if (e instanceof ApiError && e.status === 409 && !e.code) {
        l.stopped = true;
        try {
          const theirs = await api<WorkflowResponse>(`/api/workflows/${encodeURIComponent(workflowId)}`);
          setConflict({ mine: l.doc!, theirs: { doc: toDoc(theirs), revision: theirs.draft.revision } });
        } catch (again) { setSaveError((again as Error).message); }
        setSave('failed');
        return;
      }
      setSave('failed'); setSaveError((e as Error).message);
      return;
    }
    l.saving = false;
    if (l.again || l.doc !== sent) { l.again = false; await flush(); } else setSave('saved');
  }, [workflowId]);

  const later = useCallback(() => {
    setSave((s) => (s === 'saving' ? s : 'dirty'));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, settings.builderSaveMs);
  }, [flush]);

  const counts = () => setHistory({ past: live.current.past.length, future: live.current.future.length });

  // tag: edits with the same tag within a short while are one undo step, such as the letters typed into one field.
  const edit = useCallback((next: Doc, tag = '') => {
    const l = live.current;
    if (l.stopped || !l.doc || next === l.doc) return;
    const now = Date.now();
    if (!(tag && l.last.tag === tag && now - l.last.at < settings.builderUndoMergeMs)) l.past.push(l.doc);
    l.last = { tag, at: now };
    l.future = [];
    l.doc = next; setDoc(next); counts(); later();
  }, [later]);

  const step = useCallback((from: 'past' | 'future') => {
    const l = live.current;
    const to = from === 'past' ? 'future' : 'past';
    const target = l[from].pop();
    if (!target || !l.doc || l.stopped) return;
    l[to].push(l.doc);
    l.last = { tag: '', at: 0 };
    l.doc = target; setDoc(target); counts(); later();
  }, [later]);

  const flushNow = useCallback(async () => { if (timer.current) clearTimeout(timer.current); await flush(); }, [flush]);

  const takeTheirs = useCallback(() => {
    const c = conflict;
    if (!c) return;
    const l = live.current;
    l.doc = c.theirs.doc; l.revision = c.theirs.revision; l.stopped = false; l.past = []; l.future = [];
    setDoc(c.theirs.doc); setConflict(null); setSave('saved'); counts();
    void load();
  }, [conflict, load]);

  const keepMine = useCallback(() => {
    const c = conflict;
    if (!c) return;
    const l = live.current;
    l.revision = c.theirs.revision; l.stopped = false; l.doc = c.mine;
    setConflict(null);
    void flush();
  }, [conflict, flush]);

  const draftOf = () => ({ workflowId, revision: live.current.revision, definition: live.current.doc!.def, layout: live.current.doc!.layout, updatedAt: '' });

  return { workflow, doc, issues, draftOf, error, save, saveError, conflict, history, edit, undo: () => step('past'), redo: () => step('future'), flushNow, takeTheirs, keepMine, reload: load, setIssues, setWorkflow };
}
