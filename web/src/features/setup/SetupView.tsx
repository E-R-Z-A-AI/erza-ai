import { ArrowLeft, ArrowRight, Check, SkipForward } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { SETUP_STEPS, type HealthResponse, type ProjectListItem, type SetupLanguage, type SetupScreenResponse, type SetupState, type SetupStepId } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice, Skeleton, cx } from '../../shared/ui.tsx';
import { useErzaHold } from '../voice/index.ts';
import { useResource } from '../../shared/useResource.ts';
import { AgentsScreen } from './AgentsScreen.tsx';
import { CommandDialog, type CommandAsk } from './CommandDialog.tsx';
import { ComputerScreen } from './ComputerScreen.tsx';
import { DoneScreen } from './DoneScreen.tsx';
import { KeysScreen } from './KeysScreen.tsx';
import { ProjectScreen } from './ProjectScreen.tsx';
import { SafetyScreen } from './SafetyScreen.tsx';
import { allReady, type ScreenProps } from './screen.ts';
import { SetupStage } from './SetupStage.tsx';
import { WelcomeScreen } from './WelcomeScreen.tsx';
import './setup.css';
import { wordsFor } from './words.ts';

interface Props { step: string | null; projects: ProjectListItem[] | null; health: HealthResponse | null; reloadProjects: () => Promise<void>; onGo: (view: string, projectId?: string | null) => void }

