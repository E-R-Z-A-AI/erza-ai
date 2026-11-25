import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardCardRow, BoardQuery, CardStatus } from '../../../../contracts/board.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { boardApi, queryString } from './boardApi.ts';

const LIVE = ['board-changed'] as const;

export interface BoardData { cards: BoardCardRow[]; counts: Record<CardStatus, number> | null; notice: string | null; error: string | null; loaded: boolean }

// Every page of the filtered board; a late answer for an earlier filter is dropped.
export function useBoard(projectId: string, query: BoardQuery): BoardData & { reload: () => Promise<void> } {
  const [data, setData] = useState<BoardData>({ cards: [], counts: null, notice: null, error: null, loaded: false });
  const run = useRef(0);
  const key = `${projectId}?${queryString(query)}`;
  const latest = useRef(query);
  latest.current = query;

  const reload = useCallback(async () => {
    const mine = ++run.current;
    try {
      const cards: BoardCardRow[] = [];
      let after: string | undefined;
      let counts: BoardData['counts'] = null;
      let notice: string | null = null;
      do {
        const page = await boardApi.list(projectId, { ...latest.current, ...(after ? { after } : {}) });
        cards.push(...page.cards);
        counts = page.counts;
        notice = page.notice ?? null;
        after = page.next ?? undefined;
      } while (after);
      if (mine === run.current) setData({ cards, counts, notice, error: null, loaded: true });
    } catch (e) {
      if (mine === run.current) setData((d) => ({ ...d, error: (e as Error).message, loaded: true }));
    }
  }, [projectId]);

  useEffect(() => { void reload(); }, [reload, key]);
  useLiveRefresh(LIVE, () => { void reload(); });
  return { ...data, reload };
}
