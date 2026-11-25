import type { BrowserActStep } from '../../../../../../../contracts/browser.ts';
import { askToRun, cfg, fieldOf, next, type StepExecutor } from '../../../engine/steps.ts';

type Config = { url: unknown; profile?: string; actions: (BrowserActStep | (Omit<Extract<BrowserActStep, { do: 'type' }>, 'text'> & { text: unknown }))[]; waitFor?: string; extract?: 'text' | 'links' | 'snapshot'; output: string };
const SECRET = /\{\{\s*secret\./i;

// Runs again from the start once the person answers: approved names the one action they allowed, by place and by what was asked.
export const step: StepExecutor = {
  idempotent: false, step: 'browser',
  run: async (ctx) => {
    const browser = ctx.bindings.browser;
    if (!browser) throw new Error('The browser is not available here: it is switched off.');
    const c = cfg<Config>(ctx.node);
    if (ctx.resume?.decision.kind === 'reject') return { port: 'rejected' };
    const approved = ctx.resume ? ctx.resume.state as unknown as { index: number; summary: string } : undefined;
    const text = (v: unknown, what: string) => {
      const f = fieldOf(ctx, v);
      const out = 'literal' in f ? f.literal : String(f.value ?? '');
      if (SECRET.test(out)) throw new Error(`${what} takes no secret; a saved sign-in is typed by the agent browser itself.`);
      return out;
    };
    const url = text(c.url, 'A browser address');
    const actions = c.actions.map((a): BrowserActStep => (a.do === 'type' ? { ...a, text: text(a.text, 'Typed text') } : a as BrowserActStep));
    const { scope, projectId, runId, nodeId } = ctx.request;
    const page = await browser({ scope, projectId, runId, nodeId, url, extract: c.extract ?? 'text', screenshot: false, actions, ...(c.profile ? { profile: c.profile } : {}), ...(c.waitFor ? { waitFor: c.waitFor } : {}), ...(approved ? { approved } : {}) }, ctx.signal);
    if (page.needs) return { port: null, park: { ...askToRun(`A browser step wants to ${page.needs.summary}.`, undefined, 'send'), state: page.needs } };
    const { screenshot: _, needs: __, ...seen } = page;
    return { ...next, writes: { [c.output]: seen } };
  },
};
