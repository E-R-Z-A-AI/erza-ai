import { Play } from 'lucide-react';
import { useRef, useState } from 'react';
import type { HealthResponse, ProjectListItem, SessionResponse } from '../../../../contracts/api.ts';
import { api, newRequestId } from '../../shared/api.ts';
import { openSessionNext, readDraft, saveDraft } from '../../shared/draft.ts';
import { lineOf } from '../../shared/projectLine.ts';
import { Button, Notice, Panel, TEXTAREA, cx } from '../../shared/ui.tsx';

// The prompt is the same unsent draft the project's Sessions composer shows.
export function QuickStart({ projects, initial, health, onStarted, className }: { projects: ProjectListItem[]; initial: string | null; health: HealthResponse | null; onStarted: (projectId: string) => void; className?: string }) {
  const [projectId, setProjectId] = useState(() => (projects.some((p) => p.id === initial) ? initial! : projects[0].id));
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const providers = health?.providers ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const provider = providers.find((p) => p.id === chosen) ?? providers[0] ?? null;
  const [prompt, setPrompt] = useState(() => readDraft(project.id));
  const [busy, setBusy] = useState(false);
  const attempt = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = (id: string) => { setProjectId(id); setPrompt(readDraft(id)); };
  const write = (text: string) => { attempt.current = null; setPrompt(text); saveDraft(project.id, text); };
  const start = async () => {
    if (!provider || busy) return;
    setBusy(true); setError(null);
    try {
      const r = await api<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, requestId: (attempt.current ??= newRequestId()), provider: provider.id, prompt, mode: provider.defaultMode } });
      write('');
      openSessionNext(project.id, r.session.id);
      onStarted(project.id);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <Panel label="New chat" title="New chat" className={cx('flex flex-col', className)}>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="grid gap-3">
          <label className="block text-meta font-medium text-faint">
            Project
            <span className="relative mt-1 block">
              <span aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-2.5 -translate-y-1/2 rounded-[3px]" data-project-line style={{ background: lineOf(project.id) }} />
              <select value={project.id} onChange={(e) => pick(e.target.value)} className="h-9 w-full rounded-box border border-field bg-paper ps-8 pe-2 text-body text-ink">
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </span>
          </label>
          <div className="text-meta font-medium text-faint">
            Agent
            <div role="radiogroup" aria-label="Agent for the new chat" className="mt-1 grid auto-cols-fr grid-flow-col gap-1 rounded-box bg-sunk p-1">
              {providers.map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={provider?.id === p.id} onClick={() => setChosen(p.id)}
                  className={cx('h-7 min-w-0 truncate rounded-cell px-2 text-note font-medium transition-colors', provider?.id === p.id ? 'bg-paper text-ink shadow-card' : 'text-muted hover:text-ink')}>{p.name}</button>
              ))}
              {providers.length === 0 && <span className="px-2 py-1 font-normal text-muted">{health ? 'No agent offered' : 'Checking…'}</span>}
            </div>
          </div>
        </div>
        <label className="block flex-1">
          <span className="sr-only">What should the agent do?</span>
          <textarea value={prompt} onChange={(e) => write(e.target.value)} rows={3} dir="auto" placeholder={`What should the agent do in ${project.name}?`}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && prompt.trim() && provider && !busy) void start(); }}
            className={cx('h-full min-h-20 text-read', TEXTAREA)} />
        </label>
        {error && <Notice tone="bad" title="Could not start the chat">{error}</Notice>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-meta text-faint">{provider ? `${provider.modes.find((m) => m.value === provider.defaultMode)?.label ?? provider.defaultMode}. Other modes, skills and connections are on the Chats screen.` : ''}</span>
          <Button tone="primary" icon={Play} busy={busy} disabled={!prompt.trim() || !provider} onClick={() => void start()}>Start</Button>
        </div>
      </div>
    </Panel>
  );
}
