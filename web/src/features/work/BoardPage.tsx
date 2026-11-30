import { ListTree, Plus, SlidersHorizontal } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { type ProjectListItem, type SessionsResponse } from '../../../../contracts/api.ts';
import type { ReviewQueue } from '../../../../contracts/agile.ts';
import type { BoardCardRow, CardSort } from '../../../../contracts/board.ts';
import { Combobox } from '../../shared/Combobox.tsx';
import { clearBoardPersona, readBoardPersona } from '../../shared/draft.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, INPUT, Notice, Skeleton, Tabs, cx } from '../../shared/ui.tsx';
import { WorkNav, WorkPage, useWorkLinks, workHref } from './nav/index.ts';
import { RoundStrip } from './RoundStrip.tsx';
import { useResource } from '../../shared/useResource.ts';
import { whileVisible } from '../../shared/visible.ts';
import { assigneeKey, isAuto, useAgentChoices } from './agentChoices.ts';
import { boardApi } from './boardApi.ts';
import { BoardColumns } from './BoardColumns.tsx';
import { CardPanel } from './CardPanel.tsx';
import type { TileContext } from './CardTile.tsx';
import { COLUMNS, isWaiting } from './columns.ts';
import { ExchangePanel } from './exchange/index.ts';
import { FromKit } from './FromKit.tsx';
import { useDeveloperTools } from '../../shared/developerTools.ts';
import { FilterBar, filterCount, filtering, NO_FILTERS, toQuery, type BoardFilters } from './FilterBar.tsx';
import { ListView } from './ListView.tsx';
import { queuePath } from './agileApi.ts';
import { ReviewMeter } from './ReviewMeter.tsx';
import { prefixOf } from './prefix.ts';
import { ProposalList } from './ProposalList.tsx';
import { sessionLine } from './sessionLine.ts';
import { LimitNotice, OpenEpicNotice, RemoveNotice, StartAll, UncommittedNotice, WaitingNotice } from './StartAll.tsx';
import { TableView } from './TableView.tsx';
import { useBoard } from './useBoard.ts';
import { useBoardShortcuts, type BoardView } from './useBoardShortcuts.ts';
import { StudyNotice, useStudyGate } from '../what-runs/index.ts';
import { useCardActions } from './useCardActions.ts';
import { SampleBadge } from '../sample/index.ts';

type Go = (view: string, projectId?: string | null) => void;
const VIEW_KEY = 'acc-board-view';
const SETTINGS_KEY = 'acc-board-settings';
const VIEWS: BoardView[] = ['board', 'list', 'table'];
const readView = (): BoardView => { try { const v = localStorage.getItem(VIEW_KEY); return VIEWS.includes(v as BoardView) ? (v as BoardView) : 'board'; } catch { return 'board'; } };

