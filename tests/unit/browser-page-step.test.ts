import { describe, expect, it } from 'vitest';
import type { Policy } from '../../server/src/features/access/index.ts';
import { browserStep } from '../../server/src/features/workflows/engine/browser-step.ts';
import { policyGate } from '../../server/src/features/workflows/engine/policy-gate.ts';
import type { BrowserRun, BrowserStepRequest, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import type { NodeContext } from '../../server/src/features/workflows/engine/steps.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import { nodeInfo } from '../../server/src/features/workflows/registry.ts';

const OPEN = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, maskPeople: false, locked: [] } as unknown as Policy;
const withPolicy = (p: Partial<Policy>) => ({ ...OPEN, ...p }) as Policy;
const scope = { kind: 'personal', id: 'me' } as never;
const mod = ALL_MODULES.find((m) => m.spec.type === 'browser.page')!;
const gateReq = { kind: 'browser' as const, runId: 'r', nodeId: 'n', scope, projectId: null };

const FILE = { fileId: '11111111-1111-4111-8111-111111111111', name: 'screenshot.jpg', mime: 'image/jpeg', size: 3 };
const page = { url: 'https://example.com/', title: 'Example', status: 200, content: 'Example page' };

function ctxFor(config: Record<string, unknown>, bindings: Partial<RuntimeBindings>): NodeContext {
  return {
    node: { id: 'n', type: 'browser.page', config }, bindings, signal: new AbortController().signal,
    request: { runId: 'r', nodeId: 'n', attempt: 1, scope, runAs: 'me', projectId: 'p1', signal: new AbortController().signal, emit: () => {} },
    evaluate: () => 'https://example.com/',
  } as unknown as NodeContext;
}

const cfg = { url: 'https://example.com/', extract: 'text', output: 'out' };

describe('the browser.page step', () => {
  it('writes url, title, status and content, and the node is declared untrusted and network-reaching', async () => {
    const seen: BrowserStepRequest[] = [];
    const browser: BrowserRun = async (req) => { seen.push(req); return page; };
    const out = await mod.step.run(ctxFor({ ...cfg, waitFor: 'Example' }, { browser }));
    expect(out.writes).toEqual({ out: page });
    expect(seen[0]).toMatchObject({ projectId: 'p1', url: 'https://example.com/', waitFor: 'Example', extract: 'text', screenshot: false });
    expect(mod.step.step).toBe('browser');
    expect(mod.traits).toMatchObject({ needs: ['network'], untrusted: true, exportable: false });
  });

  it('stores a screenshot through the file store and keeps its reference', async () => {
    const put: unknown[] = [];
    const files = { put: async (...a: unknown[]) => { put.push(a); return FILE; } } as unknown as RuntimeBindings['files'];
    const browser: BrowserRun = async () => ({ ...page, screenshot: Buffer.from([1, 2, 3]) });
    const out = await mod.step.run(ctxFor({ ...cfg, screenshot: true }, { browser, files }));
    expect(out.writes).toEqual({ out: { ...page, screenshot: FILE } });
    expect(put).toHaveLength(1);
  });

  it('refuses a screenshot without a file store, before the browser opens', async () => {
    let opened = 0;
    const browser: BrowserRun = async () => { opened += 1; return page; };
    await expect(mod.step.run(ctxFor({ ...cfg, screenshot: true }, { browser }))).rejects.toThrow(/file store/);
    expect(opened).toBe(0);
  });

  it('is left out of the palette while the browser is off', () => {
    expect(nodeInfo(true, false).some((n) => n.type === 'browser.page')).toBe(false);
    expect(nodeInfo(true, true).some((n) => n.type === 'browser.page')).toBe(true);
  });

  it('refuses when no browser binding exists', async () => {
    await expect(mod.step.run(ctxFor(cfg, {}))).rejects.toThrow(/browser is not available/);
  });

  it('refuses a secret in the address', async () => {
    const browser: BrowserRun = async () => page;
    await expect(mod.step.run(ctxFor({ ...cfg, url: 'https://example.com/{{secret.KEY}}' }, { browser }))).rejects.toThrow(/no secret/);
  });
});

describe('policy over a browser step (G5)', () => {
  const gate = (p: Policy) => policyGate({ policies: { effective: async () => p }, runs: { monthSpend: async () => 0 }, modelOf: () => null });

  it('passes with an open policy and is refused when the network or external tier is denied', async () => {
    expect(await gate(OPEN)(gateReq)).toBeNull();
    expect(await gate(withPolicy({ deniedTiers: ['network'] }))(gateReq)).toMatch(/denies the network tier.*a browser step reaches over the network/);
    expect(await gate(withPolicy({ deniedTiers: ['external'] }))(gateReq)).toMatch(/denies the external tier/);
  });

  it('is refused when the project host lists refuse the address, and the page never opens', async () => {
    let opened = 0;
    const run: BrowserRun = async () => { opened += 1; return page; };
    const req = (url: string) => ({ scope, projectId: 'p1', runId: 'r', nodeId: 'n', url, extract: 'text' as const, screenshot: false });
    const signal = new AbortController().signal;
    const denied = browserStep({ run, policy: async () => withPolicy({ egressHosts: { allow: null, deny: ['example.com'] } }) });
    await expect(denied(req('https://www.example.com/'), signal)).rejects.toThrow(/denies www.example.com/);
    const allowOther = browserStep({ run, policy: async () => withPolicy({ egressHosts: { allow: ['other.com'], deny: [] } }) });
    await expect(allowOther(req('https://example.com/'), signal)).rejects.toThrow(/allows only other.com/);
    await expect(browserStep({ run, policy: async () => OPEN })(req('http://169.254.169.254/'), signal)).rejects.toThrow(/metadata/);
    await expect(browserStep({ run, policy: async () => OPEN })(req('http://0.0.0.0:4991/'), signal)).rejects.toThrow(/^0\.0\.0\.0 is the unspecified address, which means this computer/);
    await expect(browserStep({ run, policy: async () => OPEN })(req('file:///etc/passwd'), signal)).rejects.toThrow(/http:\/\/ or https:\/\//);
    await expect(browserStep({ run, policy: async () => { throw new Error('no policy'); } })(req('https://example.com/'), signal)).rejects.toThrow(/no policy/);
    expect(opened).toBe(0);
    expect(await browserStep({ run, policy: async () => OPEN })(req('https://example.com/'), signal)).toEqual(page);
  });
});
