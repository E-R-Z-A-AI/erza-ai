import { Settings } from 'lucide-react';
import type { BrowserSessionsResponse } from '../../../../contracts/browser.ts';
import { useResource } from '../../shared/useResource.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { listPath } from './api.ts';

const ASKS_FOR_BROWSER = /browser|متصفح/i;
const TEXT = 'The ERZA browser is off, so the agent can only read pages, not drive a browser. Turn it on in Settings → Approvals and security (ACC_BROWSER_ENABLED).';

// A hint only: shown while the agent browser is off and the words ask for one.
export function BrowserOffHint({ text, projectId, quiet, onGo }: { text: string; projectId?: string; quiet?: boolean; onGo?: (view: string) => void }) {
  const list = useResource<BrowserSessionsResponse>(projectId ? listPath(projectId) : '/api/browser/sessions');
  if (list.data?.enabled !== false || !ASKS_FOR_BROWSER.test(text)) return null;
  if (quiet) return <p role="status" className="m-0 text-meta text-muted">{TEXT} <button type="button" onClick={() => onGo?.('settings')} className="underline">Open Settings</button></p>;
  return <Notice tone="warn" title="The browser is off" action={<Button icon={Settings} className="self-start" onClick={() => onGo?.('settings')}>Open Settings</Button>}>{TEXT}</Notice>;
}
