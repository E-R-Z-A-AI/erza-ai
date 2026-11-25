import { Download, RotateCw } from 'lucide-react';
import type { VersionStatus } from '../../../../contracts/api.ts';
import type { AppRelease } from '../../../../contracts/desktop.ts';
import { Button } from '../../shared/ui.tsx';

const SIGNATURE: Record<AppRelease['signature'], string> = { trusted: '', none: 'not signed: test build', test: 'signed with a test certificate: test build' };

export const releaseLine = (r: AppRelease) => `ERZA ${r.version}${SIGNATURE[r.signature] ? `, ${SIGNATURE[r.signature]}` : ''}`;

// An unsigned build never installs a download itself; it links the installer instead, which opens outside the app.
export function UpdateAction({ v, busy, onUpdate }: { v: VersionStatus; busy: boolean; onUpdate: () => void }) {
  const r = v.release;
  if (r?.newer && r.signature === 'none') {
    return /^https:\/\//.test(r.newer.download)
      ? <a href={r.newer.download} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent px-3.5 text-meta font-medium text-on-live shadow-glow hover:bg-accent-hi"><Download aria-hidden className="size-4" />Download ERZA {r.newer.version}</a>
      : null;
  }
  return <Button tone="primary" icon={RotateCw} busy={busy} disabled={v.dependencies === 'changed'} onClick={onUpdate}>Update and restart</Button>;
}
