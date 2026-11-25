import { Check, ClipboardCopy, Copy, FolderOpen, MessageSquarePlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { toastError } from '../../shared/toast.tsx';
import { Button } from '../../shared/ui.tsx';
import { attachSources } from '../knowledge/index.ts';

function useCopied(): [string | null, (what: string, text: string) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), settings.copiedMs);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = (what: string, text: string) => { navigator.clipboard.writeText(text).then(() => setCopied(what), (e: unknown) => toastError('Not copied', e)); };
  return [copied, copy];
}

const Q = 'px-2.5!';

// What can be done with the file where it lives. Opening it with its default program is not offered: for a script
// or a shortcut that program would run it.
export function FileActions({ projectId, projectPath, path, text, onGo }: {
  projectId: string; projectPath: string; path: string; text: string | null; onGo: (view: string, projectId?: string | null) => void;
}) {
  const [copied, copy] = useCopied();
  const sep = projectPath.includes('\\') ? '\\' : '/';
  const full = `${projectPath}${sep}${path.replaceAll('/', sep)}`;
  const reveal = () => api(`/api/projects/${projectId}/artifact/reveal`, { method: 'POST', body: { path } }).catch((e: unknown) => toastError('Could not show it in its folder', e));
  return (
    <div role="toolbar" aria-label="File actions" className="flex flex-wrap gap-1">
      <Button tone="quiet" icon={FolderOpen} className={Q} onClick={() => void reveal()} title={full}>Show in folder</Button>
      <Button tone="quiet" icon={copied === 'path' ? Check : Copy} className={Q} onClick={() => copy('path', full)}>{copied === 'path' ? 'Path copied' : 'Copy path'}</Button>
      {text !== null && <Button tone="quiet" icon={copied === 'text' ? Check : ClipboardCopy} className={Q} onClick={() => copy('text', text)}>{copied === 'text' ? 'Text copied' : 'Copy text'}</Button>}
      <Button tone="quiet" icon={MessageSquarePlus} className={Q} onClick={() => attachSources(projectId, [{ path }], onGo)}>Ask about this</Button>
    </div>
  );
}
