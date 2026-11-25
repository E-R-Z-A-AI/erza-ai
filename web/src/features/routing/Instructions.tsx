import { useState } from 'react';
import type { MyRule, RoutingCompileResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button, Notice } from '../../shared/ui.tsx';

// "Tell Auto how to choose": the words become rules once, when saved, after the person has seen and confirmed them.
export function Instructions({ saved, projectId, onConfirm }: { saved: string; projectId?: string; onConfirm: (text: string, rules: MyRule[]) => Promise<void> }) {
  const [text, setText] = useState(saved);
  const [preview, setPreview] = useState<RoutingCompileResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const compile = async () => {
    setBusy(true); setError(null); setPreview(null);
    try { setPreview(await api<RoutingCompileResponse>('/api/routing/instructions/compile', { method: 'POST', body: { text, ...(projectId ? { projectId } : {}) } })); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!preview) return;
    setBusy(true); setError(null);
    try { await onConfirm(text, preview.rules); setPreview(null); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 border-t border-rule px-4 py-3">
      <label className="flex flex-col gap-1 text-meta text-muted">
        Tell Auto how to choose, in your own words
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3}
          placeholder="Reviews of code go to the strongest model. Plain questions can use a light one."
          className="w-full rounded-[14px] border border-field bg-paper px-3 py-2 text-body text-ink placeholder:text-faint" />
      </label>
      <p className="text-meta text-muted">The chat model turns this into rules when you save; you see them first. Each request is then decided by the rules alone.</p>
      <Button busy={busy} disabled={!text.trim()} onClick={() => void compile()}>Turn into rules</Button>
      {error && <Notice tone="bad" title="Not done">{error}</Notice>}
      {preview && (
        <div className="space-y-2 rounded-box border border-rule p-3">
          <p className="text-body text-ink">{preview.rules.length ? 'These rules would replace the ones made from your words before:' : 'No rule could be made from this.'}</p>
          <ul className="ms-4 list-disc text-body">{preview.rules.map((r) => <li key={r.id}><Bidi className="break-words">{r.text}</Bidi></li>)}</ul>
          {preview.dropped.length > 0 && <p className="text-meta text-muted">Left out: {preview.dropped.join(' ')}</p>}
          <div className="flex flex-wrap gap-2">
            <Button busy={busy} onClick={() => void confirm()}>Use these rules</Button>
            <Button tone="quiet" onClick={() => setPreview(null)}>Discard</Button>
          </div>
        </div>
      )}
    </div>
  );
}
