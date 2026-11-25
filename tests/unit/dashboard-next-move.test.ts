import { describe, expect, it } from 'vitest';
import type { DashboardLayer } from '../../contracts/api.ts';
import { nextMove } from '../../web/src/features/dashboard/nextMove.ts';

const fix = (view: string) => ({ label: `Open ${view}`, view, projectId: null });
const layer = (id: DashboardLayer['id'], state: DashboardLayer['state'], withFix = true): DashboardLayer =>
  ({ id, state, summary: `${id} ${state}`, facts: [], missing: `${id} why`, fix: withFix ? fix(id) : null });
const idle = { running: 0, waiting: 0, waitingSince: null, projects: [] };

describe('nextMove', () => {
  it('puts an agent waiting on you before any setup layer', () => {
    const move = nextMove([layer('identity', 'empty')], { ...idle, waiting: 2 });
    expect(move).toMatchObject({ title: '2 agents wait for your answer', fix: { view: 'inbox' }, layer: null });
  });

  it('takes the first layer with a problem before the first one not set up', () => {
    const move = nextMove([layer('identity', 'empty'), layer('context', 'ready'), layer('skills', 'attention')], idle);
    expect(move).toMatchObject({ title: 'skills attention', why: 'skills why', layer: 'skills' });
  });

  it('falls back to the first layer not set up, and skips layers with no fix', () => {
    expect(nextMove([layer('identity', 'attention', false), layer('memory', 'empty')], idle)).toMatchObject({ layer: 'memory' });
  });

  it('offers nothing when everything is ready', () => {
    expect(nextMove([layer('identity', 'ready'), layer('context', 'ready')], idle)).toBeNull();
  });
});