// Seven screens from first launch to a first task. Every change is saved, so a restart opens the same screen.
export function SetupView({ step: asked, projects, health, reloadProjects, onGo }: Props) {
  const { data, error, reload, replace } = useResource<SetupScreenResponse>('/api/setup');
  const [state, setState] = useState<SetupState | null>(null);
  const [ask, setAsk] = useState<CommandAsk | null>(null);
  const [watching, setWatching] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const shown = state ?? data?.state ?? null;
  const w = wordsFor(shown?.language ?? (navigator.language.startsWith('ar') ? 'ar' : 'en'));
  useErzaHold('thinking', checking || !data);

  const save = async (patch: Partial<SetupState>) => {
    setState((s) => (s ?? data?.state ? { ...(s ?? data!.state), ...patch } : s));
    try { setState(await api<SetupState>('/api/setup', { method: 'PUT', body: patch })); } catch (e) { setFailure((e as Error).message); }
  };
  const recheck = async () => {
    setChecking(true);
    try { replace(await api<SetupScreenResponse>('/api/setup?fresh=1')); } catch (e) { setFailure((e as Error).message); } finally { setChecking(false); }
  };

  // A started install or sign-in is checked again until its row turns green, while its screen stays open.
  useEffect(() => {
    if (!watching.length || !data) return;
    const timer = setInterval(() => void recheck(), data.recheckMs);
    return () => clearInterval(timer);
  }, [watching.length, data?.recheckMs]);
  useEffect(() => {
    if (!data) return;
    const green = new Set([...data.computer, ...data.agents].filter((r) => r.state === 'pass').map((r) => r.id));
    setWatching((ids) => (ids.some((id) => green.has(id)) ? ids.filter((id) => !green.has(id)) : ids));
  }, [data]);
  useEffect(() => { if (moved.current) heading.current?.focus(); }, [shown?.step]);
  // Opening a screen that lists programs looks again, unless the last look is fresher than the install re-check interval.
  const looks = shown?.step === 'computer' || shown?.step === 'agents';
  useEffect(() => {
    if (looks && data && Date.now() - Date.parse(data.checkedAt) > data.recheckMs) void recheck();
  }, [shown?.step, Boolean(data)]);
  // A link to one screen (a missing agent's "Get it in setup") opens that screen once.
  const jumped = useRef(false);
  useEffect(() => {
    if (!data || jumped.current || !asked || !(SETUP_STEPS as readonly string[]).includes(asked)) return;
    jumped.current = true;
    if (data.state.step !== asked) { moved.current = true; void save({ step: asked as SetupStepId }); }
  }, [data, asked]);

  // The check can be slow; leaving does not wait for it, and setup can be run again from Settings.
  const leave = () => { void api('/api/setup', { method: 'PUT', body: { finishedAt: new Date().toISOString() } }).catch(() => undefined); onGo('home'); };
  if (!data || !shown) {
    return (
      <main id="main" className="setup-shell">
        <SetupStage line={w.checking} w={w} />
        <div className="setup-main"><div className="setup-body max-w-[720px] pt-10">
          <div className="mb-4 flex justify-end"><Button tone="quiet" icon={SkipForward} className="rtl:[&>svg]:rotate-180" onClick={leave}>{w.skipSetup}</Button></div>
          {error ? <Notice tone="bad" title={w.loadFailed} onRetry={() => void reload()}><span dir="auto">{error}</span></Notice> : <Skeleton rows={4} shape="rows" label={w.checking} />}
        </div></div>
      </main>
    );
  }

  const at = SETUP_STEPS.indexOf(shown.step);
  const goTo = (step: SetupStepId) => { moved.current = true; setWatching([]); setFailure(null); void save({ step }); };
  const skipRow = (id: string, skip: boolean) => void save({ skipped: skip ? [...new Set([...shown.skipped, id])] : shown.skipped.filter((x) => x !== id) });
  const finish = async (view = 'home', projectId: string | null = null) => {
    await save({ finishedAt: new Date().toISOString() });
    onGo(view, projectId);
  };
  const skipScreen = () => {
    const step = SETUP_STEPS[at + 1];
    if (!step) return;
    moved.current = true;
    setWatching([]);
    void save({ step, skipped: [...new Set([...shown.skipped, shown.step])] });
  };
  const props: ScreenProps = {
    data, w, skipped: shown.skipped, onSkip: skipRow, onAsk: setAsk, recheck, checking, watching, goTo, projects: projects ?? [], health, reloadProjects,
  };
  const language = shown.language;

  const ready = (shown.step === 'computer' && allReady(data.computer)) || (shown.step === 'agents' && allReady(data.agents.filter((r) => r.need !== 'optional')));
  const title = shown.step === 'computer' ? w.computer.title : shown.step === 'keys' ? w.keys.title : shown.step === 'project' ? w.project.title : shown.step === 'done' ? w.done.title : w.steps[shown.step];

  return (
    <main id="main" tabIndex={-1} lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'} className="setup-shell outline-none">
      <SetupStage line={w.say[shown.step]} w={w} />
      <section aria-label={w.title} className="setup-main">
        <header className="space-y-3 px-5 pt-5 pb-4 min-[900px]:px-[clamp(32px,5vw,72px)] min-[900px]:pt-8">
          <div className="flex items-center justify-between gap-3">
            <p className="flex min-w-0 items-baseline gap-2 text-meta">
              <span className="font-semibold text-ink">{w.title}</span>
              <span className="text-faint">{w.stepOf(at + 1, SETUP_STEPS.length)}</span>
            </p>
            <Button tone="quiet" icon={SkipForward} className="rtl:[&>svg]:rotate-180" onClick={() => void finish()}>{w.skipSetup}</Button>
          </div>
          <ol aria-label={w.stepsLabel} className="grid list-none grid-cols-7 gap-1.5 p-0">
            {SETUP_STEPS.map((s, i) => {
              const passed = i < at && shown.skipped.includes(s) ? 'skipped' : i < at ? 'done' : null;
              const label = passed === 'skipped' ? `${w.steps[s]}: ${w.skipped}` : w.steps[s];
              return (
              <li key={s}>
                <button type="button" title={label} aria-current={s === shown.step ? 'step' : undefined} onClick={() => goTo(s)} className="group grid h-6 w-full place-items-center rounded-full">
                  <span className="sr-only">{label}</span>
                  <span aria-hidden className={cx('h-1 w-full rounded-full transition-colors duration-(--dur-hover)', passed === 'done' ? 'bg-live/60 group-hover:bg-live' : i === at ? 'bg-accent' : 'bg-rule-strong group-hover:bg-field')} />
                </button>
              </li>
              );
            })}
          </ol>
        </header>
        <div className="setup-body">
          <div className="max-w-[640px] space-y-5">
            <h2 ref={heading} tabIndex={-1} className="text-[22px] leading-tight font-semibold tracking-[-0.01em] text-balance outline-none min-[900px]:text-[28px] rtl:tracking-normal">{title}</h2>
            {failure && <Notice tone="bad" title={w.failed}><span dir="auto">{failure}</span></Notice>}
            {shown.step === 'welcome' && <WelcomeScreen w={w} language={language} onLanguage={(l: SetupLanguage) => void save({ language: l })} />}
            {shown.step === 'computer' && <ComputerScreen {...props} />}
            {shown.step === 'agents' && <AgentsScreen {...props} />}
            {shown.step === 'keys' && <KeysScreen w={w} />}
            {shown.step === 'project' && <ProjectScreen {...props} />}
            {shown.step === 'safety' && <SafetyScreen data={data} w={w} />}
            {shown.step === 'done' && <DoneScreen {...props} language={language} onStarted={(id) => void finish('sessions', id)} />}
            {watching.length > 0 && <p role="status" className="text-note text-live">{w.confirm.started}</p>}
          </div>
        </div>
        <footer className="setup-foot">
          {at > 0 && <Button tone="quiet" size="lg" icon={ArrowLeft} className="rtl:[&>svg]:rotate-180" onClick={() => goTo(SETUP_STEPS[at - 1])}>{w.back}</Button>}
          <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
            {shown.step !== 'welcome' && shown.step !== 'done' && !ready && <Button tone="quiet" size="lg" onClick={skipScreen}>{w.skipForNow}</Button>}
            {shown.step === 'done'
              ? <Button tone={(projects ?? []).length ? 'default' : 'primary'} size="lg" icon={Check} onClick={() => void finish()}>{w.finish}</Button>
              : <Button tone="primary" size="lg" icon={ArrowRight} className="min-w-28 rtl:[&>svg]:rotate-180" onClick={() => goTo(SETUP_STEPS[at + 1])}>{w.next}</Button>}
          </div>
        </footer>
      </section>
      <CommandDialog ask={ask} w={w} onClose={() => setAsk(null)} onStarted={(done) => { if (done.kind === 'download') void recheck(); else setWatching((ids) => [...new Set([...ids, done.id])]); }} />
    </main>
  );
}
