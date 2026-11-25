import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProviderDescriptor, SessionEvent } from '../../contracts/api.ts';
import { parseReport } from '../../server/src/features/harness/workflow.ts';
import { ProjectRegistry } from '../../server/src/features/projects/registry.ts';
import { parseSessionRecord } from '../../server/src/features/sessions/history.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { Workspaces } from '../../server/src/features/workspace/index.ts';
import { appendEvents, toTimeline } from '../../web/src/features/sessions/timeline.ts';
import { parseEventLine, takeLines } from '../../web/src/shared/ndjson.ts';
import { lookOf, STATUS } from '../../web/src/shared/status.ts';
import { tempDir } from '../support/fixture.ts';

const report = {
  repository: 'r', generated: 'now', branch: 'main', head: 'abc', kit: 'v',
  doctor: { passed: true, errors: [], warnings: [], checked: {} },
  tasks: [{ id: 'S-001/T-001', title: 't', state: 'review', owner: 'a', evidence: { status: 'fresh', when: null, recorded: null, current: null }, tokens: null, budget: null }],
  handoff: [], verification: null,
  knowledge: { files: 1, lines: 1, unreachable: [], largest: [], maxLines: null },
  hooks: [],
};

describe('external data at the harness boundary', () => {
  it('accepts a report with fields this version does not know, and drops them', () => {
    const parsed = parseReport(JSON.stringify({ ...report, futureSection: { x: 1 }, tasks: [{ ...report.tasks[0], priority: 'high' }], doctor: { ...report.doctor, durationMs: 12 } }));
    expect(parsed.tasks[0].id).toBe('S-001/T-001');
    expect(parsed).not.toHaveProperty('futureSection');
    expect(parsed.tasks[0]).not.toHaveProperty('priority');
  });
  it('refuses a report whose required parts are the wrong shape, with a reason', () => {
    expect(() => parseReport(JSON.stringify({ ...report, doctor: { passed: 'yes' } }))).toThrow(/does not understand: doctor\.passed/);
    expect(() => parseReport(JSON.stringify({ ...report, knowledge: null }))).toThrow(/knowledge/);
  });
});

