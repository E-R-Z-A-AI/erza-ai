import { useEffect, useMemo, useRef, useState } from 'react';
import type { Artifact, ArtifactChangeResponse, FileResponse, OutputFile, OutputTurn, ReviewAnchor } from '../../../../contracts/api.ts';
import { landOnMessage, openSessionNext } from '../../shared/draft.ts';
import { plural } from '../../shared/format.ts';
import { settings } from '../../shared/settings.ts';
import { cx, Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { PutBackFile } from '../restore/index.ts';
import { FileActions } from './FileActions.tsx';
import { hasRendered, previewKind, type ReaderMode } from './preview/kinds.ts';
import { ReaderBody } from './ReaderBody.tsx';
import { ReaderHead } from './ReaderHead.tsx';
import { anchorAt, locate, renderedRange, type Located } from './review/anchor.ts';
import { CommentsPanel } from './review/CommentsPanel.tsx';
import { SelectionButton } from './review/SelectionButton.tsx';
import { anchorFromSelection, domRange } from './review/selection.ts';
import { ComposedMessage, SendButtons, useSend } from './review/SendComments.tsx';
import type { Comments } from './review/useComments.ts';
import { useMarks, type Mark } from './review/useMarks.ts';

// A key pressed while writing belongs to the text.
const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); };

const MODE_LABEL: Record<ReaderMode, string> = { rendered: 'Rendered', source: 'Source', changes: 'What changed' };

function firstMode(kind: ReturnType<typeof previewKind>, a: Artifact, file: OutputFile | null): ReaderMode {
  if (file?.change === 'deleted' || (file?.change === 'changed' && a.previewable)) return 'changes';
  return hasRendered(kind) || !a.previewable ? 'rendered' : 'source';
}

