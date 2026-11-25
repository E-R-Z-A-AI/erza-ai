import { ArrowLeft, Save } from 'lucide-react';
import { useState } from 'react';
import type { AgentProfile, PersonaListItem, PersonaPlacement, ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { Combobox } from '../../shared/Combobox.tsx';
import { settings } from '../../shared/settings.ts';
import { Button, INPUT, Notice, Panel } from '../../shared/ui.tsx';
import { agentOptions } from '../agents/index.ts';
import { PersonaRouting } from '../routing/index.ts';
import { LimitsFields } from './LimitsFields.tsx';
import { MemoryFields } from './MemoryFields.tsx';
import { PersonaPlacementSection } from './PersonaPlacementSection.tsx';
import { PersonalityFields } from './PersonalityFields.tsx';
import { sameDraft, type Draft } from './personaDraft.ts';
import { SkillsPicker } from './SkillsPicker.tsx';
import { TestPrompts } from './TestPrompts.tsx';
import { TryItPanel } from './TryItPanel.tsx';

const part = (n: number, title: string) => `${n}. ${title}`;

interface Placing { placement: PersonaPlacement; projects: ProjectListItem[]; project: ProjectListItem | null; onChanged: () => void }

export function PersonaEditor({ initial, id, profiles, personas, placing, onSaved, onCancel }: { initial: Draft; id: string | null; profiles: AgentProfile[]; personas: PersonaListItem[]; placing?: Placing; onSaved: () => void; onCancel: () => void }) {
  const [d, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = !sameDraft(d, initial);
  const identity = (patch: Partial<Draft['identity']>) => setDraft({ ...d, identity: { ...d.identity, ...patch } });

  const save = async () => {
    setBusy(true); setError(null);
    try {
      await api(id ? `/api/personas/${id}` : '/api/personas', { method: id ? 'PUT' : 'POST', body: { ...d, instructionsFile: d.instructionsFile?.trim() || null } });
      toast({ tone: 'ok', title: id ? 'Persona saved' : 'Persona created', detail: d.identity.name.trim() });
      onSaved();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <Button tone="quiet" icon={ArrowLeft} onClick={onCancel} className="-ms-2 rtl:[&>svg]:-scale-x-100">All personas</Button>
      <Panel label="Persona" title={id ? `Edit ${initial.identity.name}` : 'New persona'}>
        <form className="space-y-6 p-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
          <section aria-label="Identity" className="space-y-3">
            <h3 className="text-item font-semibold text-ink">{part(1, 'Identity')}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-label font-medium text-faint">Name
                <input className={`bidi ${INPUT}`} dir="auto" value={d.identity.name} onChange={(e) => identity({ name: e.target.value })} placeholder="Reviewer" required />
              </label>
              <div className="flex flex-col gap-1 text-label font-medium text-faint">Runs on
                <Combobox label="Agent" value={d.profileId} onChange={(profileId) => setDraft({ ...d, profileId })} placeholder="Find an agent…"
                  options={agentOptions(profiles)} buttonClassName="border-rule-strong bg-paper text-ink" />
              </div>
              <label className="flex flex-col gap-1 text-label font-medium text-faint">Symbol (optional)
                <input className={INPUT} value={d.identity.symbol ?? ''} maxLength={settings.personaItemChars} onChange={(e) => identity({ symbol: e.target.value || null })} placeholder="A letter or an emoji" />
              </label>
              <label className="flex flex-col gap-1 text-label font-medium text-faint">What it is for
                <input className={`bidi ${INPUT}`} dir="auto" value={d.identity.purpose} onChange={(e) => identity({ purpose: e.target.value })} placeholder="Reviews changes and says what must change" />
              </label>
            </div>
          </section>
          <section aria-label="Personality" className="space-y-3">
            <h3 className="text-item font-semibold text-ink">{part(2, 'Personality')}</h3>
            <PersonalityFields draft={d} onChange={setDraft} />
          </section>
          <section aria-label="Skills and tools" className="space-y-3">
            <h3 className="text-item font-semibold text-ink">{part(3, 'Skills and tools')}</h3>
            <SkillsPicker draft={d} onChange={setDraft} />
          </section>
          <section aria-label="Knowledge and memory" className="space-y-2">
            <h3 className="text-item font-semibold text-ink">{part(4, 'Knowledge and memory')}</h3>
            <p className="max-w-[72ch] text-note text-muted">It reads what the project's knowledge holds.</p>
            <MemoryFields draft={d} id={id} onChange={setDraft} />
          </section>
          <section aria-label="Limits" className="space-y-3">
            <h3 className="text-item font-semibold text-ink">{part(5, 'Limits')}</h3>
            <LimitsFields draft={d} id={id} personas={personas} onChange={setDraft} />
          </section>
          <Button type="submit" tone="primary" icon={Save} busy={busy}>Save persona</Button>
        </form>
        {id && placing && <div className="space-y-6 border-t border-rule p-4"><PersonaPlacementSection personaId={id} profiles={profiles} {...placing} /></div>}
      </Panel>
      {id && <PersonaRouting personaId={id} />}
      <TryItPanel draft={d} personaId={id} projectId={placing?.project?.id ?? null} />
      {id ? <TestPrompts personaId={id} draft={d} dirty={dirty} /> : <p className="text-note text-muted">Save the persona first to keep test prompts for it.</p>}
    </div>
  );
}
