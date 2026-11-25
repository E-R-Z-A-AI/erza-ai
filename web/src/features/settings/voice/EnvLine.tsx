import { Copy, Lock } from 'lucide-react';
import type { SettingView } from '../../../../../contracts/api.ts';
import { Button } from '../../../shared/ui.tsx';
import { toast } from '../../../shared/toast.tsx';
import { RowFrame } from '../SettingRow.tsx';

// A setting that names a program or a file stays in .env: shown as the line to copy, never editable here.
export function EnvLine({ label, name, setting, note }: { label: string; name: string; setting: SettingView | undefined; note?: string }) {
  const line = `${name}=${setting?.value ?? ''}`;
  const copy = () => { void navigator.clipboard?.writeText(line).then(() => toast({ title: 'Copied', detail: line }), () => toast({ title: 'Could not copy', detail: 'Select the line and copy it.' })); };
  return (
    <RowFrame label={label} about={note}
      facts={<p className="inline-flex items-start gap-1.5 text-meta text-muted"><Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />Set only in .env on this computer.</p>}
      control={(
        <div className="flex min-w-0 items-center gap-1">
          <code className="bidi min-w-0 break-all font-mono text-note text-ink" dir="ltr">{line}</code>
          <Button tone="quiet" icon={Copy} onClick={copy} aria-label={`Copy the ${name} line`}>Copy</Button>
        </div>
      )} />
  );
}
