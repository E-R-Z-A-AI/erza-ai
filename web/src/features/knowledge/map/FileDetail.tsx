import { Eye, MessageSquarePlus, Search, X } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import type { FileResponse, ImpactFile, KnowledgeMapFocus } from '../../../../../contracts/api.ts';
import { kindOf } from '../../../shared/fileKind.ts';
import { bytes, plural } from '../../../shared/format.ts';
import { Bidi, Button, Facts, Notice, PathText, Tabs } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { FileBody } from '../FileBody.tsx';
import { colourOf, folderOf, LINK, nameOf } from './look.ts';
import type { Group, Neighbour } from './neighbourhood.ts';

export type FileMode = 'links' | 'impact';

const why = (n: Neighbour) => (n.via.length ? `both have ${n.via.join(', ')}` : n.kind === 'meaning' ? `${Math.round(n.weight * 100)}% alike in meaning` : '');

function FileRow({ path, note, onPick }: { path: string; note?: string; onPick: (path: string) => void }) {
  const type = path.slice(path.lastIndexOf('.') + 1);
  const Icon = kindOf(type).icon;
  return (
    <li>
      <button type="button" onClick={() => onPick(path)} className="flex w-full min-w-0 items-start gap-2 rounded-box px-2 py-1 text-start transition-colors hover:bg-raised">
        <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" style={{ color: colourOf(type) }} />
        <span className="min-w-0 flex-1">
          <PathText path={path} />
          {note && <Bidi className="block text-meta text-faint">{note}</Bidi>}
        </span>
      </button>
    </li>
  );
}

function Impact({ impact, onPick }: { impact: KnowledgeMapFocus['impact']; onPick: (path: string) => void }) {
  const total = impact.direct.length + impact.further.length;
  const list = (title: string, files: (ImpactFile & { through?: string })[]) => files.length > 0 && (
    <section className="space-y-1">
      <h4 className="text-caption text-muted">{title} · {files.length}</h4>
      <ul>{files.map((f) => <FileRow key={f.path} path={f.path} note={f.through ? `through ${nameOf(f.through)}` : f.kind === 'link' ? 'mentions it' : 'uses it'} onPick={onPick} />)}</ul>
    </section>
  );
  return (
    <div className="space-y-3">
      <p className="text-body text-ink">
        {total === 0 ? 'No other file uses or mentions this one, so changing it touches nothing else the map knows of.'
          : `Changing this file could touch ${plural(total, 'file')}: ${impact.direct.length} use or mention it directly${impact.further.length ? `, and ${impact.further.length} more use those` : ''}.`}
      </p>
      {impact.truncated && <p className="text-meta text-muted">The list stops at its limit; more files may be touched further out.</p>}
      {list('Use it directly', impact.direct)}
      {list('Use those', impact.further)}
      <p className="text-meta text-faint">Counted from uses and mentions only: similar meaning and shared names are not followed.</p>
    </div>
  );
}

// The picked file as text: what it is, what it connects to and why, what changing it would touch, and its contents.
export function FileDetail({ projectId, path, focus, error, groups, mode, onMode, preview, onPreview, onPick, onAsk, onSearch, onClose, heading, pathTo }: {
  projectId: string; path: string; focus: KnowledgeMapFocus | null; error: string | null; groups: Group[]; mode: FileMode; onMode: (m: FileMode) => void;
  preview: boolean; onPreview: (open: boolean) => void; onPick: (path: string) => void; onAsk: () => void; onSearch: () => void; onClose: () => void;
  heading: RefObject<HTMLHeadingElement | null>; pathTo?: ReactNode;
}) {
  const file = focus?.file ?? null;
  const shown = groups.reduce((n, g) => n + g.items.length, 0);
  const impactCount = focus ? focus.impact.direct.length + focus.impact.further.length : 0;
  const body = useResource<FileResponse>(preview ? `/api/projects/${projectId}/artifact?path=${encodeURIComponent(path)}` : null);
  return (
    <div className="min-w-0 space-y-4 p-4">
      <div className="space-y-1">
        <div className="flex items-start gap-2">
          <h3 ref={heading} tabIndex={-1} dir="auto" className="bidi min-w-0 flex-1 font-mono text-item font-semibold break-all text-ink focus-visible:outline-offset-4">{nameOf(path)}</h3>
          <Button tone="quiet" icon={X} aria-label="Back to the part (Esc)" title="Back to the part (Esc)" onClick={onClose} className="px-2!" />
        </div>
        <Bidi className="block font-mono text-meta break-all text-faint">{folderOf(path) === '.' ? 'top level' : folderOf(path)}</Bidi>
      </div>
      {error && <Notice tone="bad" title="Could not read this file's connections">{error}</Notice>}
      {focus && !file && <Notice tone="warn" title="Not in the index">This file is not indexed, so the map knows no connection of it.</Notice>}
      {file && <Facts rows={[['Kind', `${kindOf(file.type).label} (${file.type || 'no extension'})`], ['Size', bytes(file.bytes)], ['Connections', String(focus?.totalNeighbours ?? 0)]]} />}
      <div className="flex flex-wrap gap-2">
        <Button tone="primary" icon={MessageSquarePlus} onClick={onAsk}>Ask about this</Button>
        <Button icon={Eye} aria-pressed={preview} onClick={() => onPreview(!preview)}>{preview ? 'Hide contents' : 'Open'}</Button>
        <Button tone="quiet" icon={Search} onClick={onSearch}>Find its passages</Button>
      </div>
      {pathTo}
      {preview && <div className="space-y-2"><FileBody file={body.data} error={body.error} /></div>}
      <Tabs label="What to show for this file" value={mode} onChange={onMode} tabs={[{ value: 'links', label: 'Connections', count: shown }, { value: 'impact', label: 'If this changes', count: impactCount }]} />
      {!focus && !error && <p role="status" className="text-meta text-muted">Reading its connections…</p>}
      {focus && mode === 'links' && (
        <div className="space-y-3">
          {shown === 0 && <p className="text-body text-muted">{focus.totalNeighbours ? 'No connections of the kinds shown. Turn kinds back on below the picture.' : 'No connection to another file was found.'}</p>}
          {groups.map((g) => (
            <section key={g.relation} className="space-y-1">
              <h4 className="flex items-center gap-2 text-caption text-muted">
                <svg aria-hidden width={18} height={6}><line x1={1} y1={3} x2={17} y2={3} stroke={LINK[g.items[0].kind].colour} strokeWidth={2} strokeDasharray={LINK[g.items[0].kind].dash} strokeLinecap="round" /></svg>
                {g.label} · {g.items.length}
              </h4>
              <ul>{g.items.map((n) => <FileRow key={n.path} path={n.path} note={why(n)} onPick={onPick} />)}</ul>
            </section>
          ))}
          {focus.totalNeighbours > focus.neighbours.length && <p className="text-meta text-muted">The {focus.neighbours.length} strongest of {focus.totalNeighbours} connections are listed.</p>}
        </div>
      )}
      {focus && mode === 'impact' && <Impact impact={focus.impact} onPick={onPick} />}
    </div>
  );
}
