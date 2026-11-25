import { ChevronRight, FileText, Folder, type LucideIcon } from 'lucide-react';
import type { FileResponse, KitFile } from '../../../../contracts/api.ts';
import { bytes } from '../../shared/format.ts';
import { Markdown, type MarkdownLinks } from '../../shared/Markdown.tsx';
import { Bidi, DetailPanel, Details, Notice, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { explain, kitTree, OWN, viewOf, type KitNode } from './kitFiles.ts';

// Document layout (headings, tables, joined lines) without any link or image: repository text never navigates.
const NO_LINKS: MarkdownLinks = { href: () => null, image: () => null };

const ROW = 'grid w-full grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-2 rounded-box px-2 py-1.5 text-start @xl:grid-cols-[1rem_minmax(9rem,15rem)_minmax(0,1fr)]';

function Line({ node, icon: Icon }: { node: KitNode; icon: LucideIcon }) {
  const note = explain(node.path);
  return (
    <>
      <span className="flex h-5 min-w-0 items-center gap-1.5"><Icon aria-hidden className="size-3.5 shrink-0 text-faint" /><Bidi className="min-w-0 truncate font-mono text-note text-ink">{node.name}</Bidi></span>
      <span className={cx('col-start-2 min-w-0 text-meta @xl:col-start-3', note === OWN ? 'text-faint italic' : 'text-muted')}>{note}</span>
    </>
  );
}

function Branch({ nodes, depth, selected, onOpen, advanced }: { nodes: KitNode[]; depth: number; selected: string | null; onOpen: (path: string) => void; advanced: boolean }) {
  return (
    <ul className={cx(depth > 0 && 'ms-3 border-s border-rule ps-2')}>
      {nodes.map((n) => (
        <li key={n.path}>
          {n.file ? (
            <button type="button" onClick={() => onOpen(n.path)} aria-current={selected === n.path ? 'true' : undefined} title={n.path}
              className={cx(ROW, 'relative transition-colors', selected === n.path ? 'bg-live-soft' : 'hover:bg-raised')}>
              {selected === n.path && <span aria-hidden className="absolute inset-y-1.5 start-0 w-px bg-live" />}
              <span />
              <Line node={n} icon={FileText} />
              {advanced && <span className="col-start-2 font-mono text-label text-faint @xl:col-start-3">{bytes(n.file.bytes)} · sha256 {n.file.sha}</span>}
            </button>
          ) : (
            <details className="group">
              <summary className={cx(ROW, 'cursor-pointer select-none hover:bg-raised')}>
                <span className="flex h-5 items-center"><ChevronRight aria-hidden className="size-4 text-faint transition-transform rtl:-scale-x-100 [details[open]>summary_&]:rotate-90" /></span>
                <Line node={n} icon={Folder} />
              </summary>
              <Branch nodes={n.children} depth={depth + 1} selected={selected} onOpen={onOpen} advanced={advanced} />
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

export function KitTree({ files, truncated, selected, onOpen, advanced }: { files: KitFile[]; truncated: boolean; selected: string | null; onOpen: (path: string) => void; advanced: boolean }) {
  return (
    <section aria-label="Kit files" className="space-y-2">
      <h2 className="flex items-baseline gap-2 text-heading font-semibold">Its files here <span className="text-body font-normal text-faint">{files.length}</span></h2>
      <div className="@container surface rounded-panel p-2 shadow-card"><Branch nodes={kitTree(files)} depth={0} selected={selected} onOpen={onOpen} advanced={advanced} /></div>
      {truncated && (
        <div className="space-y-1">
          <p className="text-meta text-faint">Only the first {files.length} files are listed.</p>
          <Details className="border-0 pt-0">
            <p className="text-meta text-muted">Raise the file limit in Settings › Advanced.<code className="block">Setting: ACC_KIT_FILE_LIMIT</code></p>
          </Details>
        </div>
      )}
    </section>
  );
}

function Code({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  return (
    <div role="region" aria-label="File content" tabIndex={0} className="max-h-[70vh] overflow-auto rounded-box border border-rule bg-sunk focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">
      <table className="font-mono text-meta leading-relaxed">
        <tbody>
          {lines.map((line, i) => (
            <tr key={i}>
              <td className="sticky start-0 bg-sunk ps-3 pe-3 text-end align-top text-faint tabular-nums select-none">{i + 1}</td>
              <td dir="auto" className="bidi pe-4 whitespace-pre text-ink">{line || ' '}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function KitFileView({ projectId, path, onClose }: { projectId: string; path: string; onClose: () => void }) {
  const { data, error } = useResource<FileResponse>(`/api/projects/${projectId}/kit/file?path=${encodeURIComponent(path)}`);
  return (
    <DetailPanel label={`File ${path}`} anchor={path} onClose={onClose}>
      <div className="space-y-1.5 pe-10">
        <div className="font-mono text-meta break-all text-faint"><Bidi path>{path}</Bidi></div>
        <h2 className="display text-title-lg font-semibold break-words"><Bidi>{path.split('/').pop()}</Bidi></h2>
        <p className="text-body text-muted">{explain(path)} Read-only.</p>
      </div>
      {error && <Notice tone="bad" title="Could not open the file">{error}</Notice>}
      {!data && !error && <div className="text-body text-muted" role="status">Opening {path}…</div>}
      {data?.redacted ? <Notice tone="warn" title={`${data.redacted} value${data.redacted === 1 ? '' : 's'} that look like credentials hidden`} /> : null}
      {data?.truncated && (
        <Notice tone="warn" title="Only the start of this file is shown">
          It is longer than the preview limit.
          <Details className="mt-2 border-0 pt-0">
            <p className="text-meta text-muted">Raise the preview limit in Settings › Advanced.<code className="block">Setting: ACC_FILE_LIMIT_CHARS</code></p>
          </Details>
        </Notice>
      )}
      {data && (viewOf(path) === 'markdown'
        ? <article className="max-w-[78ch] space-y-3 text-read leading-relaxed [&_h1]:text-title-lg [&_h1]:font-semibold [&_h2]:mt-6 [&_h2]:text-title"><Markdown text={data.text} links={NO_LINKS} /></article>
        : <Code text={data.text} />)}
    </DetailPanel>
  );
}
