import { X } from 'lucide-react';
import type { PersonaCheck } from '../../../../contracts/api.ts';
import { INPUT } from '../../shared/ui.tsx';

export const CHECK_LABEL: Record<PersonaCheck['kind'], string> = {
  contains: 'Reply contains', 'not-contains': 'Reply does not contain', language: 'Reply language', 'max-chars': 'Reply at most (characters)', judge: 'A judge answers yes to',
};
const SELECT = 'h-9 rounded-[14px] border border-field bg-paper px-2.5 text-body text-ink';

export const blankCheck = (kind: PersonaCheck['kind']): PersonaCheck =>
  kind === 'language' ? { kind, is: 'en' } : kind === 'max-chars' ? { kind, chars: 500 } : kind === 'judge' ? { kind, question: '' } : { kind, text: '' };

export function CheckRow({ check, onChange, onRemove }: { check: PersonaCheck; onChange: (c: PersonaCheck) => void; onRemove: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className={SELECT} aria-label="Check kind" value={check.kind} onChange={(e) => onChange(blankCheck(e.target.value as PersonaCheck['kind']))}>
        {(Object.keys(CHECK_LABEL) as PersonaCheck['kind'][]).map((k) => <option key={k} value={k}>{CHECK_LABEL[k]}</option>)}
      </select>
      {(check.kind === 'contains' || check.kind === 'not-contains') && <input className={`bidi ${INPUT} min-w-40 flex-1`} dir="auto" aria-label="Text to look for" value={check.text} onChange={(e) => onChange({ ...check, text: e.target.value })} />}
      {check.kind === 'judge' && <input className={`bidi ${INPUT} min-w-40 flex-1`} dir="auto" aria-label="Question for the judge" value={check.question} onChange={(e) => onChange({ ...check, question: e.target.value })} placeholder="Is the reply polite?" />}
      {check.kind === 'max-chars' && <input className={`${INPUT} w-28`} inputMode="numeric" aria-label="Most characters" value={check.chars} onChange={(e) => onChange({ ...check, chars: Number(e.target.value) || 0 })} />}
      {check.kind === 'language' && (
        <select className={SELECT} aria-label="Language" value={check.is} onChange={(e) => onChange({ ...check, is: e.target.value as 'en' | 'ar' })}>
          <option value="en">English</option><option value="ar">Arabic</option>
        </select>
      )}
      <button type="button" aria-label="Remove check" onClick={onRemove} className="grid size-8 place-items-center rounded-full text-muted hover:text-ink"><X aria-hidden className="size-4" /></button>
    </div>
  );
}