const descriptor = (id: string, modes: string[]): ProviderDescriptor => ({
  id, name: id, modes: modes.map((value) => ({ value, label: value, note: '' })), defaultMode: modes[0],
  capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false }, notes: [], notice: null,
});
const known = new Map([['claude', descriptor('claude', ['default', 'acceptEdits', 'plan'])], ['codex', descriptor('codex', ['read-only', 'workspace-write'])]]);
const base = { id: 's1', provider: 'claude', projectId: 'p', projectName: 'p', root: '/r', title: 't', status: 'completed', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', providerSessionId: 'x', model: null, turn: 1, droppedEvents: 0, events: [] };

describe('session history read back from disk', () => {
  it('reads records written before modes were per provider', () => {
    const old = { ...base, options: { permissionMode: 'plan', sandboxMode: 'read-only' } };
    expect(parseSessionRecord(old, known)?.mode).toBe('plan');
    expect(parseSessionRecord({ ...old, provider: 'codex', options: { permissionMode: 'default', sandboxMode: 'workspace-write' } }, known)?.mode).toBe('workspace-write');
    expect(parseSessionRecord(old, known)).not.toHaveProperty('options');
  });
  it('turns an unknown status into interrupted and drops events without their envelope', () => {
    const r = parseSessionRecord({ ...base, status: 'teleporting', events: [{ kind: 'text', text: 'ok', seq: 1, at: 'a', turn: 1 }, { kind: 'text' }, null, 'x'] }, known);
    expect(r?.status).toBe('interrupted');
    expect(r?.events).toHaveLength(1);
  });
  it('never continues with a mode the provider does not offer, whatever the file says', () => {
    expect(parseSessionRecord({ ...base, mode: 'bypassPermissions' }, known)?.mode).toBe('default');
    expect(parseSessionRecord({ ...base, provider: 'codex', mode: 'danger-full-access' }, known)?.mode).toBe('read-only');
    expect(parseSessionRecord({ ...base, provider: 'codex', options: { permissionMode: 'default' } }, known)?.mode).toBe('read-only');
    expect(parseSessionRecord({ ...base, mode: 'acceptEdits' }, known)?.mode).toBe('acceptEdits');
  });
  it('keeps a session from a runtime this bridge no longer has, and rejects a record without identity', () => {
    expect(parseSessionRecord({ ...base, provider: 'retired', mode: 'fast' }, known)).toMatchObject({ provider: 'retired', mode: 'fast' });
    expect(parseSessionRecord({ ...base, id: '' }, known)).toBeNull();
    expect(parseSessionRecord('garbage', known)).toBeNull();
  });
});

const registryAt = (dir: string) => { const store = new Store(dir); return new ProjectRegistry(store, new Workspaces(store), loadConfig({ ACC_DATA_DIR: dir })); };

describe('the project registry file', () => {
  it('moves an unreadable registry aside instead of failing to start, and never overwrites it', () => {
    const dir = tempDir('registry');
    fs.writeFileSync(path.join(dir, 'projects.json'), '{ "projects": [ {"id": "a", "path"');
    const registry = registryAt(dir);
    expect(registry.list()).toEqual([]);
    expect(registry.recovered).toMatch(/projects\.json\.unreadable-\d+$/);
    expect(fs.readFileSync(registry.recovered!, 'utf8')).toContain('"path"');
  });
  it('keeps fields a later version added, and keeps a copy of the file before dropping entries it cannot read', () => {
    const dir = tempDir('registry');
    const original = JSON.stringify({ version: 9, projects: [{ id: 'a', path: dir, name: 'a', addedAt: 'x', pinned: true }, { id: 'b' }, 42] });
    fs.writeFileSync(path.join(dir, 'projects.json'), original);
    const registry = registryAt(dir);
    expect(registry.list()).toMatchObject([{ id: 'a', path: dir, name: 'a', addedAt: 'x', pinned: true, kind: 'software', items: [], enabledSkills: [] }]);
    expect(registry.list()).toHaveLength(1);
    expect(fs.readFileSync(registry.recovered!, 'utf8')).toBe(original);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'projects.json'), 'utf8'))).toMatchObject({ version: 9, projects: [{ id: 'a', pinned: true }] });
  });
  it('files a project under an area, kept on rewrite, and clears it with an empty one', () => {
    const dir = tempDir('registry');
    const folder = tempDir('area-project');
    const registry = registryAt(dir);
    const { id } = registry.add(folder);
    expect(registry.update(id, { area: '  Esports  ' }).area).toBe('Esports');
    expect(registryAt(dir).get(id)?.area).toBe('Esports');
    expect(() => registry.update(id, { area: 7 })).toThrow(/area must be text/);
    expect(registry.update(id, { area: '' }).area).toBeUndefined();
  });
  it('keeps aside a registry of the wrong shape instead of overwriting it on the next registration', () => {
    const dir = tempDir('registry');
    fs.writeFileSync(path.join(dir, 'projects.json'), '{"projects":"not a list"}');
    const registry = registryAt(dir);
    expect(registry.list()).toEqual([]);
    expect(fs.readFileSync(registry.recovered!, 'utf8')).toBe('{"projects":"not a list"}');
    const clean = tempDir('registry');
    expect(registryAt(clean).recovered).toBeNull();
  });
});

describe('configuration defaults', () => {
  it('finds the built web app from its own location, wherever the bridge is started', () => {
    expect(loadConfig({}).webDist).toBe(path.resolve(import.meta.dirname, '../../web/dist'));
  });
  it('rejects a tunable that is not a positive integer', () => {
    expect(() => loadConfig({ ACC_PROMPT_LIMIT_CHARS: '0' })).toThrow(/ACC_PROMPT_LIMIT_CHARS/);
    expect(() => loadConfig({ ACC_STREAM_PING_MS: 'soon' })).toThrow(/ACC_STREAM_PING_MS/);
  });
});

