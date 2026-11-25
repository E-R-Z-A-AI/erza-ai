import { Save, X } from 'lucide-react';
import { useState } from 'react';
import type { MergeDraft, MergeSaveResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button, INPUT, Notice, PathText, TEXTAREA } from '../../shared/ui.tsx';

function Names({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return <div><div className="text-label font-medium text-faint">{title}</div><ul className="list-disc ps-5 text-note">{items.map((i) => <li key={i}><Bidi>{i}</Bidi></li>)}</ul></div>;
}

export function DraftReview({ draft, onSaved, onDiscard }: { draft: MergeDraft; onSaved: (skill: { name: string; path: string }) => void; onDiscard: () => void }) {
  const [name, setName] = useState(draft.name);
  const [body, setBody] = useState(draft.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { updates } = draft;
  const title = updates ? `Review the improvement to ${updates.name}` : draft.sessionId ? 'Review the skill from your chat' : 'Review the merged skill';
  const saveLabel = !updates ? 'Save as a new skill' : updates.owned ? 'Save the improvement' : 'Save as my own copy';

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const { skill } = await api<MergeSaveResponse>(`/api/skills/merge/${encodeURIComponent(draft.id)}/save`, { method: 'POST', body: { name, body } });
      onSaved(skill);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const discard = () => {
    void api(`/api/skills/merge/${encodeURIComponent(draft.id)}`, { method: 'DELETE' }).catch(() => undefined);
    onDiscard();
  };

  return (
    <section className="space-y-3 surface rounded-panel p-3" aria-label={title}>
      <h4 className="text-body font-semibold"><Bidi>{title}</Bidi></h4>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      <p className="text-note text-muted"><Bidi>{draft.rationale}</Bidi></p>
      {updates && !updates.owned && <p className="text-note text-muted">{updates.name} is not in your own skills, so it stays as it is. Saving keeps your improved version as a separate skill of your own.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Names title="Kept" items={draft.kept} /><Names title="Left out" items={draft.dropped} /></div>
      <label className="block space-y-1">
        <span className="text-label font-medium text-faint">Name</span>
        <input className={INPUT} dir="auto" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="text-note text-muted"><Bidi>{draft.description}</Bidi></p>
      <div className={updates ? 'grid grid-cols-1 gap-3 lg:grid-cols-2' : undefined}>
        {updates && (
          <div className="space-y-1">
            <div className="text-label font-medium text-faint">Before: {updates.name}</div>
            <pre tabIndex={0} dir="auto" className="max-h-96 min-h-64 overflow-auto whitespace-pre-wrap rounded-box border border-rule p-2 font-mono text-note" aria-label={`Current text of ${updates.name}`}>{updates.before}</pre>
          </div>
        )}
        <label className="block space-y-1">
          <span className="text-label font-medium text-faint">{updates ? 'After: ' : ''}SKILL.md (you can edit it)</span>
          <textarea className={`${TEXTAREA} min-h-64 font-mono text-note`} dir="auto" spellCheck={false} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
      </div>
      {draft.sources.length > 0 && (
        <div>
          <div className="text-label font-medium text-faint">Merged from</div>
          <ul className="text-note">{draft.sources.map((s) => <li key={s.id}><Bidi className="font-medium">{s.name}</Bidi> <PathText path={s.path} /></li>)}</ul>
        </div>
      )}
      <p className="text-meta text-faint">Drafted by {draft.model}. Saving writes a skill in this app&rsquo;s own folder; nothing else is changed, moved or deleted, and nothing is turned on for you.</p>
      <div className="flex flex-wrap gap-2">
        <Button tone="primary" icon={Save} busy={busy} disabled={!name.trim() || !body.trim()} onClick={() => void save()}>{saveLabel}</Button>
        <Button icon={X} onClick={discard}>Discard</Button>
      </div>
    </section>
  );
}
