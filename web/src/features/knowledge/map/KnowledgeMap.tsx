import { ChevronRight, Network, RefreshCw } from 'lucide-react';
import { focusNext } from '../../../shared/draft.ts';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { KnowledgeEdgeKind, KnowledgeMapFocus, KnowledgeMapLevel, KnowledgeMapResponse } from '../../../../../contracts/api.ts';
import { plural } from '../../../shared/format.ts';
import { Button, EmptyState, Notice, Panel, cx } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { BuildingMap } from './BuildingMap.tsx';
import { attachSources } from '../attach.ts';
import { FileDetail, type FileMode } from './FileDetail.tsx';
import { FocusPicture } from './FocusPicture.tsx';
import { Legend } from './Legend.tsx';
import { LevelPicture } from './LevelPicture.tsx';
import { memberOf, pairsOf } from './links.ts';
import { folderOf, LINK_KINDS, nameOf } from './look.ts';
import { MapList } from './MapList.tsx';
import { MapSearch } from './MapSearch.tsx';
import { MapStage } from './MapStage.tsx';
import { MapStatus } from './MapStatus.tsx';
import { levelName } from './naming.ts';
import { groups as groupsOf } from './neighbourhood.ts';

const toggled = <T,>(set: ReadonlySet<T>, value: T) => { const next = new Set(set); if (!next.delete(value)) next.add(value); return next; };

function Trail({ trail, file, onRoot, onPart }: { trail: string[]; file: string | null; onRoot: () => void; onPart: (i: number) => void }) {
  const steps = [{ label: 'Whole project', go: onRoot }, ...trail.map((t, i) => ({ label: levelName(t), go: () => onPart(i) }))];
  return (
    <nav aria-label="Where you are on the map">
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-meta">
        {steps.map((s, i) => {
          const last = i === steps.length - 1 && !file;
          return (
            <li key={i} className="flex min-w-0 items-center gap-1">
              {i > 0 && <ChevronRight aria-hidden className="size-3.5 shrink-0 text-faint rtl:-scale-x-100" />}
              {last ? <span aria-current="location" dir="auto" className="bidi font-mono font-semibold break-all text-ink">{s.label}</span>
                : <button type="button" onClick={s.go} dir="auto" className="bidi rounded-cell px-1 font-mono break-all text-muted underline-offset-2 hover:text-ink hover:underline">{s.label}</button>}
            </li>
          );
        })}
        {file && <li className="flex min-w-0 items-center gap-1"><ChevronRight aria-hidden className="size-3.5 shrink-0 text-faint rtl:-scale-x-100" /><span aria-current="location" dir="auto" className="bidi font-mono font-semibold break-all text-ink">{nameOf(file)}</span></li>}
      </ol>
    </nav>
  );
}

