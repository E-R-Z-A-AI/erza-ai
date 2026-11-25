import { Upload } from 'lucide-react';
import { useState } from 'react';
import type { ExternalConversion, ExternalSaveResponse } from '../../../../../contracts/external-import.ts';
import type { WorkflowImportResponse } from '../../../../../contracts/workflows.ts';
import { api, upload } from '../../../shared/api.ts';
import { Button, Dialog, INPUT, Notice } from '../../../shared/ui.tsx';
import { ImportReport } from './ImportReport.tsx';

const isJson = (f: File) => f.name.toLowerCase().endsWith('.json') || f.type === 'application/json';

export function ImportDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (workflowId: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A file from another automation tool is previewed first; the save names the manifest the preview showed.
  const [preview, setPreview] = useState<{ workflow: unknown; report: ExternalConversion } | null>(null);

  const reset = () => { setFile(null); setName(''); setPreview(null); };
  const pick = (f: File | null) => { setFile(f); setPreview(null); setFailure(null); };

  const send = async () => {
    if (!file) return;
    setBusy(true); setFailure(null);
    try {
      const named = name.trim() ? { name: name.trim() } : {};
      if (preview) {
        const r = await api<ExternalSaveResponse>('/api/external-imports', { method: 'POST', body: { workflow: preview.workflow, manifestHash: preview.report.manifestHash, ...named } });
        reset();
        onImported(r.workflow.id);
      } else if (isJson(file)) {
        let workflow: unknown;
        try { workflow = JSON.parse(await file.text()); } catch { throw new Error('This file is not valid JSON.'); }
        setPreview({ workflow, report: await api<ExternalConversion>('/api/external-imports/preview', { method: 'POST', body: { workflow, ...named } }) });
      } else {
        const query = name.trim() ? `?name=${encodeURIComponent(name.trim())}` : '';
        const r = await upload<WorkflowImportResponse>(`/api/workflow-imports${query}`, file);
        reset();
        onImported(r.workflowId);
      }
    } catch (e) { setFailure((e as Error).message); } finally { setBusy(false); }
  };

  const action = preview ? 'Import as a draft' : file && isJson(file) ? 'Check the file' : 'Import as a draft';
  return (
    <Dialog open={open} title="Import a workflow" wide={!!preview} onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button tone="primary" icon={Upload} busy={busy} disabled={!file || (!!preview && !preview.report.manifestHash)} onClick={() => void send()}>{action}</Button></>}>
      <p className="text-body text-ink">Choose a workflow zip that ERZA exported, or a workflow file (.json) exported from another automation tool. It always arrives as a draft: it does not run, and nothing starts it, until you look it over and publish it. Logins never come with it; you connect your own accounts.</p>
      <label className="flex flex-col gap-1 text-label font-medium text-faint">Workflow file
        <input type="file" accept=".zip,application/zip,.json,application/json" className={`${INPUT} h-auto py-1.5`} onChange={(e) => pick(e.target.files?.[0] ?? null)} />
      </label>
      <label className="flex flex-col gap-1 text-label font-medium text-faint">Name (optional)
        <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} placeholder="Imported workflow" />
      </label>
      {preview && <ImportReport report={preview.report} />}
      {failure && <Notice tone="bad" title="Not imported">{failure}</Notice>}
    </Dialog>
  );
}
