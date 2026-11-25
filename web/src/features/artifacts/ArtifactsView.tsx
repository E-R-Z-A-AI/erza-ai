import { FileText, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Artifact, ArtifactOutputsResponse, OutputFile, OutputTurn, ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, EmptyState, Notice, PageHeader, Skeleton, Tabs, cx } from '../../shared/ui.tsx';
import { useKept } from '../../shared/useKept.ts';
import { useResource } from '../../shared/useResource.ts';
import { ChangesView } from '../changes/index.ts';
import { RestorePoints } from '../restore/index.ts';
import { AllFiles } from './AllFiles.tsx';
import { changed, openable, sessionBlocks, step, turnOf, type SessionBlock } from './lately.ts';
import { Lately } from './Lately.tsx';
import { Reader } from './Reader.tsx';
import { useComments } from './review/useComments.ts';

type Tab = 'lately' | 'files' | 'changes' | 'points';
interface Open { artifact: Artifact; turn: OutputTurn | null; file: OutputFile | null }

// A deleted file has nothing on disk; it is still opened, to see what it held and to put it back.
const ghost = (f: OutputFile, t: OutputTurn): Artifact => ({
  path: f.path, bytes: 0, modifiedAt: t.at, type: f.path.split('.').pop()?.toLowerCase() || 'file', previewable: false,
  origin: { kind: 'agent', session: { id: t.sessionId, title: t.title }, tool: null },
});

export function ArtifactsView({ project, onGo }: { project: ProjectListItem; onGo: (view: string, projectId?: string | null) => void }) {
  const [tab, setTab] = useKept<Tab>('artifacts:tab', 'lately');
  const outputsUrl = `/api/projects/${project.id}/artifacts/outputs`;
  const outputs = useResource<ArtifactOutputsResponse>(outputsUrl);
  const comments = useComments(project.id);
  const [open, setOpen] = useState<Open | null>(null);
  const [refreshed, setRefreshed] = useState(0);

  // The server keeps a listing for a few seconds; asking for it fresh first makes Refresh mean now.
  const refresh = async () => {
    await api(`${outputsUrl}?fresh=1`).catch(() => undefined);
    await Promise.all([outputs.reload(), comments.reload()]);
    setRefreshed((n) => n + 1);
  };

  const turns = outputs.data?.turns ?? [];
  const blocks = useMemo(() => sessionBlocks(turns), [turns]);
  const list = useMemo(() => openable(blocks), [blocks]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of comments.all) if (!c.resolved) m.set(c.path, (m.get(c.path) ?? 0) + 1);
    return m;
  }, [comments.all]);

  const openOutput = (f: OutputFile, t: OutputTurn) => setOpen({ artifact: f.artifact ?? ghost(f, t), turn: t, file: f });
  const openArtifact = (a: Artifact) => {
    const t = turnOf(turns, a.path);
    setOpen({ artifact: a, turn: t, file: t?.files.find((f) => f.path === a.path) ?? null });
  };
  const review = (b: SessionBlock) => {
    const files = b.turns.flatMap((t) => t.files.filter((f) => !f.sensitive).map((f) => ({ f, t })));
    const first = files.find(({ f }) => counts.has(f.path)) ?? files.find(({ f }) => changed(f)) ?? files[0];
    if (first) openOutput(first.f, first.t);
  };
  const stepFile = (by: 1 | -1) => {
    const next = step(list, open?.artifact.path ?? null, by, (o) => !!o.turn?.files.some((f) => f.path === o.path && changed(f)));
    const f = next?.turn?.files.find((x) => x.path === next.path);
    if (next?.turn && f) openOutput(f, next.turn);
  };
  // A file opened before a refresh shows what the refresh found for it.
  useEffect(() => {
    if (!open?.turn || !outputs.data) return;
    const t = turnOf(outputs.data.turns, open.artifact.path);
    const f = t?.files.find((x) => x.path === open.artifact.path);
    if (t && f && (f.artifact?.modifiedAt !== open.artifact.modifiedAt || f.change !== open.file?.change)) setOpen({ artifact: f.artifact ?? ghost(f, t), turn: t, file: f });
  }, [outputs.data]);

  const data = outputs.data;
  const nothing = data && !data.turns.length && !data.yoursTotal;
  const selected = open?.artifact.path ?? null;

  return (
    <div className="space-y-5">
      <PageHeader title="Artifacts"
        sub="What agents wrote and changed in this project, newest first. Open a file to read it and see what changed; select text to comment, then send your comments to the chat that wrote it."
        actions={<Button icon={RefreshCw} onClick={() => void refresh()}>Refresh</Button>} />
      <Tabs label="Artifacts" value={tab} onChange={(t) => setTab(t)} tabs={[
        { value: 'lately', label: 'Lately', count: data ? blocks.length : undefined },
        { value: 'files', label: 'All files' },
        { value: 'changes', label: 'Changes' },
        { value: 'points', label: 'Restore points' },
      ]} />

      {tab === 'points' ? <RestorePoints projectId={project.id} /> : tab === 'changes' ? <ChangesView projectId={project.id} /> : (
        <div className={cx('grid gap-5', open && 'xl:grid-cols-[minmax(19rem,23rem)_minmax(0,1fr)]')}>
          <section aria-label={tab === 'lately' ? 'What changed lately' : 'All files'} className="min-w-0 space-y-4">
            {tab === 'lately' && (
              <>
                {outputs.error && <Notice tone="bad" title="Could not read what changed" onRetry={() => void refresh()}>{outputs.error}</Notice>}
                {comments.error && <Notice tone="warn" title="Comments could not be read" onRetry={() => void comments.reload()}>{comments.error}</Notice>}
                {data?.restore && <Notice tone="neutral" title="What changed cannot always be shown">{data.restore}</Notice>}
                {data?.truncated && <Notice tone="neutral" title="Large folder">Only the first {data.scanned.toLocaleString()} entries were read, top folders first, so deep files may be missing.</Notice>}
                {!data && !outputs.error && <Skeleton rows={3} label="Reading what changed…" />}
                {nothing && <EmptyState icon={FileText} title="Nothing here yet">When an agent writes or changes a file in this project, it shows up here with the request that made it, ready to read, compare and comment on.</EmptyState>}
                {data && !data.turns.length && data.yoursTotal > 0 && <EmptyState icon={FileText} title="No chat has written a file here yet">When one does, its files show up here first, with what it was asked and what each file was before. Your own files are below.</EmptyState>}
                {data && <Lately data={data} counts={counts} selected={selected} onOpen={openOutput} onOpenYours={openArtifact} onReview={review} />}
              </>
            )}
            {tab === 'files' && <AllFiles projectId={project.id} selected={selected} onOpen={openArtifact} refreshed={refreshed} />}
          </section>

          {open && (
            <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-ground p-2 sm:p-4 xl:z-auto xl:h-[calc(100dvh-3rem)] xl:bg-transparent xl:p-0 xl:sticky xl:top-6">
              <Reader key={open.artifact.path} project={project} artifact={open.artifact} turn={open.turn} file={open.file} comments={comments}
                onClose={() => setOpen(null)} onStep={stepFile} onGo={onGo} onChanged={() => void refresh()} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
