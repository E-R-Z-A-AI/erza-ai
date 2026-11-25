import { FileText } from 'lucide-react';
import { useState } from 'react';
import type { FileResponse } from '../../../../contracts/api.ts';
import { Markdown } from '../../shared/Markdown.tsx';
import { Button, Notice, Skeleton } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

function Body({ projectId, path }: { projectId: string; path: string }) {
  const file = useResource<FileResponse>(`/api/projects/${encodeURIComponent(projectId)}/artifact?path=${encodeURIComponent(path)}`);
  if (file.error) return <Notice tone="warn" title="Could not open the file" onRetry={() => void file.reload()}>{file.error}</Notice>;
  if (!file.data) return <Skeleton rows={2} />;
  return (
    <div role="region" aria-label={path} tabIndex={0} className="max-h-72 overflow-auto rounded-box border border-rule bg-sunk p-3">
      {file.data.truncated && <p className="mb-2 text-meta text-muted">Only the start of this file is shown.</p>}
      <Markdown text={file.data.text} className="text-body text-ink" />
    </div>
  );
}

// Read through the same file preview the Artifacts screen uses; the text is shown, never run.
export function KitFile({ projectId, path, label }: { projectId: string; path: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2">
      <Button tone="quiet" icon={FileText} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? `Hide ${label}` : `Open ${label}`}</Button>
      {open && <Body projectId={projectId} path={path} />}
    </div>
  );
}
