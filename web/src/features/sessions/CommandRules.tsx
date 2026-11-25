import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { CommandRule, CommandRulesResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { Button, INPUT, Notice, When, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { viaHeaders } from './via.ts';

// Exact commands, or a fixed start then anything, that this project allows without asking.
export function CommandRules({ projectId, via, onChanged }: { projectId: string; via?: boolean; onChanged?: () => void }) {
  const url = `/api/projects/${projectId}/command-rules`;
  const { data, error: loadError, replace } = useResource<CommandRulesResponse>(url);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Removed rules wait out the Undo before the bridge is told.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const act = async (key: string, run: () => Promise<CommandRulesResponse>) => {
    setBusy(key); setError(null);
    try { replace(await run()); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(null); }
  };
  const add = async (pattern: string) => { if (await act(`add:${pattern}`, () => api(url, { method: 'POST', body: { pattern }, headers: viaHeaders(via) }))) { setDraft(''); onChanged?.(); } };
  const hold = (id: string, on: boolean) => setLeaving((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); return next; });
  const remove = (r: CommandRule) => {
    hold(r.id, true);
    toast({
      title: `Rule removed: ${r.pattern}`, detail: 'Agents will ask again before running it.', undo: () => hold(r.id, false),
      commit: async () => { try { replace(await api<CommandRulesResponse>(`${url}/${r.id}`, { method: 'DELETE', headers: viaHeaders(via) })); onChanged?.(); } finally { hold(r.id, false); } },
    });
  };
  const rules = data?.rules.filter((r) => !leaving.has(r.id)) ?? [];

  return (
    <section aria-label="Command rules" className="space-y-2 border-t border-rule pt-2">
      <h3 className="text-note font-medium">Commands allowed without asking</h3>
      <p className="text-meta text-muted">
        One plain command, exactly as written (<code>npm test</code>), or a start followed by anything (<code>dotnet build …</code>, <code>npm run test:*</code>).
        A rule never covers a command joined to another with &&, ;, | or {'>'}, one ERZA finds dangerous, or one naming a protected place, and never answers for a scheduled run.
      </p>
      {(loadError || error) && <Notice tone="bad" title="That did not work">{error ?? loadError}</Notice>}
      {rules.length > 0 && (
        <ul className="space-y-1">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-2 text-note">
              <code className="min-w-0 flex-1 truncate" title={r.pattern}>{r.pattern}</code>
              <span className="text-meta text-faint">added <When at={r.addedAt} /> · {r.uses === 1 ? 'used once' : `used ${r.uses} times`}</span>
              <Button tone="quiet" icon={Trash2} aria-label={`Remove the rule ${r.pattern}`} className="px-2" onClick={() => remove(r)} />
            </li>
          ))}
        </ul>
      )}
      {data && data.suggestions.length > 0 && (
        <div className="space-y-1">
          <div className="text-meta text-muted">You keep allowing these here:</div>
          <ul className="space-y-1">
            {data.suggestions.map((s) => (
              <li key={s.pattern} className="flex flex-wrap items-center gap-2 text-note">
                <code className="min-w-0 flex-1 truncate" title={s.pattern}>{s.pattern}</code>
                <span className="text-meta text-faint">{s.times} times in {s.sessions} conversations</span>
                <Button busy={busy === `add:${s.pattern}`} onClick={() => void add(s.pattern)}>Allow always</Button>
                <Button tone="quiet" busy={busy === `no:${s.pattern}`} onClick={() => void act(`no:${s.pattern}`, () => api(`/api/projects/${projectId}/command-suggestions/declined`, { method: 'POST', body: { pattern: s.pattern } }))}>Never suggest</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) void add(draft); }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Command to allow without asking" placeholder="npm test" className={cx(INPUT, 'min-w-0 flex-1 font-mono')} />
        <Button type="submit" icon={Plus} busy={busy === `add:${draft}`} disabled={!draft.trim()}>Add rule</Button>
      </form>
    </section>
  );
}
