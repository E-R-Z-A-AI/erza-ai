import { useState } from 'react';
import { describeRule, TASK_KINDS, WORK_SIZES, type AgentChoicesResponse, type MyRule, type PersonasResponse, type PolicyPatch, type RuleNames, type TaskKind, type WorkSize } from '../../../../contracts/api.ts';
import { Bidi, Button, INPUT, Notice, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { Instructions } from './Instructions.tsx';

const SELECT = 'rounded-md border border-rule bg-bubble px-2 py-1 text-body text-ink';
type Act = keyof MyRule['then'];
const words = (raw: string) => raw.split(',').map((w) => w.trim()).filter(Boolean);

export type RulesChange = Pick<PolicyPatch, 'myRules' | 'instructions'>;

// The person's own rules: when a kind, size, domain or words match, use a tier, an agent or a persona; and the words they come from.
export function MyRules({ rules, instructions, tiers, projectId, onSave }: { rules: MyRule[]; instructions: string; tiers: string[]; projectId?: string; onSave: (change: RulesChange) => Promise<void> }) {
  const choices = useResource<AgentChoicesResponse>('/api/agents/choices');
  const personas = useResource<PersonasResponse>(projectId ? `/api/personas?project=${encodeURIComponent(projectId)}` : '/api/personas');
  const agents = (choices.data?.choices ?? []).filter((c) => c.profile.available && c.profile.model).map((c) => ({ id: c.profile.id, label: c.profile.label }));
  const people = (personas.data?.personas ?? []).map((p) => ({ id: p.id, label: p.name }));
  const names: RuleNames = { agent: (id) => agents.find((a) => a.id === id)?.label ?? id, persona: (id) => people.find((p) => p.id === id)?.label ?? id };
  const [kind, setKind] = useState('');
  const [size, setSize] = useState('');
  const [domain, setDomain] = useState('');
  const [said, setSaid] = useState('');
  const [act, setAct] = useState<Act>('tier');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const options = act === 'tier' ? tiers.map((t) => ({ id: t, label: t })) : act === 'agent' ? agents : people;
  const when: MyRule['when'] = {};
  if (kind) when.kinds = [kind as TaskKind];
  if (size) when.sizes = [size as WorkSize];
  if (words(domain).length) when.domain = words(domain);
  if (words(said).length) when.words = words(said);
  const ready = Object.keys(when).length > 0 && value !== '';
  const save = async (next: MyRule[]) => { setError(null); try { await onSave({ myRules: next }); return true; } catch (e) { setError((e as Error).message); return false; } };
  const add = async () => {
    const then = { [act]: value } as MyRule['then'];
    if (await save([...rules, { id: crypto.randomUUID(), text: describeRule({ when, then }, names), when, then }])) { setKind(''); setSize(''); setDomain(''); setSaid(''); setValue(''); }
  };
  return (
    <Panel label="My rules" title="My rules">
      <p className="border-b border-rule px-4 py-2.5 text-body text-muted">
        When work matches, use a tier, an agent or a persona. The first matching rule of each kind is used and named in Why. A rule never goes below the floor or the shipped rules; a persona rule starts the chat as that persona, with a way back to an agent.
      </p>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {rules.length > 0 && (
        <ul className="divide-y divide-rule border-b border-rule">
          {rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-body">
              <Bidi className="min-w-0 break-words text-ink">{r.text}{r.from === 'instructions' && <span className="text-meta text-muted"> · from your words</span>}</Bidi>
              <Button tone="quiet" aria-label={`Remove ${r.text}`} onClick={() => void save(rules.filter((x) => x.id !== r.id))}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-2 px-4 py-2.5 sm:grid-cols-2">
        <label className="flex flex-col gap-0.5 text-meta text-muted">Kind of work
          <select aria-label="Rule kind" value={kind} onChange={(e) => setKind(e.target.value)} className={SELECT}>
            <option value="">any</option>
            {TASK_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-meta text-muted">Size
          <select aria-label="Rule size" value={size} onChange={(e) => setSize(e.target.value)} className={SELECT}>
            <option value="">any</option>
            {WORK_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-meta text-muted">Domain
          <input aria-label="Rule domain" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="code" className={INPUT} />
        </label>
        <label className="flex flex-col gap-0.5 text-meta text-muted">Words in the request
          <input aria-label="Rule words" value={said} onChange={(e) => setSaid(e.target.value)} placeholder="migration, invoice" className={INPUT} />
        </label>
        <label className="flex flex-col gap-0.5 text-meta text-muted">Then use
          <select aria-label="Rule action" value={act} onChange={(e) => { setAct(e.target.value as Act); setValue(''); }} className={SELECT}>
            <option value="tier">a tier</option>
            <option value="agent">an agent</option>
            <option value="persona">a persona</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-meta text-muted">Which
          <select aria-label="Rule value" value={value} onChange={(e) => setValue(e.target.value)} className={SELECT}>
            <option value="">choose</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
        <Button disabled={!ready} onClick={() => void add()}>Add rule</Button>
        {ready && <span className="min-w-0 break-words text-meta text-muted">{describeRule({ when, then: { [act]: value } }, names)}</span>}
      </div>
      <Instructions saved={instructions} {...(projectId ? { projectId } : {})}
        onConfirm={(text, made) => onSave({ instructions: text, myRules: [...rules.filter((r) => r.from !== 'instructions'), ...made] })} />
    </Panel>
  );
}
