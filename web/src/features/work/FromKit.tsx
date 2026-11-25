import { Bot, ListPlus, Plus } from 'lucide-react';
import { useState } from 'react';
import type { KitSpecGap, KitSuggestions, KitTaskView } from '../../../../contracts/board.ts';
import { saveDraft } from '../../shared/draft.ts';
import { settings } from '../../shared/settings.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { Bidi, Button, StateCell } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { taskLook } from '../tasks/index.ts';
import { boardApi, kitSuggestionsPath } from './boardApi.ts';

const LIVE = ['board-changed'] as const;

const tasksFor = (spec: KitSpecGap) => `Break spec ${spec.number || spec.file} (${spec.file}) into tasks. Follow .agents/tasks/README.md: for each piece of work write a CONTRACT.md with the files it may write and its acceptance checks, with reads_first pointing at the spec. Stop for my review before building anything.`;

// Open kit tasks of the project that no card follows yet, by scope; one click makes a card, or a parent card with a sub-task for each.
export function FromKit({ projectId, onMade, onError, onGo }: { projectId: string; onMade: () => Promise<unknown>; onError: (message: string) => void; onGo: (view: string) => void }) {
  const found = useResource<KitSuggestions>(kitSuggestionsPath(projectId));
  const [busy, setBusy] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [allSpecs, setAllSpecs] = useState(false);
  useLiveRefresh(LIVE, () => { void found.reload(); });
  const tasks = found.data?.tasks ?? [];
  const specs = found.data?.specs ?? [];
  if (!tasks.length && !specs.length) return null;
  const scopes = [...tasks.reduce((m, t) => m.set(t.ref.split('/')[0], [...(m.get(t.ref.split('/')[0]) ?? []), t]), new Map<string, KitTaskView[]>())];
  const run = async (key: string, work: () => Promise<{ skipped: unknown[] }>) => {
    setBusy(key);
    try { setSkipped((await work()).skipped.length); await Promise.all([onMade(), found.reload()]); } catch (e) { onError((e as Error).message); } finally { setBusy(null); }
  };
  return (
    <details className="max-w-2xl rounded-box border border-rule px-3 py-2">
      <summary className="cursor-pointer text-note font-medium text-muted">
        From the kit: {[tasks.length ? `${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'} without a card` : '', specs.length ? `${specs.length} ${specs.length === 1 ? 'spec' : 'specs'} with no tasks` : ''].filter(Boolean).join(', ')}
      </summary>
      {skipped > 0 && <p role="status" className="mt-2 text-note text-muted">{skipped} {skipped === 1 ? 'dependency was' : 'dependencies were'} left out because {skipped === 1 ? 'it' : 'they'} would make cards wait for each other in a circle or past the limit.</p>}
      <div className="mt-2 space-y-3">
        {scopes.map(([scope, list]) => (
          <section key={scope} aria-label={`Scope ${scope}`} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <h3 className="min-w-0 flex-1 font-mono text-meta text-faint">{scope}</h3>
              <Button icon={ListPlus} busy={busy === scope} aria-label={`Add all ${list.length} of ${scope}`} onClick={() => void run(scope, () => boardApi.fromKitScope(projectId, scope))}>Add all {list.length}</Button>
            </div>
            <ul className="space-y-1.5">
              {list.map((t) => (
                <li key={t.ref} className="flex items-center gap-2">
                  <span className="shrink-0 font-mono text-meta text-faint">{t.ref}</span>
                  <Bidi className="min-w-0 flex-1 truncate text-body">{t.title}</Bidi>
                  <StateCell look={taskLook(t.state)} size="sm" />
                  <Button icon={Plus} busy={busy === t.ref} aria-label={`Create a card for ${t.ref}`} onClick={() => void run(t.ref, () => boardApi.fromKit(projectId, t.ref))}>Card</Button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {specs.length > 0 && (
          <section aria-label="Specs with no tasks" className="space-y-1.5">
            <ul className="space-y-1.5">
              {(allSpecs ? specs : specs.slice(0, settings.kitSpecsShown)).map((sp) => (
                <li key={sp.file} className="flex items-center gap-2">
                  <Bidi className="min-w-0 flex-1 truncate text-body">{sp.number ? `Spec ${Number(sp.number)}` : 'Spec'}: no tasks yet. {sp.title}</Bidi>
                  <Button icon={Bot} title="Prefills a new chat; nothing starts until you send it" aria-label={`Break ${sp.file} into cards`} onClick={() => { saveDraft(projectId, tasksFor(sp)); onGo('sessions'); }}>Break it into cards</Button>
                </li>
              ))}
            </ul>
            {!allSpecs && specs.length > settings.kitSpecsShown && <Button onClick={() => setAllSpecs(true)}>Show all {specs.length} specs</Button>}
          </section>
        )}
      </div>
    </details>
  );
}
