import { Suspense, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { HealthResponse, ProjectsResponse } from '../../../contracts/api.ts';
import { Notifier } from '../features/home/index.ts';
import { AddProjectDialog } from '../features/projects/index.ts';
import { useSetupAutoOpen } from '../features/setup/index.ts';
import { VoiceHost } from '../features/voice/index.ts';
import { api } from '../shared/api.ts';
import { setDeveloperTools, setHasRepository } from '../shared/developerTools.ts';
import { addToChat, openSessionNext } from '../shared/draft.ts';
import { ErrorBoundary } from '../shared/ErrorBoundary.tsx';
import { setPersonalId } from '../shared/personalSpace.ts';
import { setProjectOrder } from '../shared/projectLine.ts';
import { toast, Toaster } from '../shared/toast.tsx';
import { HelpTopic, Notice, PageHeader, ProjectMark, Skeleton } from '../shared/ui.tsx';
import { useResource } from '../shared/useResource.ts';
import { BridgeBanner } from './BridgeBanner.tsx';
import { CommandPalette } from './CommandPalette.tsx';
import { NO_PROJECT, PROJECT_KEY, switchTarget } from './projectChoice.ts';
import { ProjectBar } from './ProjectBar.tsx';
import { readStored, store, useRailCompact, useTheme } from './preferences.ts';
import { Rail } from './Rail.tsx';
import { ShortcutsSheet } from './ShortcutsSheet.tsx';
import { TabBar } from './TabBar.tsx';
import './shell.css';
import { useScrollMemory } from './useScrollMemory.ts';
import { DEFAULT_VIEW, GUIDE_VIEW, helpTopic, MOVED, PERSONAL_VIEW, preloadScreens, PROJECT_VIEW, serves, SETUP_VIEW, SetupView, switchedOn, VIEWS } from './views.tsx';

function parseHash(): { view: string; project: string | null; rest: string[]; missing?: true } {
  const [asked, project, ...rest] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (asked === GUIDE_VIEW) return { view: GUIDE_VIEW, project: null, rest: [] };
  // #/setup/<step> opens setup on that screen.
  if (asked === SETUP_VIEW) return { view: SETUP_VIEW, project: null, rest: project ? [project] : [] };
  const moved = Object.hasOwn(MOVED, asked) ? MOVED[asked] : null;
  if (moved) window.history.replaceState(null, '', `#/${moved.view}/${project ?? ''}${moved.tab ? `/${moved.tab}` : ''}`);
  const view = moved?.view ?? asked;
  const known = VIEWS.some((v) => v.id === view);
  return { view: known ? view : DEFAULT_VIEW, project: project || null, rest, ...(!known && asked ? { missing: true as const } : {}) };
}

const FOCUSABLE = 'button:not([disabled]), select, input, textarea, [href], [tabindex]:not([tabindex="-1"])';

export function App() {
  const [route, setRoute] = useState(parseHash);
  const projectsResource = useResource<ProjectsResponse>('/api/projects');
  const healthResource = useResource<HealthResponse>('/api/health');
  const [menuOpen, setMenuOpen] = useState(false);
  const [remembered, setRemembered] = useState(() => readStored(PROJECT_KEY));
  const [compact, setCompact] = useRailCompact();
  const [theme, setTheme] = useTheme();
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);

  const closeMenu = () => { setMenuOpen(false); menuButton.current?.focus(); };

  useEffect(() => { const idle = window.requestIdleCallback(preloadScreens); return () => window.cancelIdleCallback(idle); }, []);
  useSetupAutoOpen();

  useEffect(() => {
    if (!menuOpen) return;
    (drawer.current?.querySelector<HTMLElement>('[aria-current="page"]') ?? drawer.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(false); menuButton.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const trapTab = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !drawer.current) return;
    const items = [...drawer.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!items.length) return;
    const [first, last] = [items[0], items.at(-1)!];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  useEffect(() => {
    const onHash = () => { setRoute(parseHash()); setMenuOpen(false); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // A failed load still shows the screens with the error, rather than a blank page.
  const projects = projectsResource.data?.projects ?? (projectsResource.error ? [] : null);
  if (projects) setProjectOrder(projects.map((p) => p.id));
  setPersonalId(projectsResource.data?.personalId ?? null);
  const projectId = route.project ?? (remembered === NO_PROJECT ? null : projects?.some((p) => p.id === remembered) ? remembered : projects?.[0]?.id ?? null);
  const project = projects?.find((p) => p.id === projectId) ?? null;
  useEffect(() => { if (project) store(PROJECT_KEY, project.id); }, [project]);

  const hasRepository = projects === null ? null : projects.some((p) => !p.sample && p.git?.isRepository === true);
  const firstList = useRef(true);
  useEffect(() => {
    if (hasRepository === null) return;
    const turnedOn = setHasRepository(hasRepository);
    if (turnedOn && !firstList.current) toast({ title: 'Developer tools are on', detail: 'You added a Git repository. Turn them off under More.', undo: () => setDeveloperTools(false) });
    firstList.current = false;
  }, [hasRepository]);

  // The selected project stays in the address on every screen, so a reload or a workspace screen never swaps it.
  const go = (view: string, id: string | null = project?.id ?? (projects === null ? route.project : null)) => { window.location.hash = view === GUIDE_VIEW ? `/${view}` : `/${view}${id ? `/${id}` : ''}`; };
  // State, not only storage: choosing No project on a screen whose address names no project changes no hash, so nothing else re-renders.
  const pick = (id: string | null) => {
    if (id === null) store(PROJECT_KEY, NO_PROJECT);
    setRemembered(id ?? NO_PROJECT);
    go(switchTarget(route.view, id === null ? null : projects?.find((p) => p.id === id) ?? null), id);
  };
  const asked = VIEWS.find((v) => v.id === route.view) ?? VIEWS.find((v) => v.id === DEFAULT_VIEW)!;
  // A project screen with no project to show falls back to Home; one this kind of project lacks, to its overview.
  const personal = asked.needsProject && route.project !== null && route.project === projectsResource.data?.personalId;
  const shown = personal ? VIEWS.find((v) => v.id === PERSONAL_VIEW)! : (asked.needsProject && projects !== null && !project) || (healthResource.data && !switchedOn(asked, healthResource.data)) ? VIEWS.find((v) => v.id === DEFAULT_VIEW)!
    : !serves(asked, project) ? VIEWS.find((v) => v.id === PROJECT_VIEW)! : asked;
  const ctx = { path: route.rest, project, projects, health: healthResource.data, healthError: healthResource.error, go, reloadProjects: projectsResource.reload, reloadHealth: healthResource.reload, theme, onTheme: setTheme };
  const screenKey = `${shown.id}/${shown.needsProject ? project?.id ?? '' : ''}`;
  useScrollMemory(screenKey, shown.id !== GUIDE_VIEW && (!shown.needsProject || project !== null));
  const fellBack = !personal && (route.missing === true || shown.id !== asked.id) && projects !== null && (healthResource.data !== null || healthResource.error !== null);
  const toasted = useRef<typeof route | null>(null);
  useEffect(() => {
    if (!fellBack || toasted.current === route) return;
    toasted.current = route;
    toast({ title: 'That screen is not available for this project' });
  }, [fellBack, route]);
  // Counted for the list of screens nobody opens; a count that fails to send is simply not counted.
  useEffect(() => { void api('/api/usage/view', { method: 'POST', body: { view: shown.id } }).catch(() => undefined); }, [shown.id]);

  // Settings lists its sections in the rail, which needs the labelled width.
  const narrow = compact && shown.id !== 'settings';
  const rail = (inDrawer: boolean) => (
    <Rail projects={projects} project={project} view={shown.id} health={healthResource.data} healthError={healthResource.error}
      theme={theme} onTheme={setTheme} onGo={go} onPick={pick} onClose={closeMenu} compact={!inDrawer && narrow} onCompact={inDrawer ? undefined : setCompact} />
  );

  const screen = (
      <HelpTopic value={helpTopic(shown.id)}>
        <ErrorBoundary key={screenKey} onHome={shown.id === DEFAULT_VIEW ? undefined : () => go(DEFAULT_VIEW)}>
          <Suspense fallback={<div className="space-y-6"><PageHeader title={shown.label} /><Skeleton label={`Opening ${shown.label}…`} /></div>}>
            <div key={screenKey} className="view-in">{shown.needsProject ? project && shown.render({ ...ctx, project }) : shown.render(ctx)}</div>
          </Suspense>
        </ErrorBoundary>
      </HelpTopic>
  );

  if (route.view === SETUP_VIEW) {
    return (
      <div className="relative isolate">
        <Toaster />
        <ErrorBoundary onHome={() => go(DEFAULT_VIEW)}>
          <Suspense fallback={<div className="mx-auto max-w-3xl px-4 py-8"><Skeleton rows={4} shape="rows" /></div>}>
            <SetupView step={route.rest[0] ?? null} projects={projects} health={healthResource.data} reloadProjects={projectsResource.reload} onGo={go} />
          </Suspense>
        </ErrorBoundary>
      </div>
    );
  }

  // The builder's canvas takes the whole window: no rail, no page chrome.
  if (shown.id === 'workflows' && route.rest[0]) {
    return (
      <div className="relative isolate h-dvh">
        <Notifier onGo={go} view={shown.id} />
        <Toaster at="top-start" />
        <VoiceHost />
        <main ref={main} id="main" tabIndex={-1} className="h-dvh min-w-0 overflow-hidden outline-none [&>.view-in]:h-full">{screen}</main>
      </div>
    );
  }

  return (
    <div data-rail={narrow ? 'slim' : 'open'} className="app-shell relative isolate min-h-dvh">
      <a href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}
        className="sr-only z-50 rounded-box bg-live-fill px-3 py-2 font-medium text-on-live focus:not-sr-only focus:fixed focus:start-3 focus:top-3">Skip to content</a>
      <Notifier onGo={go} view={shown.id} />
      <Toaster />
      <VoiceHost />
      <ShortcutsSheet />
      <AddProjectDialog onChanged={projectsResource.reload} onOpen={(id) => go('overview', id)} projects={projects ?? []}
        onTask={(id, task) => { addToChat(id, null, task); openSessionNext(id, 'new'); go('sessions', id); }} />
      <div className="sticky top-0 z-20 flex h-(--topbar-h) items-center gap-3 bg-rail px-4 text-rail-ink shadow-card lg:hidden">
        {shown.needsProject && project
          ? <ProjectMark id={project.id} name={project.name} className="min-w-0 text-heading font-semibold" />
          : <span className="display truncate text-heading font-light tracking-[0.28em]">ERZA</span>}
        <span className="ms-auto shrink-0 text-meta text-rail-muted">{shown.label}</span>
      </div>
      <CommandPalette projects={projects} project={project} health={healthResource.data} onGo={go} />
      <aside className="hidden bg-rail lg:block"><div className="sticky top-0 h-dvh">{rail(false)}</div></aside>
      {menuOpen && (
        <div className="fixed inset-0 z-30 lg:hidden">
          <div aria-hidden className="fade-in absolute inset-0 bg-black/45" onClick={closeMenu} />
          <div ref={drawer} role="dialog" aria-modal="true" aria-label="Menu" onKeyDown={trapTab} className="drawer-in absolute inset-y-0 start-0 w-(--drawer-w) shadow-pop">{rail(true)}</div>
        </div>
      )}
      <div className="min-w-0">
        <BridgeBanner onBack={() => { void healthResource.reload(); void projectsResource.reload(); }} />
        <main ref={main} id="main" tabIndex={-1} className="min-w-0 px-4 pt-6 pb-[calc(var(--dock-b)+1.5rem)] outline-none sm:px-6 lg:px-10 lg:py-8">
          <div className="mx-auto max-w-[1680px]">
            {projectsResource.error && <div className="mb-4"><Notice tone="bad" title="Could not load projects">{projectsResource.error}</Notice></div>}
            {shown.needsProject && project && shown.id !== PROJECT_VIEW && <ProjectBar project={project} projects={projects ?? []} onPick={pick} onOpen={() => go(PROJECT_VIEW)} />}
            {screen}
          </div>
        </main>
      </div>
      <TabBar view={shown.id} running={project?.activeSessions ?? 0} onGo={(v) => go(v)} onMenu={() => setMenuOpen(true)} menuOpen={menuOpen} menuRef={menuButton} />
    </div>
  );
}
