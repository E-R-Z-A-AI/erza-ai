import { Download } from 'lucide-react';
import type { FileRef } from '../../../../contracts/files.ts';
import { Bidi } from '../../shared/ui.tsx';

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);

export function Downloads({ files }: { files: FileRef[] }) {
  if (files.length === 0) return null;
  return (
    <section aria-label="Files this browser downloaded" className="space-y-1">
      <p className="text-meta text-muted">Saved to ERZA's files, never opened or run by the browser. Check a file before you open it.</p>
      <ul className="space-y-1">
        {files.map((f) => (
          <li key={f.fileId}>
            <a href={`/api/files/${encodeURIComponent(f.fileId)}`} download={f.name} className="inline-flex min-h-[44px] items-center gap-2 underline">
              <Download aria-hidden className="size-4" /><Bidi>{f.name}</Bidi><span className="text-meta text-muted">{size(f.size)}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
