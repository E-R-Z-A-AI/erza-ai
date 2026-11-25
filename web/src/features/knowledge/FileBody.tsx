import type { FileResponse } from '../../../../contracts/api.ts';
import { Notice } from '../../shared/ui.tsx';

export function FileBody({ file, error }: { file: FileResponse | null; error: string | null }) {
  return (
    <>
      {error && <Notice tone="bad" title="Could not open the file">{error}</Notice>}
      {file?.redacted ? <Notice tone="warn" title={`${file.redacted} value${file.redacted === 1 ? '' : 's'} hidden`}>They look like credentials. The file on disk is unchanged.</Notice> : null}
      {!file && !error && <div className="text-meta text-muted" role="status">Opening…</div>}
      {file && <pre tabIndex={0} dir="auto" aria-label="Preview" className="bidi max-h-[65vh] overflow-auto rounded-box border border-rule bg-sunk px-3 py-2 text-note leading-relaxed whitespace-pre-wrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">{file.text || 'This file is empty.'}</pre>}
    </>
  );
}
