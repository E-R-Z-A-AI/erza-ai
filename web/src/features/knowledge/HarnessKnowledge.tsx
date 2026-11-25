import { Boxes, CircleDot, Sparkles, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { FileResponse, KnowledgeResponse, KnowledgeScope } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { lookOf, STATUS, type StateLook } from '../../shared/status.ts';
import { Bay, Bidi, Button, cx, Details, Field, Notice, PathText, Pending, SearchInput, StateCell, StateText, Strip } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const STREAM: Record<string, StateLook> = {
  open: { label: 'Open', tone: 'neutral', icon: CircleDot },
  'waiting-owner': { ...STATUS.warning, label: 'Waiting owner' },
  blocked: { ...STATUS.failed, label: 'Blocked' },
};
const SCOPE_LOOK: StateLook = { label: 'Scope', tone: 'neutral', icon: Boxes };

// What .agents/ holds, as the harness's own index states it; read-only.
export function HarnessKnowledge({ projectId }: { projectId: string }) {
  const { data, error, reload } = useResource<KnowledgeResponse>(`/api/projects/${projectId}/knowledge`);
  const [file, setFile] = useState<FileResponse | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const latest = useRef(0);

  // Only the file asked for last is shown, however the answers arrive.
  const open = async (path: string) => {
    const ticket = ++latest.current;
    setFileError(null);
    try {
      const answer = await api<FileResponse>(`/api/projects/${projectId}/file?path=${encodeURIComponent(path)}`);
      if (ticket === latest.current) setFile(answer);
    } catch (e) { if (ticket === latest.current) setFileError((e as Error).message); }
  };
  const files = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.index.files ?? []).filter((f) => !q || f.path.toLowerCase().includes(q));
  }, [data, query]);
  const usedBy = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const e of data?.index.edges ?? []) map.set(e.to, [...(map.get(e.to) ?? []), e.from]);
    return map;
  }, [data]);

  if (!data) return <Pending error={error} failed="Could not load knowledge" onRetry={() => void reload()} label="Loading knowledge…" shape="rows" />;
  const streams = data.handoff;
  const dependsOn = (s: KnowledgeScope) => [...new Set([...s.dependsOn, ...data.index.edges.filter((e) => e.from === s.id).map((e) => e.to)])];
  const openable = (p: string | null) => !!p && /^\.agents\/.+\.md$/i.test(p);

  return (
    <div className="space-y-6">
      <p className="max-w-[80ch] text-body text-muted">What this project's harness holds, as its generated index and files state it: handoff streams, knowledge files, scopes and skills. Read-only.</p>

      {streams === null
        ? <Notice tone="warn" title="Handoff streams need the harness report">Load the report on the Overview screen to see them with their stale flags.</Notice>
        : (
          <Bay title="Handoff streams" count={streams.length} empty="No open streams. Work that outlives a chat gets one handoff record.">
            {streams.map((h) => (
              <Strip key={h.id} onSelect={() => { window.location.hash = `/harness/${projectId}/handoffs/${encodeURIComponent(h.id)}`; }} label={`Open stream ${h.id}`} state={<StateCell look={lookOf(STREAM, h.status)} size="sm" />}>
                <div className="min-w-0 flex-1 px-3 py-1">
                  <div className="font-mono text-note font-semibold break-all">{h.id}</div>
                  <Bidi className="block text-body break-words">{h.next}</Bidi>
                </div>
                <Field label="Owner" className="sm:w-32"><Bidi>{h.owner}</Bidi></Field>
                <Field label="Updated" className="sm:w-36" title={h.updated}>{h.updated}{h.stale && <span className="ms-1 font-semibold text-warn">stale</span>}</Field>
              </Strip>
            ))}
          </Bay>
        )}

      <div className="grid gap-5 xl:grid-cols-2">
        <section className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="flex items-baseline gap-2 text-heading font-semibold">Knowledge files <span className="text-body font-normal text-faint">{query ? `${files.length} of ${data.index.files.length}` : data.index.files.length}</span></h2>
          </div>
          {data.index.error && <Notice tone="warn" title="Generated index">{data.index.error}</Notice>}
          {data.index.files.length > 0 && (
            <>
              <SearchInput value={query} onChange={setQuery} placeholder="Find a knowledge file" label="Find a knowledge file" />
              <ul className="max-h-[60vh] divide-y divide-rule overflow-auto surface rounded-panel">
                {files.map((f) => (
                  <li key={f.path} className={cx('flex items-center gap-3 px-3 py-2', file?.path === f.path && 'bg-live-soft')}>
                    <button type="button" onClick={() => void open(f.path)} aria-label={f.path} className="flex min-w-0 flex-1 text-start hover:underline"><PathText path={f.path} /></button>
                    <span className="shrink-0 text-meta text-faint tabular-nums">{f.lines} lines</span>
                    <StateText look={f.reachable ? { ...STATUS.verified, label: 'Linked' } : { ...STATUS.warning, label: 'Unlinked' }} />
                  </li>
                ))}
                {files.length === 0 && <li className="px-3 py-2 text-body text-muted">No file matches.</li>}
              </ul>
              <p className="text-meta text-faint">Linked: an entry document leads to it, directly or through another linked file, as the harness counts it.</p>
            </>
          )}
        </section>

        <section className="min-w-0 space-y-2">
          {fileError && <Notice tone="bad" title="Could not open the file">{fileError}</Notice>}
          {file ? (
            <div className="surface rounded-panel">
              <div className="flex items-center gap-2 border-b border-rule px-3 py-2">
                <span className="flex min-w-0 flex-1"><PathText path={file.path} /></span>
                <Button tone="quiet" icon={X} aria-label="Close file" onClick={() => setFile(null)} />
              </div>
              {file.redacted ? <div className="border-b border-rule bg-warn-soft px-3 py-1.5 text-meta text-warn">{file.redacted} value{file.redacted === 1 ? '' : 's'} that look like credentials hidden.</div> : null}
              <pre tabIndex={0} dir="auto" className="bidi max-h-[60vh] overflow-auto px-4 py-3 text-note leading-relaxed whitespace-pre-wrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">{file.text}</pre>
            </div>
          ) : (
            <div className="surface rounded-panel">
              <div className="border-b border-rule px-3 py-2 text-body font-semibold">{data.entry?.path === '.agents/ROUTER.md' ? 'Router' : 'Read first'} <code className="font-normal text-faint">{data.entry?.path ?? 'AGENTS.md'}</code></div>
              {data.entry ? <pre tabIndex={0} dir="auto" className="bidi max-h-[60vh] overflow-auto px-4 py-3 text-note leading-relaxed whitespace-pre-wrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">{data.entry.text}</pre> : (
                <div className="space-y-2 px-3 py-2 text-body text-faint">
                  <p>This repository has no entry document yet.</p>
                  <Details className="border-0 pt-0">
                    <p className="text-meta text-muted">Expected file: <code>AGENTS.md</code> or <code>.agents/ROUTER.md</code>.</p>
                  </Details>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {data.index.scopes.length > 0 && (
        <Bay title="Scopes" count={data.index.scopes.length}>
          {data.index.scopes.map((s) => (
            <Strip key={s.id} state={<StateCell look={{ ...SCOPE_LOOK, label: s.kind || 'Scope' }} size="sm" />}>
              <div className="min-w-0 flex-1 px-3 py-1">
                <div className="font-mono text-note font-semibold break-all">{s.parent ? <span className="text-faint">{s.parent} / </span> : null}{s.id}</div>
                <div className="truncate font-mono text-meta text-muted" title={s.paths.join(', ')}>{s.paths.join(', ') || 'no paths'}</div>
              </div>
              <div className="min-w-0 px-3 py-1 sm:w-52">
                <div className="text-label text-faint">Read first</div>
                {openable(s.context) ? <button type="button" onClick={() => void open(s.context!)} className="block max-w-full truncate font-mono text-note text-live hover:underline">{s.context}</button> : <div className="truncate font-mono text-note">{s.context ?? '—'}</div>}
              </div>
              <Field label="Verification" className="sm:w-44" title={s.verification.join(', ')}>{s.verification.join(', ') || '—'}</Field>
              <Field label="Depends on / used by" className="sm:w-48" title={`${dependsOn(s).join(', ')} / ${(usedBy.get(s.id) ?? []).join(', ')}`}>{`${dependsOn(s).length} / ${(usedBy.get(s.id) ?? []).length}`}</Field>
            </Strip>
          ))}
        </Bay>
      )}

      <Bay title="Skills in this repository" count={data.skills.length} empty="No repository skills found.">
        {data.skills.map((s) => (
          <Strip key={s.location} onSelect={openable(s.location) ? () => void open(s.location) : undefined} label={openable(s.location) ? `Open ${s.location}` : undefined} state={<StateCell look={{ label: 'Skill', tone: 'neutral', icon: Sparkles }} size="sm" />}>
            <div className="min-w-0 flex-1 px-3 py-1">
              <div className="text-body font-semibold"><Bidi>{s.name}</Bidi></div>
              <Bidi className="line-clamp-2 text-note break-words text-muted">{s.description || 'No description.'}</Bidi>
            </div>
            <Field label="File" mono className="sm:w-80">{s.location}</Field>
          </Strip>
        ))}
      </Bay>
      {data.unreachable.length > 0 && <Notice tone="warn" title={`${data.unreachable.length} knowledge file${data.unreachable.length === 1 ? '' : 's'} no entry document leads to`}><span className="break-all">{data.unreachable.join(', ')}</span></Notice>}
    </div>
  );
}
