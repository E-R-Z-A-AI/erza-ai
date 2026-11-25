import { FileUp } from 'lucide-react';
import { useState } from 'react';
import type { ServiceImportPreview } from '../../../../contracts/connections.ts';
import { api } from '../../shared/api.ts';
import { Button, Details, INPUT, Notice, TEXTAREA } from '../../shared/ui.tsx';

export function ImportService({ onSaved }: { onSaved: (id: string) => Promise<void> }) {
  const [url, setUrl] = useState('');
  const [spec, setSpec] = useState('');
  const [preview, setPreview] = useState<ServiceImportPreview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const run = async (what: 'preview' | 'save') => {
    setBusy(what); setFailure(null);
    try {
      if (what === 'preview') setPreview(await api<ServiceImportPreview>('/api/connections/import', { method: 'POST', body: url.trim() ? { url: url.trim() } : { spec } }));
      else { await api('/api/connections/services', { method: 'POST', body: { service: preview!.service } }); const id = preview!.service.id; setPreview(null); setUrl(''); setSpec(''); await onSaved(id); }
    } catch (e) { setFailure((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <Details label="Import a service from an OpenAPI description">
      <p className="text-note text-muted">Paste an OpenAPI 3 description (JSON or YAML) or a Postman collection, or give its address. ERZA builds a service from its operations and security scheme and shows it here to review before anything is saved.</p>
      {failure && <Notice tone="bad" title="Could not import">{failure}</Notice>}
      <label className="block text-meta font-medium text-faint">Address of the description<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.example.com/openapi.json" spellCheck={false} className={`mt-0.5 font-mono ${INPUT}`} /></label>
      <label className="block text-meta font-medium text-faint">Or paste it<textarea value={spec} onChange={(e) => setSpec(e.target.value)} rows={4} spellCheck={false} className={`mt-0.5 font-mono ${TEXTAREA}`} /></label>
      <Button icon={FileUp} busy={busy === 'preview'} disabled={!url.trim() && !spec.trim()} onClick={() => void run('preview')}>Preview the service</Button>
      {preview && (
        <section aria-label="Imported service preview" className="space-y-2 rounded-box border border-rule p-3">
          <h3 className="text-body font-semibold">{preview.service.name} <span className="font-normal text-faint">{preview.service.actions.length} actions</span></h3>
          <ul className="max-h-48 space-y-0.5 overflow-auto text-note">{preview.service.actions.map((a) => <li key={a.id}>{a.title}{a.risky && <span className="ms-2 text-meta text-warn">Asks first</span>}</li>)}</ul>
          {preview.notes.length > 0 && <ul className="list-disc space-y-0.5 ps-5 text-note text-muted">{preview.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <Button tone="primary" busy={busy === 'save'} onClick={() => void run('save')}>Save this service</Button>
        </section>
      )}
    </Details>
  );
}
