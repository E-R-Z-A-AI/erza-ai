import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../../server/src/features/events/index.ts';
import { watchReportRefresh } from '../../server/src/features/harness/index.ts';

const dirs: string[] = [];
const kitProject = (withKit: boolean) => {
  const root = mkdtempSync(join(tmpdir(), 'rr-'));
  dirs.push(root);
  if (withKit) { mkdirSync(join(root, '.claude/scripts/workflow'), { recursive: true }); writeFileSync(join(root, '.claude/scripts/workflow/workflow.ps1'), ''); }
  return root;
};
afterEach(() => { vi.useRealTimers(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const settle = (bus: EventBus, projectId: string) => bus.emit({ name: 'session-settled', projectId, sessionId: 's', status: 'idle' as never, unattended: false });

describe('report refresh after a session settles', () => {
  it('reads once per burst and skips projects without the kit', () => {
    vi.useFakeTimers();
    const kit = kitProject(true);
    const plain = kitProject(false);
    const bus = new EventBus();
    const read = vi.fn();
    watchReportRefresh({ debounceMs: 5000, on: (l) => bus.on(l), project: (id) => ({ id, path: id === 'k' ? kit : plain }), read });
    settle(bus, 'k'); settle(bus, 'k'); settle(bus, 'p');
    expect(read).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith('k', kit);
    settle(bus, 'k');
    vi.advanceTimersByTime(5000);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
