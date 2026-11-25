import { LockKeyhole, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ProvidersResponse, ProviderView } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, INPUT, Notice } from '../../shared/ui.tsx';

// The key goes to the server once and never comes back; the field is emptied straight after.
export function ProviderKeyForm({ provider, onChange }: { provider: ProviderView; onChange: (next: ProvidersResponse) => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stored = provider.key.kind === 'stored';
  const path = `/api/providers/${encodeURIComponent(provider.id)}/key`;

  const run = async (label: string, method: string, body?: unknown) => {
    setBusy(label); setError(null);
    try { onChange(await api<ProvidersResponse>(path, { method, body })); setValue(''); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <form className="space-y-2 rounded-box border border-rule bg-sunk p-3" onSubmit={(e) => { e.preventDefault(); void run('store', 'PUT', { value }); }}>
      <label className="flex flex-col gap-1 text-label font-medium text-faint">{stored ? 'Replace the stored key' : 'Store the key on this PC'}
        <input type="password" autoComplete="off" className={`${INPUT} font-mono`} value={value} onChange={(e) => setValue(e.target.value)} placeholder="Paste the key" spellCheck={false} />
      </label>
      <p className="text-note text-muted">
        It is encrypted with Windows for your user account and never shown again. Any program running as you on this PC could still decrypt it, the same as an environment variable.
      </p>
      {error && <Notice tone="bad" title="Not stored">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" icon={LockKeyhole} busy={busy === 'store'} disabled={!value.trim()}>{stored ? 'Replace key' : 'Store key'}</Button>
        {stored && <Button tone="danger" icon={Trash2} busy={busy === 'delete'} onClick={() => void run('delete', 'DELETE')}>Delete stored key</Button>}
      </div>
    </form>
  );
}
