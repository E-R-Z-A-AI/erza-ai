import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ImportPreview, Mapping, MappingsResponse } from '../../../../../contracts/exchange.ts';
import { Button, INPUT, Notice, cx } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { exchangeApi, formatOfFile, mappingsPath } from './exchangeApi.ts';
import { MappingEditor } from './MappingEditor.tsx';
import { PreviewReport } from './PreviewReport.tsx';

interface Loaded { name: string; text: string; format: 'csv' | 'json' }

// Pick a file, read the preview, adjust the mapping if the file is a table, then create. Until the last click nothing is a card.
export function ImportFlow({ projectId, made }: { projectId: string; made: () => Promise<unknown> }) {
  const input = useRef<HTMLInputElement>(null);
  const saved = useResource<MappingsResponse>(mappingsPath(projectId));
  const [file, setFile] = useState<Loaded | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [update, setUpdate] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Shown in the flow: notices stay hidden while this dialog is open.
  const [said, setSaid] = useState<{ title: string; detail?: string } | null>(null);

  const run = async (loaded: Loaded, using?: Mapping) => {
    setBusy(true); setError(null);
    try {
      const p = await exchangeApi.preview(projectId, { format: loaded.format, text: loaded.text, ...(using ? { mapping: using } : {}) });
      setPreview(p); setMapping(p.mapping); setUpdate(new Set(p.duplicates.filter((d) => d.diff.length).map((d) => d.externalId)));
    } catch (e) { setPreview(null); setError((e as Error).message); } finally { setBusy(false); }
  };

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setPreview(null); setMapping(null); setError(null); setSaid(null);
    try {
      const loaded = { name: f.name, text: await f.text(), format: formatOfFile(f.name) };
      setFile(loaded);
      await run(loaded);
    } catch (e) { setError((e as Error).message); }
  };

  const confirm = async () => {
    if (!preview) return;
    setBusy(true); setError(null);
    try {
      const r = await exchangeApi.confirm(projectId, preview.id, [...update]);
      const made_ = r.created + r.epics;
      setSaid({ title: `Imported ${made_} ${made_ === 1 ? 'card' : 'cards'}`, ...(r.updated ? { detail: `${r.updated} updated.` } : {}) });
      setPreview(null); setFile(null); setMapping(null);
      await made();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const save = async () => {
    if (!mapping || !name.trim()) return;
    try { await exchangeApi.saveMapping(projectId, { ...mapping, name: name.trim() }); setSaid({ title: 'Mapping saved' }); await saved.reload(); } catch (e) { setError((e as Error).message); }
  };

  const useSaved = (n: string) => { const m = saved.data?.mappings.find((x) => x.name === n); if (m && file) { setName(m.name); void run(file, m); } };

  return (
    <div className="space-y-3">
      <p className="text-note text-muted">Read a CSV or a work file from ERZA. You see what would be created first; nothing is added until you confirm. Closed items arrive in Review, and imported text is kept as plain text.</p>
      <input ref={input} type="file" accept=".csv,.json,text/csv,application/json" className="sr-only" aria-label="Choose a file to import" tabIndex={-1} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
      <Button icon={Upload} busy={busy && !preview} onClick={() => input.current?.click()}>{file ? 'Choose another file' : 'Choose a file'}</Button>
      {file && <span className="ms-2 text-note text-muted [overflow-wrap:anywhere]">{file.name}</span>}
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      {said && <Notice tone="ok" title={said.title}>{said.detail}</Notice>}
      {preview && mapping && (
        <div className="space-y-4">
          <PreviewReport preview={preview} update={update} onUpdate={setUpdate} />
          {file?.format === 'csv' && (
            <details className="rounded-[14px] border border-rule p-3" open={preview.unmappedStatus.length > 0}>
              <summary className="cursor-pointer text-body font-medium text-ink">Columns and statuses</summary>
              <div className="mt-3 space-y-3">
                {(saved.data?.mappings.length ?? 0) > 0 && (
                  <label className="flex max-w-xs flex-col gap-1 text-label font-medium text-faint">Use a saved mapping
                    <select value="" onChange={(e) => useSaved(e.target.value)} className="h-9 w-full rounded-[14px] border border-field bg-bubble px-2.5 text-body text-ink">
                      <option value="">Choose one</option>
                      {saved.data?.mappings.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
                    </select>
                  </label>
                )}
                <MappingEditor columns={preview.columns} unmapped={preview.unmappedStatus} mapping={mapping} onChange={setMapping} />
                <div className="flex flex-wrap items-end gap-2">
                  <Button busy={busy} onClick={() => file && void run(file, mapping)}>Update the preview</Button>
                  <label className="flex min-w-0 basis-full flex-col gap-1 text-label font-medium text-faint sm:basis-64">Save this mapping as
                    <input value={name} dir="auto" onChange={(e) => setName(e.target.value)} placeholder="A name you will recognise" className={cx(INPUT, 'bidi')} />
                  </label>
                  <Button tone="quiet" disabled={!name.trim()} onClick={() => void save()}>Save mapping</Button>
                </div>
              </div>
            </details>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button tone="primary" busy={busy} disabled={preview.accepted === 0 && update.size === 0} onClick={() => void confirm()}>
              {preview.accepted ? `Create ${preview.accepted} ${preview.accepted === 1 ? 'card' : 'cards'}` : 'Update the ticked cards'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
