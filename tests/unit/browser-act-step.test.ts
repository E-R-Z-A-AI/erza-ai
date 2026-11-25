import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import type { BrowserRun, BrowserStepRequest, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import type { NodeContext } from '../../server/src/features/workflows/engine/steps.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import { diffManifests } from '../../server/src/features/workflows/permissions/diff.ts';
import { manifestOf } from '../../server/src/features/workflows/permissions/manifest.ts';
import { nodeInfo } from '../../server/src/features/workflows/registry.ts';
import { anything, straight } from '../../server/src/features/workflows/nodes/sample.ts';

const mod = ALL_MODULES.find((m) => m.spec.type === 'browser.act')!;
const scope = { kind: 'personal', id: 'me' } as never;
const page = { url: 'https://shop.example/', title: 'Shop', status: 200, content: 'Order' };
const cfg = { url: 'https://shop.example/', actions: [{ do: 'click', target: { role: 'button', name: 'Pay now' } }], output: 'out' };
const NEEDS = { index: 0, summary: 'click the button the page labels [Pay now] on shop.example (action 1) — this looks like a payment' };

function ctxFor(config: Record<string, unknown>, bindings: Partial<RuntimeBindings>, resume?: unknown): NodeContext {
  return {
    node: { id: 'n', type: 'browser.act', config }, bindings, signal: new AbortController().signal,
    request: { runId: 'r', nodeId: 'n', attempt: 1, scope, runAs: 'me', projectId: 'p1', signal: new AbortController().signal, emit: () => {} },
    evaluate: () => '', ...(resume ? { resume } : {}),
  } as unknown as NodeContext;
}

describe('the browser.act step', () => {
  it('a sensitive action parks the step in the Inbox, with what was asked kept as its state', async () => {
    const browser: BrowserRun = async () => ({ ...page, content: '', needs: NEEDS });
    const out = await mod.step.run(ctxFor(cfg, { browser }));
    expect(out.port).toBeNull();
    expect(out.park?.state).toEqual(NEEDS);
    expect(out.park?.interrupt.question).toContain('Pay now');
    expect(out.park?.interrupt.allowed).toEqual(['approve', 'reject']);
  });

  it('approved: runs again naming the one allowed action; rejected: takes the rejected port and opens no page', async () => {
    const seen: BrowserStepRequest[] = [];
    const browser: BrowserRun = async (req) => { seen.push(req); return page; };
    const ok = await mod.step.run(ctxFor(cfg, { browser }, { state: NEEDS, decision: { kind: 'approve', by: 'me' } }));
    expect(seen[0]).toMatchObject({ approved: NEEDS, actions: cfg.actions, projectId: 'p1' });
    expect(ok.writes).toEqual({ out: page });
    const no = await mod.step.run(ctxFor(cfg, { browser }, { state: NEEDS, decision: { kind: 'reject', by: 'me' } }));
    expect(no.port).toBe('rejected');
    expect(seen).toHaveLength(1);
  });

  it('refuses a secret in typed text: a saved sign-in is never a step value', async () => {
    const browser: BrowserRun = async () => page;
    const typed = { ...cfg, actions: [{ do: 'type', target: { label: 'Password' }, text: '{{secret.BANK}}' }] };
    await expect(mod.step.run(ctxFor(typed, { browser }))).rejects.toThrow(/no secret/);
  });

  it('checks its config: one way to name an element, a bounded list of actions', () => {
    expect(mod.spec.config.safeParse(cfg).success).toBe(true);
    expect(mod.spec.config.safeParse({ ...cfg, actions: [{ do: 'click', target: { role: 'button', label: 'x' } }] }).success).toBe(false);
    expect(mod.spec.config.safeParse({ ...cfg, actions: [{ do: 'click', target: { name: 'x' } }] }).success).toBe(false);
    expect(mod.spec.config.safeParse({ ...cfg, actions: [{ do: 'evaluate', code: 'x' }] }).success).toBe(false);
    expect(mod.traits).toMatchObject({ browser: true, needs: ['network'], untrusted: true, exportable: false });
    expect(nodeInfo(true, false).some((n) => n.type === 'browser.act')).toBe(false);
  });
});

describe('the browser profile in the workflow permission manifest (spec 23)', () => {
  const def = (profile?: string): WorkflowDefinition => straight({ id: 'act', type: 'browser.act', config: { ...cfg, ...(profile ? { profile } : {}) } }, { out: anything });

  it('lists the profile; adding one, or switching to another, widens the manifest and needs a new approval', async () => {
    const none = await manifestOf(def());
    const shop = await manifestOf(def('Shop'));
    const bank = await manifestOf(def('Bank'));
    expect(shop.connections).toEqual([{ connectionId: 'browser-profile:Shop', scopes: ['browser:signed-in'] }]);
    expect(shop.privateData).toBe(true);
    expect(shop.hosts).toContain('shop.example');
    expect(diffManifests(none, shop).widened).toContain('connections');
    expect(diffManifests(shop, bank).widened).toContain('connections');
    expect(diffManifests(shop, shop).widened).toEqual([]);
    expect(diffManifests(shop, none).widened).toEqual([]);
  });
});
