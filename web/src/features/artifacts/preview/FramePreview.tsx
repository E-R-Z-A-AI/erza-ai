import { useEffect, useState } from 'react';
import type { Artifact, PreviewTicketResponse } from '../../../../../contracts/api.ts';
import { api } from '../../../shared/api.ts';
import { Notice } from '../../../shared/ui.tsx';
import type { PreviewKind } from './kinds.ts';

type Loaded = { url: string } | { error: string } | null;

// Images, HTML pages and PDFs, shown by the browser from a short-lived address. A page runs in a frame with an origin
// of its own and no scripts: it cannot reach this app, its data or the network.
export function FramePreview({ projectId, artifact, kind }: { projectId: string; artifact: Artifact; kind: PreviewKind }) {
  const [loaded, setLoaded] = useState<Loaded>(null);
  useEffect(() => {
    let live = true;
    setLoaded(null);
    api<PreviewTicketResponse>(`/api/projects/${projectId}/artifact/preview`, { method: 'POST', body: { path: artifact.path } })
      .then((r) => { if (live) setLoaded({ url: r.url }); }, (e: Error) => { if (live) setLoaded({ error: e.message }); });
    return () => { live = false; };
  }, [projectId, artifact.path, artifact.modifiedAt]);

  if (!loaded) return <div role="status" className="grid min-h-60 place-items-center text-body text-muted">Opening…</div>;
  if ('error' in loaded) return <div className="p-4"><Notice tone="warn" title="Not shown">{loaded.error}</Notice></div>;
  if (kind === 'image') {
    return (
      <div className="checker grid min-h-60 place-items-center p-6">
        <img src={loaded.url} alt={`Image ${artifact.path}`} className="max-h-[70vh] max-w-full object-contain" />
      </div>
    );
  }
  return (
    <div className="space-y-2 p-3">
      <iframe src={loaded.url} title={`${kind === 'pdf' ? 'PDF' : 'Page'} ${artifact.path}`} sandbox={kind === 'html' ? '' : undefined}
        className="h-[70vh] w-full rounded-box border border-rule bg-white" />
      {kind === 'html' && <p className="text-meta text-muted">Shown without its scripts, links to other files, or anything from the web. A script here could send the page's contents away by moving the frame to another address, which no sandbox prevents, so scripts are never run. Show it in its folder to open it in a browser.</p>}
    </div>
  );
}
