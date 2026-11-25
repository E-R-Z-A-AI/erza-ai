import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AuditResponse, StreamCloseResponse, StreamStates } from '../../contracts/api.ts';
import { KIT_TASK_DONE } from '../../contracts/board.ts';
import { makeApp } from '../support/app.ts';
import { contract, git, handoff, harnessRepo, KIT, removeTree } from '../support/fixture.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

const write = (root: string, rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };

function project() {
  const root = harnessRepo('streams');
  dirs.push(root);
  contract(root, 'S-001-checkout/T-001-cart', { id: 'T-001', scope: 'S-001', title: 'Cart', state: KIT_TASK_DONE });
  contract(root, 'S-001-checkout/T-003-refund', { id: 'T-003', scope: 'S-001', title: 'Refund', state: KIT_TASK_DONE });
  handoff(root, 'checkout', { status: 'open', owner: 'sara', paths: '[src/app/**]', next: 'finish S-001/T-001 and T-003', updated: '2026-01-01' });
  handoff(root, 'docs-only', { status: 'open', owner: 'sara', paths: '[docs/**]', next: 'write the guide', updated: '2026-01-01' });
  handoff(root, 'old-export', { status: 'open', owner: 'omar', paths: '[src/export/**]', next: 'export', updated: '2026-01-01' });
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'streams and tasks');
  write(root, 'src/app/main.py', 'print("tax")\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'Cart uses the new table');
  git(root, 'rm', '-q', '.agents/handoff/old-export.md');
  git(root, 'commit', '--no-verify', '-qm', 'Retire the export stream');
  return root;
}

describe('handoff stream state routes', () => {
  it('report which streams look finished and what was closed lately, without changing any file', async () => {
    const app = makeApp({ ACC_KIT_DIR: KIT });
    const root = project();
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
    const before = git(root, 'status', '--porcelain');

    const states = await app.json<StreamStates>(`/api/projects/${id}/harness/streams`);
    expect(states.status).toBe(200);
    const checkout = states.body.looks.find((l) => l.id === 'checkout')!;
    expect(checkout.finished).toBe(true);
    expect(checkout.line).toBe('Looks finished: T-001 and T-003 are accepted, 2 commits since.');
    expect(checkout.latest?.subject).toBe('Cart uses the new table');
    expect(states.body.looks.find((l) => l.id === 'docs-only')).toMatchObject({ finished: false, commits: 0 });
    expect(states.body.closed).toEqual([expect.objectContaining({ id: 'old-export', subject: 'Retire the export stream', uncommitted: false })]);
    expect(states.body.closedDays).toBe(app.config.handoffClosedDays);
    expect(git(root, 'status', '--porcelain')).toBe(before);
  });

  it('close a stream only with a confirm, through the kit, and audit it as a person action', async () => {
    const app = makeApp({ ACC_KIT_DIR: KIT });
    const root = project();
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;
    const url = `/api/projects/${id}/harness/streams/checkout/close`;

    expect((await app.json(url, { method: 'POST', body: {} })).status).toBe(428);
    expect(fs.existsSync(path.join(root, '.agents/handoff/checkout.md'))).toBe(true);
    expect((await app.json(`/api/projects/${id}/harness/streams/nope/close`, { method: 'POST', body: { confirm: true } })).status).toBe(404);
    expect((await app.json(`/api/projects/${id}/harness/streams/..%2Fescape/close`, { method: 'POST', body: { confirm: true } })).status).toBeGreaterThanOrEqual(400);

    const done = await app.json<StreamCloseResponse>(url, { method: 'POST', body: { confirm: true } });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ id: 'checkout', removed: true, committed: false });
    expect(fs.existsSync(path.join(root, '.agents/handoff/checkout.md'))).toBe(false);
    expect(git(root, 'log', '-1', '--format=%s').trim()).toBe('Retire the export stream');

    const rows = (await app.json<AuditResponse>(`/api/audit?area=harness&projectId=${id}`)).body.rows;
    expect(rows).toContainEqual(expect.objectContaining({ actor: 'person', action: 'handoff stream closed', detail: 'checkout', outcome: 'removed' }));

    const states = await app.json<StreamStates>(`/api/projects/${id}/harness/streams`);
    expect(states.body.closed.map((c) => [c.id, c.uncommitted])).toEqual(expect.arrayContaining([['checkout', true], ['old-export', false]]));
    expect(states.body.looks.some((l) => l.id === 'checkout')).toBe(false);
  });
});
