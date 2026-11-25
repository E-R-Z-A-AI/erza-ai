import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { WorkflowClient } from '../../../../contracts/workflows.ts';
import { settings } from '../../shared/settings.ts';
import { Button, INPUT, cx } from '../../shared/ui.tsx';
import { TYPES, type WorkflowType } from './types.ts';

export interface NewWorkflowInput { name: string; type: Exclude<WorkflowType, 'system'>; clientName?: string }

// ERZA's own workflows are made by ERZA, so only personal and client are offered here.
const CHOICES = TYPES.filter((t): t is (typeof TYPES)[number] & { value: NewWorkflowInput['type'] } => t.value !== 'system');

export function NewWorkflow({ clients, busy, onCreate }: { clients: WorkflowClient[]; busy: boolean; onCreate: (input: NewWorkflowInput) => void }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<NewWorkflowInput['type']>('personal');
  const [client, setClient] = useState('');
  const typed = client.trim().toLocaleLowerCase();
  const matching = clients.filter((c) => c.name.toLocaleLowerCase() !== typed && c.name.toLocaleLowerCase().includes(typed)).slice(0, settings.clientSuggestions);
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onCreate({ name, type, ...(type === 'client' ? { clientName: client.trim() } : {}) }); }}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex w-full min-w-0 flex-col gap-1 text-label font-medium text-faint sm:w-auto sm:max-w-sm sm:flex-1">New workflow
          <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Release notes" required />
        </label>
        <fieldset className="flex gap-1 rounded-box border border-rule-strong bg-paper p-0.5">
          <legend className="sr-only">Type</legend>
          {CHOICES.map((t) => (
            <label key={t.value} title={t.blurb} className={cx('relative flex h-8 cursor-pointer items-center gap-1.5 rounded-cell px-2.5 text-body text-muted has-checked:bg-live-soft has-checked:text-live has-focus-visible:outline-2 has-focus-visible:outline-(--focus)')}>
              <input type="radio" name="workflow-type" className="absolute inset-0 cursor-pointer opacity-0" checked={type === t.value} onChange={() => setType(t.value)} />
              <t.icon aria-hidden className="size-4" />{t.label}
            </label>
          ))}
        </fieldset>
        {type === 'client' && (
          <label className="flex w-full min-w-0 flex-col gap-1 text-label font-medium text-faint sm:w-64">Client
            <input className={INPUT} value={client} onChange={(e) => setClient(e.target.value)} placeholder={clients.length ? 'Pick one below or type a new name' : 'Type the client name'} required />
            {matching.length > 0 && (
              <span role="group" aria-label="Your clients" className="flex flex-wrap gap-1 font-normal">
                {matching.map((c) => <button key={c.id} type="button" onClick={() => setClient(c.name)} className="h-6 rounded-full border border-rule-strong bg-paper px-2 text-note text-ink hover:border-live hover:text-live">{c.name}</button>)}
              </span>
            )}
          </label>
        )}
        <Button type="submit" tone="primary" icon={Plus} busy={busy}>Create</Button>
      </div>
      <p className="text-note text-muted">{CHOICES.find((t) => t.value === type)!.blurb}</p>
    </form>
  );
}