export function Reader({ project, artifact: a, turn, file, comments, onClose, onStep, onGo, onChanged }: {
  project: { id: string; path: string }; artifact: Artifact; turn: OutputTurn | null; file: OutputFile | null; comments: Comments;
  onClose: () => void; onStep: (by: 1 | -1) => void; onGo: (view: string, projectId?: string | null) => void; onChanged: () => void;
}) {
  const gone = file?.change === 'deleted';
  const kind = previewKind(a.type, a.previewable);
  const [mode, setMode] = useState<ReaderMode>(() => firstMode(kind, a, file));
  const modes = gone ? ['changes' as const] : (['rendered', 'source', 'changes'] as ReaderMode[]).filter((m) => (m === 'rendered' ? hasRendered(kind) || !a.previewable : m === 'source' ? a.previewable : !!turn));
  const q = encodeURIComponent(a.path);
  const text = useResource<FileResponse>(a.previewable && !gone ? `/api/projects/${project.id}/artifact?path=${q}&at=${encodeURIComponent(a.modifiedAt)}` : null);
  const change = useResource<ArtifactChangeResponse>(mode === 'changes' ? `/api/projects/${project.id}/artifact/change?path=${q}${turn?.point ? `&point=${turn.point.id}` : ''}&at=${encodeURIComponent(a.modifiedAt)}` : null);
  const content = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<ReviewAnchor | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [result, setResult] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [rendered, setRendered] = useState('');
  const send = useSend(project.id, turn, onGo, () => void comments.reload());

  const source = text.data?.text ?? null;
  const mine = comments.all.filter((c) => c.path === a.path);
  const commentable = source !== null && (mode === 'source' || (mode === 'rendered' && (kind === 'markdown' || kind === 'text')));
  const located = useMemo(() => (source === null ? null : new Map(mine.map((c): [string, Located] => [c.id, locate(source, c)]))), [source, mine]);

  useEffect(() => { setRendered(content.current?.textContent ?? ''); }, [source, mode]);
  const marks: Mark[] = !located || !commentable || source === null ? [] : mine.flatMap((c) => {
    const at = located.get(c.id);
    if (!at || (at.state !== 'kept' && at.state !== 'changed') || c.resolved) return [];
    if (mode === 'source' || kind === 'text') return [{ id: c.id, start: at.start, end: at.end }];
    const r = renderedRange(rendered, anchorAt(source, at.start, at.end, settings.reviewContextChars));
    return r ? [{ id: c.id, start: r[0], end: r[1] }] : [];
  });
  useMarks(content, marks, active, rendered);

  const startComment = () => {
    if (!commentable || !content.current || source === null) return;
    const anchor = anchorFromSelection(content.current, source, mode === 'rendered' && kind === 'markdown', settings.reviewContextChars);
    if (anchor) setDraft(anchor);
  };
  const showMark = (id: string) => {
    setActive(id);
    const m = marks.find((x) => x.id === id);
    const range = m && content.current ? domRange(content.current, m.start, m.end) : null;
    range?.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      else if (e.key === 'c' || e.key === 'C') { e.preventDefault(); startComment(); }
      else if (e.key === '[' || e.key === ']') {
        e.preventDefault();
        const by = e.key === ']' ? 1 : -1;
        const hunks = [...(body.current?.querySelectorAll<HTMLElement>('[data-hunk]') ?? [])];
        if (mode === 'changes' && hunks.length) {
          const top = body.current!.getBoundingClientRect().top;
          const at = hunks.findIndex((h) => h === document.activeElement);
          const next = at >= 0 ? hunks[at + by] : by > 0 ? hunks.find((h) => h.getBoundingClientRect().top > top + 8) : hunks.toReversed().find((h) => h.getBoundingClientRect().top < top - 8);
          if (next) { next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
        }
        onStep(by);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const save = async (words: string) => {
    if (!draft) return;
    const saved = await comments.add({ ...draft, path: a.path, text: words, sessionId: turn?.sessionId ?? null, turn: turn?.turn ?? null });
    setDraft(null);
    window.getSelection()?.removeAllRanges();
    setActive(saved.id);
  };
  const openTurn = turn ? () => {
    const landing = { projectId: project.id, sessionId: turn.sessionId };
    if (turn.seq !== null) landOnMessage(landing, turn.seq); else openSessionNext(project.id, turn.sessionId);
    onGo('sessions', project.id);
  } : null;
  const openIds = (list: typeof comments.all) => list.filter((c) => !c.resolved).map((c) => c.id);
  const fromSession = turn ? comments.all.filter((c) => c.sessionId === turn.sessionId) : [];
  const scopes = [
    { label: `Send ${plural(openIds(mine).length, 'comment')} to the agent`, ids: openIds(mine) },
    ...(openIds(fromSession).length > openIds(mine).length ? [{ label: `Send all ${openIds(fromSession).length} from this chat`, ids: openIds(fromSession) }] : []),
  ];
  const canPutBack = !!turn?.point && !!file && (file.change === 'new' || file.change === 'changed' || file.change === 'deleted');
  const hint = commentable
    ? <>Select text in the file, then press <kbd className="rounded-cell border border-rule-strong px-1 text-label">C</kbd> or <span className="font-medium text-ink">Comment</span>. Comments stay here until you send them to the agent or remove them.</>
    : gone ? <>This file was deleted in this turn; What changed shows what it held.</>
    : a.previewable ? <>Comments are made on text: switch to <button type="button" className="font-medium text-live hover:underline" onClick={() => setMode('source')}>Source</button> to select some.</>
    : <>This file has no text to comment on.</>;

  return (
    <article aria-label={`File ${a.path}`} className="@container flex min-h-0 min-w-0 flex-col overflow-hidden surface rounded-panel">
      <header className="space-y-3 border-b border-rule px-4 pt-4 pb-0 sm:px-5">
        <ReaderHead artifact={a} turn={turn} file={file} onOpenTurn={openTurn} onClose={onClose} />
        {!gone && <div className="ps-6"><FileActions projectId={project.id} projectPath={project.path} path={a.path} text={source} onGo={onGo} /></div>}
        {modes.length > 1 && (
          <div role="tablist" aria-label="Show the file as" className="-mb-px flex gap-1">
            {modes.map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
                className={cx('h-9 border-b-2 px-3 text-body font-medium transition-colors', mode === m ? 'border-live text-ink' : 'border-transparent text-muted hover:text-ink')}>
                {MODE_LABEL[m]}
              </button>
            ))}
          </div>
        )}
      </header>
      <div className="grid min-h-0 flex-1 overflow-auto @min-[44rem]:grid-cols-[minmax(0,1fr)_17.5rem]">
        <div ref={body} className="min-w-0 @min-[44rem]:border-e @min-[44rem]:border-rule">
          {result && <div className="px-4 pt-3"><Notice tone={result.tone} title={result.tone === 'ok' ? 'Done' : 'Not done'}>{result.text}</Notice></div>}
          {send.composed ? <ComposedMessage composed={send.composed} busy={send.busy} onHand={() => void send.hand()} onCancel={send.cancel} /> : <ReaderBody projectId={project.id} artifact={a} kind={kind} mode={mode} content={content}
            text={{ file: text.data, error: text.error }} change={change.data} changeError={change.error} onRetry={{ text: () => void text.reload(), change: () => void change.reload() }}
            changeAction={canPutBack && change.data?.shown && <PutBackFile projectId={project.id} pointId={turn!.point!.id} pointAt={turn!.point!.at} path={a.path} shown={change.data.shown} byAgent={!!file && !file.observed && !file.edited} onDone={(r) => { setResult(r); onChanged(); }} />} />}
        </div>
        <aside className="min-w-0 border-t border-rule p-4 @min-[44rem]:border-t-0">
          <CommentsPanel comments={mine} located={located} active={active} draft={draft} textChars={comments.textChars} hint={hint}
            onActivate={showMark} onSave={save} onCancel={() => setDraft(null)} onUpdate={comments.update} onRemove={comments.remove}
            send={!send.composed && <SendButtons scopes={scopes} busy={send.busy} onCompose={(sc) => void send.compose(sc)} />} />
        </aside>
      </div>
      <SelectionButton root={content} enabled={commentable && !draft} onComment={startComment} />
    </article>
  );
}
