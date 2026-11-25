import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import type { HealthResponse, HomeExtrasResponse, HomeResponse, ProjectListItem, SchedulesResponse } from '../../../../contracts/api.ts';
import { settings } from '../../shared/settings.ts';
import { HelpLink, Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { whileVisible } from '../../shared/visible.ts';
import { erzaState, useErzaState } from '../voice/index.ts';
import { ErzaStage, ErzaStrip } from './ErzaStage.tsx';
import { HomeConversation } from './HomeConversation.tsx';
import { stageLine } from './stageState.ts';
import { useMedia } from '../../shared/useMedia.ts';
import { useStageLine } from './useStageLine.ts';

// The page's own padding is 2rem a side on a wide screen and 1.5rem around the phone's top bar and tab bar.
// The stage drops below this width: her header strip stands in for the scene.
const WIDE = '(min-width: 760px)';
const FILL = 'h-[calc(100dvh-var(--topbar-h)-var(--dock-b)-3rem)] min-h-[28rem] lg:h-[calc(100dvh-4rem)]';

export function HomeView({ onGo, project, projects, health, onChanged, guide }: {
  onGo: (view: string, projectId?: string | null) => void; project: ProjectListItem | null; projects: ProjectListItem[] | null; health: HealthResponse | null; onChanged: () => Promise<void>; guide: boolean;
}) {
  const { data, error, reload } = useResource<HomeResponse>('/api/home');
  const mcp = useResource<HomeExtrasResponse>('/api/home/extras').data?.mcp ?? null;
  const schedules = useResource<SchedulesResponse>('/api/schedules').data ?? null;
  const wide = useMedia(WIDE);
  const state = useErzaState();
  const { aside, said, say, setSaid } = useStageLine();
  const [attending, setAttending] = useState(false);
  const attend = useCallback((title: string | null) => { setAttending(title !== null); if (title && erzaState() === 'idle') say(title); }, [say]);
  const root = useRef<HTMLDivElement>(null);
  const [band, setBand] = useState(0);
  const hasData = data !== null;
  useEffect(() => {
    const el = root.current, parent = el?.parentElement;
    if (!el || !parent) return;
    const measure = () => setBand(Math.max(0, Math.round((parent.clientWidth - el.clientWidth) / 2 - settings.homeStageBleedGapPx)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [hasData]);
  const busy = (data?.sessions.active.length ?? 0) > 0;
  useEffect(() => {
    if (!busy) return;
    return whileVisible(() => { void reload(); }, settings.homePollMs);
  }, [busy, reload]);

  if (!data) return error ? <Notice tone="bad" title="Could not load the workspace" onRetry={() => void reload()}>{error}</Notice> : <div className="min-h-[60vh] text-body text-muted" role="status">Loading the workspace…</div>;

  return (
    <div ref={root} className={`relative isolate mx-auto flex w-full max-w-[var(--home-stage-max)] flex-col ${FILL}`} style={{ '--home-stage-max': `${settings.homeStageMaxPx}px`, '--home-col': `${settings.homeColumnMaxPx}px`, '--band': `${band}px` } as CSSProperties}>
      <h1 className="sr-only">ERZA</h1>
      <p role="status" aria-live="polite" className="sr-only">{aside}</p>
      {wide ? <ErzaStage line={stageLine(state, said, aside)} attending={attending} /> : <ErzaStrip caption={stageLine(state, said, aside) ?? said} />}
      <div className="absolute end-1 top-0 z-10"><HelpLink /></div>
      <div className="home-chat flex min-h-0 flex-1 flex-col">
        <HomeConversation data={data} mcp={mcp} schedules={schedules} project={project} projects={projects} health={health} guide={guide} onGo={onGo} onChanged={onChanged}
          onAnswer={setSaid} onSay={say} onAttend={attend} />
      </div>
    </div>
  );
}