// The project's parts and how they connect, any part opened in place, any file with its neighbours or what changing it touches.
export function KnowledgeMap({ projectId, onGo, onSearch }: { projectId: string; onGo: (view: string, projectId?: string | null) => void; onSearch: (q: string) => void }) {
  const overview = useResource<KnowledgeMapResponse>(`/api/projects/${projectId}/knowledge/map?limit=1`);
  const [trail, setTrail] = useState<string[]>([]);
  const [file, setFile] = useState<string | null>(null);
  const [mode, setMode] = useState<FileMode>('links');
  const [preview, setPreview] = useState(false);
  const [kinds, setKinds] = useState<ReadonlySet<KnowledgeEdgeKind>>(new Set(LINK_KINDS));
  const [hover, setHover] = useState<string | null>(null);
  const [matches, setMatches] = useState<string[] | null>(null);
  const [searchKey, setSearchKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // Its own ref: while the file panel closes, its heading and the list's are both on the page for a moment.
  const fileHeading = useRef<HTMLHeadingElement>(null);
  const [moved, setMoved] = useState(0);
  const heard = useRef(0);
  const top = trail.at(-1) ?? null;
  const part = useResource<KnowledgeMapLevel>(top ? `/api/projects/${projectId}/knowledge/map/part?path=${encodeURIComponent(top)}` : null);
  const focus = useResource<KnowledgeMapFocus>(file ? `/api/projects/${projectId}/knowledge/map/file?path=${encodeURIComponent(file)}` : null);
  const data = overview.data;
  const level = top ? part.data : data?.overview ?? null;

  // After each move the new heading takes focus once it is drawn, so a screen reader hears where the map went.
  useEffect(() => {
    const target = (file ? fileHeading : heading).current;
    // A part still loading shows the previous level's heading; focusing that would spend the move.
    const drawn = file || (top ? part.data?.path === top : !!data);
    // The move is state, not a flag an event sets: an earlier render's delayed effect must not spend a move it never saw.
    if (moved !== heard.current && target && drawn) { target.focus(); heard.current = moved; }
  });
  const pairs = useMemo(() => (level ? pairsOf(level.links, kinds) : []), [level, kinds]);
  const found = useMemo(() => {
    const hits = new Map<string, number>();
    if (level && matches) for (const m of matches) { const key = memberOf(level, m); if (key) hits.set(key, (hits.get(key) ?? 0) + 1); }
    return hits;
  }, [level, matches]);
  const neighbours = useMemo(() => (focus.data && file ? groupsOf(focus.data.neighbours, file, kinds) : []), [focus.data, file, kinds]);

  const settle = () => { setHover(null); setPreview(false); setMoved((n) => n + 1); };
  const go = (nextTrail: string[], nextFile: string | null) => { setTrail(nextTrail); setFile(nextFile); settle(); };
  const pickFile = (path: string) => {
    const here = level?.files.some((f) => f.path === path) && !file;
    go(here ? trail : folderOf(path) === '.' ? [] : [folderOf(path)], path);
  };
  const open = (cell: { part?: { key: string }; file?: { path: string } }) => (cell.part ? go([...trail, cell.part!.key], null) : pickFile(cell.file!.path));
  const back = () => (file ? go(trail, null) : trail.length ? go(trail.slice(0, -1), null) : undefined);
  const reset = () => { go([], null); setKinds(new Set(LINK_KINDS)); setMatches(null); setSearchKey((k) => k + 1); setMode('links'); };
  const refresh = async () => { setBusy(true); try { await Promise.all([overview.reload(), part.reload(), focus.reload()]); } finally { setBusy(false); } };
  const escape = (e: KeyboardEvent) => { if (e.key === 'Escape' && (file || trail.length)) { e.preventDefault(); back(); } };
  const detail = (onClose: () => void) => file && (
    <FileDetail projectId={projectId} path={file} focus={focus.data} error={focus.error} groups={neighbours} mode={mode} onMode={setMode}
      preview={preview} onPreview={setPreview} onPick={pickFile} onAsk={() => attachSources(projectId, [{ path: file }], onGo)}
      onSearch={() => onSearch(nameOf(file).replace(/\.[^.]+$/, ''))} onClose={onClose} heading={fileHeading} />
  );

  const stageLabel = file
    ? `${nameOf(file)} and the files it connects to. The list beside the picture holds the same, as text.`
    : level ? `${levelName(level.path)}: ${plural(level.parts.length, 'part')} and ${plural(level.files.length, 'file')} drawn by size, with their strongest connections. The list beside the picture holds the same, as text.` : 'The map';

  return (
    <Panel title="Knowledge map" label="Knowledge map" action={<Button tone="quiet" icon={RefreshCw} busy={busy} onClick={() => void refresh()}>Refresh</Button>}>
      {!data && (overview.error
        ? <div className="p-4"><Notice tone="bad" title="Could not build the map">{overview.error}</Notice></div>
        : <BuildingMap projectId={projectId} />)}
      {data && data.overview.totalFiles === 0 && (
        <div className="p-4"><EmptyState icon={Network} title="Nothing indexed yet">The map draws the files ERZA has indexed in this project. Add documents, or re-read the folder from Search.</EmptyState></div>
      )}
      {data && data.overview.totalFiles > 0 && (
        <div onKeyDown={escape}>
          <div className="space-y-3 px-4 py-3">
            <MapStatus data={data} onModels={() => { focusNext('models', 'services'); onGo('models'); }} />
            <MapSearch key={searchKey} projectId={projectId} onPick={pickFile} onMatches={setMatches} />
          </div>
          <div className="grid border-t border-rule xl:grid-cols-[minmax(0,1fr)_minmax(320px,380px)]">
            <div className="order-2 min-w-0 xl:order-1">
              <MapStage label={stageLabel} reset={`${top}|${file}|${mode}`}
                header={<Trail trail={trail} file={file} onRoot={() => go([], null)} onPart={(i) => go(trail.slice(0, i + 1), null)} />}>
                {({ size, view, dragged }) => file
                  ? <FocusPicture file={focus.data?.file ?? null} path={file} groups={neighbours} impact={mode === 'impact' ? focus.data?.impact ?? null : null} size={size} view={view} onPick={pickFile} />
                  : level
                    ? <LevelPicture level={level} size={size} view={view} pairs={pairs} around={hover} found={found} onHover={setHover} onOpen={open} dragged={dragged} />
                    : <p role="status" className="p-4 text-meta text-muted">{part.error ? `Could not open this part: ${part.error}` : 'Opening…'}</p>}
              </MapStage>
            </div>
            <aside aria-label={file ? `File ${file}` : 'Parts and files, as a list'}
              className="order-1 min-w-0 border-rule max-xl:border-b xl:order-2 xl:h-[calc(clamp(340px,62vh,700px)+2.75rem+1.75rem)] xl:overflow-auto xl:border-s">
              {file
                ? detail(back)
                : level && <MapList level={level} kinds={kinds} found={found} onOpenPart={(p) => go([...trail, p.key], null)} onFile={(f) => pickFile(f.path)} onHover={setHover} heading={heading} />}
            </aside>
          </div>
          <Legend links={data.totalByKind} shownLinks={kinds} onLink={(k) => setKinds((s) => toggled(s, k))} />
        </div>
      )}
    </Panel>
  );
}