export function BoardPage({ project, onChanged, onGo, card }: { project: ProjectListItem; onChanged: () => Promise<void>; onGo: Go; card: string | null }) {
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [view, setViewState] = useState<BoardView>(readView);
  const [filters, setFilters] = useState<BoardFilters>(NO_FILTERS);
  const [sort, setSort] = useState<CardSort>('position');
  const [settingsOpen, setSettingsState] = useState(() => { try { return localStorage.getItem(SETTINGS_KEY) === '1'; } catch { return false; } });
  const setSettingsOpen = (on: boolean) => { setSettingsState(on); try { localStorage.setItem(SETTINGS_KEY, on ? '1' : '0'); } catch { /* the choice lasts this visit */ } };
  const [goalAsked, setGoalAsked] = useState(false);
  const developer = useDeveloperTools();
  const panel = useId();
  const [openId, setOpenId] = useState<string | null>(card);
  useEffect(() => { if (card) setOpenId(card); }, [card]);
  const [cursor, setCursor] = useState<string | null>(null);
  const hint = useId();
  const prefix = prefixOf(project.name);
  const { choices, personas } = useAgentChoices(project.id);
  const [chosen, setChosen] = useState<string | null>(() => { const id = readBoardPersona(); return id ? `persona:${id}` : null; });
  useEffect(clearBoardPersona, []);
  const picked = choices.find((c) => c.value === chosen) ?? choices[0] ?? null;

  const links = useWorkLinks(project.id);
  const fetched = useBoard(project.id, { ...toQuery(filters), sort: view === 'board' ? 'position' : sort });
  const roundIds = filters.round === '1' && links.running ? new Set(links.running.cardIds) : null;
  const board = { ...fetched, cards: fetched.cards.filter((c) => c.kind !== 'epic' && (!roundIds || roundIds.has(c.id))) };
  const sessions = useResource<SessionsResponse>(`/api/sessions?projectId=${encodeURIComponent(project.id)}`);
  const byId = new Map((sessions.data?.sessions ?? []).map((s) => [s.id, s]));
  const running = board.cards.some((c) => c.status === 'in_progress');
  const queue = useResource<ReviewQueue>(queuePath(project.id));
  const [now, setNow] = useState(() => Date.now());
  const reload = async () => { await Promise.all([board.reload(), onChanged(), queue.reload()]); };
  const latest = useRef({ reload: board.reload, onChanged, sessions: sessions.reload, queue: queue.reload });
  latest.current = { reload: board.reload, onChanged, sessions: sessions.reload, queue: queue.reload };
  useLiveRefresh(['board-changed'], () => { void queue.reload(); });
  useEffect(() => {
    if (!running) return;
    // While a card is in progress the board follows its session, so the card moves on without a reload.
    return whileVisible(() => { setNow(Date.now()); void latest.current.sessions(); void latest.current.reload(); void latest.current.queue(); void latest.current.onChanged(); }, settings.homePollMs);
  }, [running]);

  const seen = useRef(new Set<string>());
  for (const c of board.cards) for (const l of c.labels) seen.current.add(l);
  const assignees = useMemo(() => [{ value: 'person', label: 'Me' }, ...choices.filter((c) => !isAuto(c)).map((c) => ({ value: c.value.startsWith('persona:') ? c.value : `agent:${c.value}`, label: c.label }))], [choices]);
  const nameOf = (c: BoardCardRow) => (c.assignee ? assignees.find((a) => a.value === assigneeKey(c.assignee))?.label ?? null : null);
  const lastSession = (c: Pick<BoardCardRow, 'sessionIds'>) => byId.get(c.sessionIds.at(-1) ?? '');

  const study = useStudyGate(project.id, onGo);
  const actions = useCardActions({
    gate: study.ask,
    projectId: project.id, prefix, isolate: project.kind === 'software', choices, picked, personas, ranAs: (c) => lastSession(c)?.persona?.id, reload, onGo,
    onGone: (id) => setOpenId((open) => (open === id ? null : open)), onOpen: setOpenId, queue: queue.data,
  });
  const ctx: TileContext = {
    prefix, actions, picked, choices, links, assignee: nameOf, hint, open: setOpenId, openId, cursor,
    said: (c) => (isWaiting(c.status) ? null : sessionLine(lastSession(c), now, c.sessionIds.reduce((n, id) => n + (byId.get(id)?.filesWritten ?? 0), 0))),
    waitsFor: (c) => board.cards.filter((o) => c.blockedBy.includes(o.id) && o.status !== 'done').map((o) => `${prefix}-${o.number}`),
  };

  const closeCard = () => { setOpenId(null); if (card) window.location.replace(workHref(project.id)); };
  const ordered = view === 'board' ? COLUMNS.flatMap((col) => board.cards.filter((c) => col.holds.includes(c.status))) : board.cards;
  const setView = (v: BoardView) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* the choice lasts this visit */ } };
  useBoardShortcuts({ ids: ordered.map((c) => c.id), cursor, setCursor, open: setOpenId, close: closeCard, openId, setView, search: () => { setSettingsOpen(true); requestAnimationFrame(() => document.querySelector<HTMLInputElement>('main input[data-search]')?.focus()); } });

  const add = async () => {
    setAdding(true); setAddError(null);
    try { await boardApi.addText(project.id, text); setText(''); await reload(); } catch (e) { setAddError((e as Error).message); } finally { setAdding(false); }
  };
  const move = (c: BoardCardRow, status: BoardCardRow['status'], beforeId?: string) => actions.moveTo(c, status, beforeId);
  const reviewFull = !!queue.data && queue.data.limit > 0 && queue.data.count >= queue.data.limit;
  const error = actions.error ?? addError ?? board.error;

  return (
    <>
    <WorkPage projectId={project.id} page="board" nav={developer} title={<>Board{project.sample && <> <SampleBadge /></>}</>} sub="Add what needs doing. Start a card and an agent works on it; you review it and mark it done.">
      {study.study && <StudyNotice onGo={onGo} />}
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      <WaitingNotice actions={actions} />
      <OpenEpicNotice actions={actions} />
      <RemoveNotice actions={actions} />
      <LimitNotice actions={actions} />
      <UncommittedNotice actions={actions} />
      {board.notice && <Notice tone="warn" title="This board is read-only for now">{board.notice}</Notice>}
      <div className="flex flex-wrap items-center gap-2">
      <form className="flex min-w-0 max-w-2xl flex-[1_1_20rem] gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void add(); }}>
        <label className="min-w-0 flex-1"><span className="sr-only">New card, one per piece of work</span>
          <input data-new-card value={text} onChange={(e) => setText(e.target.value)} dir="auto" placeholder="What needs doing?" className={cx(INPUT, 'bidi')} />
        </label>
        <Button type="submit" tone="primary" icon={Plus} busy={adding} disabled={!text.trim()}>Add</Button>
      </form>
        <StartAll projectId={project.id} cards={board.cards} actions={actions} prefix={prefix} hasAgent={!!picked} reload={reload} />
        {filtering(filters) && <Button tone="quiet" onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>}
        <Button tone="quiet" icon={SlidersHorizontal} data-board-settings aria-expanded={settingsOpen} aria-controls={panel} onClick={() => setSettingsOpen(!settingsOpen)}>
          Board settings{filterCount(filters) > 0 && <span className="rounded-full bg-bubble-hi px-1.5 text-label font-semibold text-ink">{filterCount(filters)}<span className="sr-only"> filters on</span></span>}
        </Button>
      </div>
      {settingsOpen && <section id={panel} aria-label="Board settings" className="space-y-4 rounded-panel bg-bubble p-4">
      {!developer && <WorkNav projectId={project.id} current="board" />}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs label="Board views" value={view} onChange={setView} tabs={[{ value: 'board', label: 'Board' }, { value: 'list', label: 'List' }, { value: 'table', label: 'Table' }]} />
        <div className="flex flex-wrap items-center gap-2">
          <Button tone="quiet" icon={ListTree} onClick={() => setGoalAsked(true)}>Break a goal into cards</Button>
          <ExchangePanel projectId={project.id} reload={reload} />
        </div>
      </div>
      <FilterBar filters={filters} onChange={setFilters} labels={[...seen.current].sort()} assignees={assignees} roundRunning={!!links.running} />
      {choices.length > 0 && (
        <div className="flex max-w-md flex-wrap items-center gap-x-2 gap-y-1 text-note text-muted">
          <span className="shrink-0">Start sends work to</span>
          <Combobox label="Agent" value={picked?.value ?? ''} onChange={setChosen} placeholder="Find an agent or a persona…" className="min-w-[12rem] flex-1"
            options={choices} buttonClassName="rounded-full border-rule bg-bubble text-ink hover:bg-bubble-hi" />
          <a href={`#/personas/${project.id}`} className="inline-flex min-h-[44px] shrink-0 items-center underline">Manage where personas work</a>
        </div>
      )}
      <FromKit projectId={project.id} onMade={reload} onError={setAddError} onGo={onGo} />
      {!reviewFull && <ReviewMeter queue={queue.data} rows={board.cards} prefix={prefix} open={setOpenId} />}
      </section>}
      {links.running && <RoundStrip projectId={project.id} round={links.running} />}
      {reviewFull && <ReviewMeter queue={queue.data} rows={board.cards} prefix={prefix} open={setOpenId} />}
      <ProposalList projectId={project.id} rows={fetched.cards} prefix={prefix} open={setOpenId} changed={reload} goalAsked={goalAsked} onGoalDone={() => setGoalAsked(false)} />
      <div className={cx('grid items-start gap-6', openId && 'xl:grid-cols-[minmax(0,1fr)_26rem]')}>
        <div className="min-w-0">
          {!board.loaded ? <Skeleton rows={4} /> : view === 'board' ? <BoardColumns cards={board.cards} ctx={ctx} onMove={move} />
            : view === 'list' ? <ListView cards={board.cards} ctx={ctx} /> : <TableView cards={board.cards} ctx={ctx} sort={sort} onSort={setSort} />}
        </div>
        {openId && <CardPanel projectId={project.id} cardId={openId} rows={fetched.cards} ctx={ctx} assignees={assignees} onClose={closeCard} onOpen={setOpenId} changed={reload} />}
      </div>
    </WorkPage>
    {study.dialog}
    </>
  );
}
