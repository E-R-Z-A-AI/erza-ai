import type { ReactNode, Ref } from 'react';
import type { Artifact, ArtifactChangeResponse, FileResponse } from '../../../../contracts/api.ts';
import { bytes } from '../../shared/format.ts';
import { Details, Notice, Skeleton } from '../../shared/ui.tsx';
import { ChangeView } from './preview/ChangeView.tsx';
import { FramePreview } from './preview/FramePreview.tsx';
import { JsonTree } from './preview/JsonTree.tsx';
import { isFramed, type PreviewKind, type ReaderMode } from './preview/kinds.ts';
import { MarkdownPreview } from './preview/MarkdownPreview.tsx';
import { SourceView } from './preview/SourceView.tsx';
import { TablePreview } from './preview/TablePreview.tsx';

export interface TextState { file: FileResponse | null; error: string | null }

export function ReaderBody({ projectId, artifact: a, kind, mode, text, change, changeError, content, changeAction, onRetry }: {
  projectId: string; artifact: Artifact; kind: PreviewKind; mode: ReaderMode; text: TextState;
  change: ArtifactChangeResponse | null; changeError: string | null; content: Ref<HTMLElement>; changeAction?: ReactNode; onRetry: { text: () => void; change: () => void };
}) {
  if (mode === 'changes') return <ChangeView change={change} error={changeError} action={changeAction} onRetry={onRetry.change} />;
  if (mode === 'rendered' && isFramed(kind)) return <FramePreview projectId={projectId} artifact={a} kind={kind} />;
  if (kind === 'none') {
    return (
      <div className="p-5">
        <p className="rounded-box border border-dashed border-rule-strong px-4 py-3 text-body text-muted">
          Not a kind of file this page shows ({a.type === 'file' ? 'no extension' : `.${a.type}`}, {bytes(a.bytes)}). Show it in its folder to open it with the program you choose.
        </p>
      </div>
    );
  }
  if (text.error) return <div className="p-4"><Notice tone="warn" title="Could not open the file" onRetry={onRetry.text}>{text.error}</Notice></div>;
  if (!text.file) return <div className="p-4"><Skeleton shape="rows" label="Opening…" /></div>;
  const body = text.file.text;
  const notes = (
    <>
      {text.file.truncated && (
        <div className="px-4 pt-3">
          <Notice tone="neutral" title="Only the start of this file is shown">
            It is longer than the preview limit; comments on the part not shown cannot be found again here.
            <Details className="mt-2 border-0 pt-0">
              <p className="text-meta text-muted">Raise the preview limit in Settings › Advanced.<code className="block">Setting: ACC_FILE_LIMIT_CHARS</code></p>
            </Details>
          </Notice>
        </div>
      )}
      {text.file.redacted ? <div className="px-4 pt-3"><Notice tone="warn" title={`${text.file.redacted} value${text.file.redacted === 1 ? '' : 's'} hidden`}>They look like credentials. The file on disk is unchanged.</Notice></div> : null}
    </>
  );
  if (!body) return <>{notes}<p className="p-5 text-body text-muted">This file is empty.</p></>;
  if (mode === 'source') return <>{notes}<SourceView ref={content as Ref<HTMLPreElement>} text={body} /></>;
  if (kind === 'markdown') return <>{notes}<MarkdownPreview ref={content as Ref<HTMLDivElement>} text={body} /></>;
  if (kind === 'table') return <>{notes}<TablePreview text={body} tab={a.type.toLowerCase() === 'tsv'} /></>;
  if (kind === 'json') return <>{notes}<JsonTree text={body} /></>;
  return <>{notes}<SourceView ref={content as Ref<HTMLPreElement>} text={body} /></>;
}
