import { Code2, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { HealthResponse, ProjectListItem } from '../../../contracts/api.ts';
import { useInbox } from '../features/inbox/index.ts';
import { SettingsRail } from '../features/settings/index.ts';
import { setDeveloperTools, useDeveloperTools } from '../shared/developerTools.ts';
import { settings } from '../shared/settings.ts';
import { cx } from '../shared/ui.tsx';
import { openPalette } from './keys.ts';
import { readStored, store, type Theme } from './preferences.ts';
import { RailFooter } from './RailFooter.tsx';
import { RailItem } from './RailItem.tsx';
import { projectScreens, railScreens, settingsView } from './railNav.ts';
import { RailProject } from './RailProject.tsx';
import { RailProjectSlim } from './RailProjectSlim.tsx';
import { RailNew, RailRecent } from './RailRecent.tsx';
import { RailTip, useRailTip } from './RailTip.tsx';
import type { GlobalViewDef, ViewDef } from './views.tsx';

interface RailProps {
  projects: ProjectListItem[] | null;
  project: ProjectListItem | null;
  view: string;
  health: HealthResponse | null;
  healthError: string | null;
  theme: Theme;
  onTheme: (t: Theme) => void;
  onGo: (view: string, projectId?: string | null) => void;
  onPick: (projectId: string | null) => void;
  onClose: () => void;
  compact?: boolean;
  onCompact?: (compact: boolean) => void;
}

// Scrolls the rail just enough to show el whole, clear of the faded edges.
function reveal(box: HTMLElement, el: HTMLElement) {
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const edge = parseFloat(getComputedStyle(box).paddingTop) || 0;
  if (r.top < b.top + edge) box.scrollTop -= b.top + edge - r.top;
  else if (r.bottom > b.bottom - edge) box.scrollTop += Math.min(r.bottom - b.bottom + edge, r.top - b.top - edge);
}

const MORE_KEY = 'acc-rail-more';
const PROJECT_MORE_KEY = 'acc-rail-project-more';

export function Rail({ projects, project, view, health, healthError, theme, onTheme, onGo, onPick, onClose, compact = false, onCompact }: RailProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const { tip, bind } = useRailTip(compact);
  const { waiting } = useInbox();
  const [moreOpen, setMoreOpen] = useState(() => readStored(MORE_KEY) === '1');
  const [projectMoreOpen, setProjectMoreOpen] = useState(() => readStored(PROJECT_MORE_KEY) === '1');
  const developer = useDeveloperTools();
  const back = useRef('home');
  if (view !== 'settings') back.current = view;
  useEffect(() => {
    const box = scroller.current;
    const here = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (box && here) reveal(box, here);
  }, [view, project?.id, compact, moreOpen, projectMoreOpen]);

  const why = (v: ViewDef | GlobalViewDef) => (v.needsProject && !project ? 'Choose a project first' : undefined);
  const item = (v: ViewDef | GlobalViewDef) => {
    const count = v.id === 'inbox' ? { n: waiting, what: 'waiting for you' } : v.id === 'sessions' && project ? { n: project.activeSessions, what: 'running' } : undefined;
    return (
      <li key={v.id}>
        <RailItem icon={v.icon} label={v.label} compact={compact} here={view === v.id} disabled={v.needsProject && !project} onClick={() => onGo(v.id)} count={count}
          title={compact ? undefined : why(v) ?? (v.hint ? `${v.label}: ${v.hint}` : undefined)} tip={bind(why(v) ?? v.label)} />
      </li>
    );
  };

  const { primary, groups, more } = railScreens(health, developer, view);
  const own = projectScreens(project, developer, view);
  const inOwnMore = own.more.some((v) => v.id === view);
  const toggleOwnMore = () => { store(PROJECT_MORE_KEY, projectMoreOpen ? '0' : '1'); setProjectMoreOpen(!projectMoreOpen); };
  const screens = (
    <>
      {own.main.map(item)}
      {own.more.length > 0 && <li><RailItem icon={MoreHorizontal} label="More" compact={compact} here={inOwnMore && !projectMoreOpen} onClick={toggleOwnMore} aria={{ label: 'More in this project', expanded: projectMoreOpen }} tip={bind('More in this project')} /></li>}
      {projectMoreOpen && own.more.map(item)}
    </>
  );
  const inMore = more.some((v) => v.id === view);
  useEffect(() => { if (inMore) setMoreOpen(true); }, [inMore]);
  const moreList = useRef<HTMLUListElement>(null);
  const toggleMore = () => {
    store(MORE_KEY, moreOpen ? '0' : '1'); setMoreOpen(!moreOpen);
    if (!moreOpen) requestAnimationFrame(() => { const last = moreList.current?.lastElementChild as HTMLElement | null | undefined; if (scroller.current && last) reveal(scroller.current, last); });
  };
  // The drawer (no collapse control) always lists every screen, so More from Settings still reaches the rest of the app.
  const settingsRail = view === 'settings' && onCompact !== undefined;
  const Settings = settingsView.icon;
  const toggleLabel = compact ? 'Expand navigation' : 'Collapse navigation';

  return (
    <nav aria-label="Main" className="relative flex h-full flex-col bg-rail text-rail-ink">
      <RailTip tip={tip} />
      <div className={cx('flex shrink-0 items-center gap-2.5 px-4 pt-3 pb-2', !compact && 'justify-between')}>
        <div className="flex min-w-0 items-center gap-2.5">
          <img src={settings.erzaMarkUrl} alt="" aria-hidden className="size-[30px] shrink-0 rounded-[9px] object-cover" />
          <span className={cx('display truncate text-title font-light tracking-[0.28em] text-rail-ink transition-opacity duration-(--dur-fact)', compact && 'opacity-0')}>ERZA</span>
        </div>
        <button type="button" className="rounded-box p-1 text-rail-muted hover:text-rail-ink lg:hidden" onClick={onClose} aria-label="Close menu"><X className="size-5" /></button>
      </div>

      <div className="px-2.5 pb-1">
        <RailItem icon={Search} label="Search" compact={compact} onClick={openPalette} kbd="Ctrl K" aria={{ label: 'Search and jump (Ctrl K)' }} tip={bind('Search · Ctrl K')} />
      </div>

      <div ref={scroller} className="rail-scroll min-h-0 flex-1 space-y-1 overflow-x-hidden overflow-y-auto px-2.5 pt-2 pb-4">
        {settingsRail ? <SettingsRail onBack={() => onGo(back.current, project?.id ?? null)} /> : <>
          {projects && <RailNew project={project} projects={projects} compact={compact} onGo={onGo} />}
          <ul aria-label="Main screens" className={cx('space-y-0.5', !compact && 'pt-1 pb-2')}>{primary.map(item)}</ul>
          {compact
            ? <><hr className="mx-2 my-2 border-rail-rule" /><RailProjectSlim projects={projects} project={project} onPick={onPick} onGo={onGo} bind={bind}>{screens}</RailProjectSlim></>
            : <RailProject projects={projects} project={project} developer={developer} onPick={onPick} onGo={onGo}>{screens}</RailProject>}
          {groups.map((g) => (
            <section key={g.id} aria-label={g.label}>
              {compact ? <hr className="mx-2 my-2 border-rail-rule" /> : <h2 className="px-2.5 pt-3 pb-1 text-label text-faint">{g.label}</h2>}
              <ul className="space-y-0.5">{g.views.map(item)}</ul>
            </section>
          ))}
          {more.length > 0 && (
            <section aria-label="More" className={cx(!compact && 'pt-2')}>
              {compact && <hr className="mx-2 my-2 border-rail-rule" />}
              <RailItem icon={MoreHorizontal} label="More" compact={compact} onClick={toggleMore} aria={{ expanded: moreOpen }} tip={bind('More')} />
              {moreOpen && (
                <ul ref={moreList} className="space-y-0.5">
                  {more.map(item)}
                  {!compact && (
                    <li>
                      <button type="button" role="switch" aria-checked={developer} onClick={() => setDeveloperTools(!developer)} title="Workflows, models, skills, connections and the code project tools"
                        className="flex h-9 w-full items-center gap-3 rounded-box px-2.5 text-start text-item text-rail-muted transition-colors hover:bg-rail-hover hover:text-rail-ink">
                        <Code2 aria-hidden strokeWidth={1.6} className="size-[21px] shrink-0" />
                        <span className="min-w-0 flex-1 truncate">Developer tools</span>
                        <span aria-hidden className="text-meta text-faint">{developer ? 'On' : 'Off'}</span>
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </section>
          )}
          <RailRecent view={view} compact={compact} onGo={onGo} />
        </>}
      </div>

      <div className="shrink-0 space-y-0.5 px-2.5 pb-3">
        <RailFooter compact={compact} health={health} healthError={healthError} theme={theme} onTheme={onTheme} onOpenSettings={() => onGo('settings')} quiet={view === 'home'} />
        <RailItem icon={Settings} label={settingsView.label} compact={compact} here={view === 'settings'} onClick={() => onGo('settings')} tip={bind(settingsView.label)} />
        {onCompact && (
          <div className="hidden lg:block">
            <RailItem icon={compact ? PanelLeftOpen : PanelLeftClose} label="Collapse" compact={compact} mirror onClick={() => onCompact(!compact)}
              aria={{ label: toggleLabel, expanded: !compact }} tip={bind(compact ? 'Show labels' : 'Hide labels')} />
          </div>
        )}
      </div>
    </nav>
  );
}