const ev = (seq: number, body: Record<string, unknown>) => ({ seq, at: '2026-01-01T00:00:00Z', turn: 1, ...body }) as SessionEvent;

describe('the session stream in the browser', () => {
  it('parses event lines and skips keep-alives, malformed lines and envelope-less objects', () => {
    expect(parseEventLine('{"kind":"text","text":"hi","seq":3,"at":"a","turn":1}')).toMatchObject({ kind: 'text', seq: 3 });
    for (const bad of ['', '   ', '{"kind":"ping","at":"a"}', '{not json', '42', 'null', '{"kind":"text"}', '{"seq":1}']) expect(parseEventLine(bad)).toBeNull();
  });
  it('splits a growing buffer into complete lines and keeps the rest', () => {
    expect(takeLines('a\nb\nc')).toEqual({ lines: ['a', 'b'], rest: 'c' });
    expect(takeLines('a\n')).toEqual({ lines: ['a'], rest: '' });
    expect(takeLines('')).toEqual({ lines: [], rest: '' });
  });
  it('appends only newer events, so a reconnect or repeated chunk adds nothing twice', () => {
    const held = [ev(1, { kind: 'text', text: 'a' }), ev(2, { kind: 'text', text: 'b' })];
    expect(appendEvents(held, [ev(2, { kind: 'text', text: 'b' }), ev(3, { kind: 'text', text: 'c' })]).map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(appendEvents(held, [ev(1, { kind: 'text', text: 'a' })])).toBe(held);
  });
  it('folds a tool call with its result and an approval with its latest state', () => {
    const items = toTimeline([
      ev(1, { kind: 'tool', phase: 'call', toolId: 't', name: 'Write', summary: 'a.txt' }),
      ev(2, { kind: 'approval', approvalId: 'p', tool: 'Write', summary: 'a.txt', state: 'pending' }),
      ev(3, { kind: 'status', status: 'awaiting-approval' }),
      ev(4, { kind: 'approval', approvalId: 'p', tool: 'Write', summary: 'a.txt', state: 'allowed' }),
      ev(5, { kind: 'tool', phase: 'result', toolId: 't', name: '', summary: '', output: 'done' }),
      ev(6, { kind: 'mystery', payload: 1 }),
    ]);
    expect(items.map((i) => i.type)).toEqual(['tool', 'approval', 'event']);
    expect(items[0]).toMatchObject({ done: true, output: 'done', name: 'Write' });
    expect(items[1]).toMatchObject({ event: { state: 'allowed' } });
  });
  it('keeps tool calls of different turns apart even when a runtime reuses the same item id', () => {
    const turn = (n: number, seq: number, body: Record<string, unknown>) => ({ ...ev(seq, body), turn: n }) as SessionEvent;
    const items = toTimeline([
      turn(1, 1, { kind: 'tool', phase: 'call', toolId: 'item_1', name: 'command', summary: 'git status' }),
      turn(1, 2, { kind: 'tool', phase: 'result', toolId: 'item_1', name: 'command', summary: 'git status', output: 'clean' }),
      turn(2, 3, { kind: 'tool', phase: 'call', toolId: 'item_1', name: 'command', summary: 'npm test' }),
    ]);
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ summary: 'npm test', done: false });
  });
  it('shows a state word it does not know as itself, marked unknown, instead of failing', () => {
    expect(lookOf(STATUS, 'verified')).toBe(STATUS.verified);
    expect(lookOf(STATUS, 'half-baked')).toMatchObject({ label: 'Half baked', tone: 'neutral' });
    expect(lookOf(STATUS, undefined)).toMatchObject({ label: 'Unknown' });
    expect(lookOf(STATUS, 'toString')).toMatchObject({ label: 'ToString', tone: 'neutral' });
  });
});
