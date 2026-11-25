import { CheckCircle2, FileUp, Loader2, Play, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MemoryImportPreview, MemoryImportReader, MemoryImportStatus } from '../../../../contracts/api.ts';
import { api, upload } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, Details, Notice, Panel } from '../../shared/ui.tsx';
import { IMPORT_NAME, PROPOSED_ID } from './model.ts';

const readerLine = (r: MemoryImportReader) => (r.by === 'rules'
  ? <>Read by ERZA's own rules on this computer, since no chat model is available to it. Nothing leaves this computer.</>
  : r.cloud ? <>Read by the chat model <Bidi>{r.model}</Bidi>, which is not on this computer: your own messages, with secrets removed, are sent to it.</>
    : <>Read by your local model <Bidi>{r.model}</Bidi> on this computer. Nothing leaves it.</>);

const span = (p: MemoryImportPreview) => (p.from && p.to ? (p.from === p.to ? `, ${p.from}` : `, ${p.from}–${p.to}`) : '');

// Pick a ChatGPT or Claude export, see who will read it, then watch the background job; the file is never kept.
export function ImportPanel({ onFinished }: { onFinished: () => Promise<void> | void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<MemoryImportPreview | null>(null);
  const [job, setJob] = useState<MemoryImportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const running = job?.state === 'running';

  useEffect(() => { api<MemoryImportStatus>('/api/memory/import').then((s) => { if (s.state === 'running') setJob(s); }).catch(() => {}); }, []);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      api<MemoryImportStatus>('/api/memory/import').then((s) => { setError(null); setJob(s); if (s.state !== 'running') void onFinished(); }).catch((e: Error) => setError(e.message));
    }, settings.operationPollMs);
    return () => clearInterval(timer);
  }, [running, onFinished]);

  const guard = async (run: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await run(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const choose = (f: File | undefined) => {
    setFile(f ?? null); setPreview(null); setJob(null);
    if (f) void guard(async () => setPreview(await upload<MemoryImportPreview>('/api/memory/import/preview', f)));
  };
  const start = () => file && guard(async () => { setJob(await upload<MemoryImportStatus>('/api/memory/import', file)); setPreview(null); });
  const cancel = () => guard(async () => setJob(await api<MemoryImportStatus>('/api/memory/import', { method: 'DELETE' })));
  const review = () => { const el = document.getElementById(PROPOSED_ID); el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); el?.focus(); };
  const reset = () => { setJob(null); setFile(null); if (input.current) input.current.value = ''; };

  return (
    <Panel label="Import from ChatGPT or Claude" title="Import from ChatGPT or Claude">
      <div className="space-y-3 p-4">
        <p className="text-body text-muted">Bring your history with you. ERZA reads only what you wrote and proposes memories for you to review. The file is not kept.</p>
        {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
        {!job && (
          <div className="space-y-2">
            <input ref={input} type="file" accept=".zip,.json,application/zip,application/json" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => choose(e.target.files?.[0])} />
            <Button icon={FileUp} busy={busy && !preview} onClick={() => input.current?.click()}>{file ? 'Choose another file' : 'Choose export file'}</Button>
            {file && <Bidi as="p" className="text-meta text-faint break-all">{file.name}</Bidi>}
          </div>
        )}
        {preview && !job && (
          <div className="space-y-3">
            <p role="status" className="text-body"><strong className="font-medium">{preview.conversations.toLocaleString()} conversations from {IMPORT_NAME[preview.source]}{span(preview)}.</strong>{' '}
              {preview.reading < preview.conversations ? `The newest ${preview.reading.toLocaleString()} will be read. ` : ''}{readerLine(preview.reader)}</p>
            {preview.room <= 0
              ? <Notice tone="warn" title="Review what is waiting first">The list of things to remember is full. Remember some or answer Not this, then come back.</Notice>
              : <p className="text-meta text-muted">Adds at most {preview.room} proposals; nothing reaches a chat until you remember it.</p>}
            <Button tone="primary" icon={Play} busy={busy} disabled={preview.room <= 0} onClick={() => void start()}>Start reading</Button>
          </div>
        )}
        {job && (
          <div className="space-y-2" role="status">
            {running && <p className="flex items-center gap-2 text-body"><Loader2 aria-hidden className="size-4 animate-spin" />Reading conversation {Math.min(job.read + 1, job.total).toLocaleString()} of {job.total.toLocaleString()}. Found {job.found} so far.</p>}
            {running && <progress className="h-1.5 w-full" max={job.total} value={job.read} aria-label="Conversations read" />}
            {job.state === 'done' && <p className="flex items-center gap-2 text-body"><CheckCircle2 aria-hidden className="size-4 text-ok" />{job.found ? `Found ${job.found} ${job.found === 1 ? 'thing' : 'things'} worth remembering.` : 'Nothing worth remembering was found.'}</p>}
            {job.state === 'cancelled' && <p className="text-body">Stopped after {job.read.toLocaleString()} of {job.total.toLocaleString()} conversations. {job.found} found are waiting for review.</p>}
            {job.state === 'failed' && <Notice tone="bad" title="The import stopped">{job.error}</Notice>}
            <div className="flex flex-wrap gap-2">
              {running && <Button icon={Square} busy={busy} onClick={() => void cancel()}>Cancel</Button>}
              {!running && job.found > 0 && <Button tone="primary" onClick={review}>Review them</Button>}
              {!running && <Button tone="quiet" onClick={reset}>Import another</Button>}
            </div>
          </div>
        )}
        <Details label="Where to get the export">
          <p className="text-note text-muted">ChatGPT: Settings, Data controls, Export data. You are emailed a .zip.</p>
          <p className="text-note text-muted">Claude: Settings, Privacy, Export data. You are emailed a .zip.</p>
        </Details>
      </div>
    </Panel>
  );
}
