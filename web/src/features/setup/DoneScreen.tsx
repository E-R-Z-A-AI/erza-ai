import { ArrowLeft, CheckCircle2, CircleDashed, Play } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { SessionResponse, SetupLanguage } from '../../../../contracts/api.ts';
import { api, newRequestId } from '../../shared/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { Bidi, Button, Notice, TEXTAREA, cx } from '../../shared/ui.tsx';
import { readyAgents, useAgentProfiles } from '../agents/index.ts';
import { desktopBridge } from './desktop.ts';
import type { ScreenProps } from './screen.ts';
import { rowWords } from './SetupRowView.tsx';

export function DoneScreen({ data, w, skipped, projects, health, goTo, language, onStarted }: ScreenProps & { language: SetupLanguage; onStarted: (projectId: string) => void }) {
  const reason = useId();
  const agents = useAgentProfiles();
  const ready = readyAgents(agents.profiles ?? [], health);
  const rows = [...data.computer, ...data.agents];
  const readyRows = [...data.computer.filter((r) => r.state === 'pass'), ...data.agents.filter((r) => ready.some((p) => p.runtime === r.id))];
  const notReady = data.agents.filter((r) => !readyRows.includes(r) && !skipped.includes(r.id));
  const name = (id: string) => { const r = rows.find((x) => x.id === id); return r ? rowWords(w, r).name : (w.steps as Record<string, string>)[id] ?? id; };
  const project = projects.find((p) => !p.sample) ?? projects[0] ?? null;
  const task = project?.kind === 'general' ? w.done.generalTask : w.done.repoTask;

  return (
    <div className="space-y-6">
      <div className="grid gap-x-6 gap-y-4 rounded-2xl bg-bubble px-5 py-4 sm:grid-cols-2">
        <section aria-labelledby={`${reason}-ready`} className="space-y-2">
          <h3 id={`${reason}-ready`} className="text-note font-medium text-muted">{w.done.ready}</h3>
          <ul className="list-none space-y-1.5 p-0 text-body">{readyRows.map((r) => <li key={r.id} className="flex items-center gap-2"><CheckCircle2 aria-hidden className="size-4 shrink-0 text-ok" /><span dir="auto">{rowWords(w, r).name}</span></li>)}</ul>
        </section>
        <section aria-labelledby={`${reason}-skipped`} className="space-y-2">
          <h3 id={`${reason}-skipped`} className="text-note font-medium text-muted">{w.done.skipped}</h3>
          {skipped.length ? <ul className="list-none space-y-1.5 p-0 text-body">{skipped.map((id) => <li key={id} className="flex items-center gap-2"><CircleDashed aria-hidden className="size-4 shrink-0 text-faint" /><span dir="auto">{name(id)}</span></li>)}</ul> : <p className="text-body text-muted">{w.done.nothingSkipped}</p>}
        </section>
        {notReady.length > 0 && (
          <section aria-labelledby={`${reason}-not`} className="space-y-2 sm:col-span-2">
            <h3 id={`${reason}-not`} className="text-note font-medium text-muted">{w.done.notReady}</h3>
            <ul className="list-none space-y-1.5 p-0 text-body">{notReady.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-x-2"><CircleDashed aria-hidden className="size-4 shrink-0 text-faint" /><span dir="auto">{rowWords(w, r).name}</span><span className="text-note text-muted">{r.off ? w.done.off : w.done.notReadyHow}</span></li>)}</ul>
          </section>
        )}
      </div>

      <section aria-labelledby={`${reason}-task`} className="space-y-2">
        <h3 id={`${reason}-task`} className="text-[17px] font-semibold">{w.done.firstTask}</h3>
        {!project ? <Notice tone="neutral" title={w.done.noProject} action={<Button icon={ArrowLeft} onClick={() => goTo('project')}>{w.steps.project}</Button>} />
          : agents.profiles && ready.length === 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button tone="primary" icon={Play} disabled aria-describedby={reason}>{w.done.start}</Button>
              <p id={reason} className="min-w-0 flex-1 text-note text-ink">{w.done.noAgent}</p>
              <Button onClick={() => goTo('agents')}>{w.done.toAgents}</Button>
            </div>
          ) : (
            <>
              <FirstTask key={`${project.id}:${task}`} w={w} projects={projects} initial={project.id} task={task} health={health} onStarted={onStarted} />
              <p className="text-note text-faint">{w.done.alsoTry}</p>
            </>
          )}
      </section>

      <StartAtLogin w={w} />
      {language === 'ar' && <p className="text-note text-faint">{w.done.english}</p>}
    </div>
  );
}

// An ordinary session, with ordinary approvals, on the first runtime the bridge offers.
function FirstTask({ w, projects, initial, task, health, onStarted }: Pick<ScreenProps, 'w' | 'projects' | 'health'> & { initial: string; task: string; onStarted: (projectId: string) => void }) {
  const uid = useId();
  const [projectId, setProjectId] = useState(initial);
  const [prompt, setPrompt] = useState(task);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<string | null>(null);
  const provider = (health?.providers ?? []).find((p) => p.tool.found) ?? health?.providers[0] ?? null;
  const start = async () => {
    if (!provider) return;
    setBusy(true); setError(null);
    try {
      const r = await api<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, requestId: (attempt.current ??= newRequestId()), provider: provider.id, prompt, mode: provider.defaultMode } });
      openSessionNext(projectId, r.session.id);
      onStarted(projectId);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (prompt.trim()) void start(); }}>
      {projects.length > 1 && (
        <label htmlFor={`${uid}-project`} className="block space-y-1">
          <span className="text-note font-medium text-muted">{w.done.project}</span>
          <select id={`${uid}-project`} value={projectId} onChange={(e) => { setProjectId(e.target.value); attempt.current = null; }} className="h-10 w-full max-w-md rounded-[14px] border border-field bg-paper px-3 text-body text-ink">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      <label htmlFor={`${uid}-prompt`} className="block space-y-1">
        <span className="text-note font-medium text-muted">{w.done.prompt}</span>
        <textarea id={`${uid}-prompt`} value={prompt} onChange={(e) => { setPrompt(e.target.value); attempt.current = null; }} rows={3} dir="auto" className={cx('text-read', TEXTAREA)} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" tone="primary" icon={Play} busy={busy} disabled={!prompt.trim() || !provider}>{w.done.start}</Button>
        <span className="min-w-0 flex-1 text-note text-muted">{w.done.watch}</span>
      </div>
      {error && <Notice tone="bad" title={w.failed}><span dir="auto">{error}</span></Notice>}
    </form>
  );
}

// Unticked until the person ticks it; only the installed app can set it.
function StartAtLogin({ w }: Pick<ScreenProps, 'w'>) {
  const bridge = desktopBridge();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { void bridge?.startAtLogin().then(setOn, () => setOn(false)); }, [bridge]);
  if (!bridge) return <div className="text-note text-muted"><p>{w.done.loginNote} {w.done.loginCheckout}</p><Bidi as="div" path><code className="font-mono">npm run erza -- autostart on</code></Bidi></div>;
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-rule px-4 py-3.5 transition-colors duration-(--dur-hover) hover:bg-bubble has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--focus)">
      <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-(--accent)" checked={on === true} disabled={on === null} onChange={(e) => void bridge.setStartAtLogin(e.target.checked).then(setOn)} />
      <span><span className="block text-body font-medium text-ink">{w.done.login}</span><span className="block text-note text-muted">{w.done.loginNote}</span></span>
    </label>
  );
}
