import { FileUp } from 'lucide-react';
import { useRef } from 'react';
import { PERSONA_LANGUAGES, PERSONA_PUSHBACKS, PERSONA_THINKING, PERSONA_TONES, PERSONA_TRAITS, PERSONA_VALUES, type PersonaPersonality } from '../../../../contracts/api.ts';
import { settings } from '../../shared/settings.ts';
import { Button, INPUT } from '../../shared/ui.tsx';
import { PickChips } from './PickChips.tsx';
import { wordsOf, type Draft } from './personaDraft.ts';

const SELECT = 'h-9 w-full rounded-[14px] border border-field bg-paper px-2.5 text-body text-ink';
const LANGUAGE: Record<PersonaPersonality['language'], string> = { auto: "The person's language, English or Arabic", en: 'English', ar: 'Arabic' };

function Choice<T extends string>({ label, ids, value, none, onChange }: { label: string; ids: readonly T[]; value: T | null; none?: string; onChange: (v: T | null) => void }) {
  return (
    <label className="flex flex-col gap-1 text-label font-medium text-faint">{label}
      <select className={SELECT} value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as T | null)}>
        {none !== undefined && <option value="">{none}</option>}
        {ids.map((id) => <option key={id} value={id}>{label === 'Replies in' ? LANGUAGE[id as PersonaPersonality['language']] : wordsOf(id)}</option>)}
      </select>
    </label>
  );
}

export function PersonalityFields({ draft: d, onChange }: { draft: Draft; onChange: (d: Draft) => void }) {
  const p = d.personality;
  const set = (patch: Partial<PersonaPersonality>) => onChange({ ...d, personality: { ...p, ...patch } });
  const picker = useRef<HTMLInputElement>(null);
  const load = async (file: File | undefined) => { if (file) set({ freeText: (await file.text()).trim() }); };
  return (
    <div className="space-y-4">
      <PickChips label="Traits" ids={PERSONA_TRAITS} value={p.traits} onChange={(traits) => set({ traits })} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Choice label="Thinks" ids={PERSONA_THINKING} value={p.thinking} none="No set way" onChange={(thinking) => set({ thinking })} />
        <Choice label="Tone" ids={PERSONA_TONES} value={p.tone} none="No set tone" onChange={(tone) => set({ tone })} />
        <Choice label="Replies in" ids={PERSONA_LANGUAGES} value={p.language} onChange={(language) => set({ language: language ?? 'auto' })} />
      </div>
      <PickChips label="Values" ids={PERSONA_VALUES} value={p.values} onChange={(values) => set({ values })} />
      <PickChips label="Pushes back on" ids={PERSONA_PUSHBACKS} value={p.pushesBack} onChange={(pushesBack) => set({ pushesBack })} />
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <span className="text-label font-medium text-faint">Instructions</span>
          <Button tone="quiet" icon={FileUp} onClick={() => picker.current?.click()}>Load from a file</Button>
          <input ref={picker} type="file" accept=".md,.markdown,.txt" className="hidden" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        <textarea className="bidi min-h-64 w-full resize-y rounded-[14px] border border-field bg-paper px-3 py-2 font-mono text-note text-ink focus:border-live" dir="auto"
          aria-label="Instructions" value={p.freeText} onChange={(e) => set({ freeText: e.target.value })}
          placeholder={'## Role\nWhat this persona does.\n\n## How you work\n- …\n\n## Never\n- …\n\n## When you finish\nWhat it reports.'} />
        <p className="text-note text-muted">{p.freeText.length.toLocaleString()} of {settings.personaInstructionChars.toLocaleString()} characters. These words guide its manner; they never change what it may do.</p>
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Or keep them in a file (optional)
          <input className={`${INPUT} font-mono`} value={d.instructionsFile ?? ''} onChange={(e) => onChange({ ...d, instructionsFile: e.target.value })} placeholder="C:\notes\reviewer.md" />
        </label>
      </div>
    </div>
  );
}
