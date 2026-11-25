import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { call, chain, inspector, node, open, seed, set, text } from './workflow-support.ts';

const OUT = process.env.ACC_SHOTS_DIR;
const theme = (page: Page, mode: 'light' | 'dark') => page.evaluate((m) => document.documentElement.setAttribute('data-theme', m), mode);
const TABS = ['Model', 'Prompt', 'Tools', 'Knowledge', 'Memory', 'Guards', 'Authority', 'Limits'];

const agentDef = (profileId: string): WorkflowDefinition => {
  const def = chain([set('one', 'topic', '"refunds"')]);
  def.nodes.splice(2, 0, { id: 'loop', type: 'agent.loop', config: {
    v: 2, profileId, prompt: 'Look into {{ state.topic }} and write a short reply for the customer.', output: 'reply',
    tools: [{ id: 'slack_webhook', approval: 'always', kind: 'http', presetId: 'slack.incoming-webhook' }, { id: 'lookup', approval: 'inherit', kind: 'workflow', workflowId: 'other' }],
    knowledge: [{ kind: 'project' }, { kind: 'documents', ids: ['handbook.pdf', 'refunds.md'] }],
    memory: { conversationWindow: 10, erza: { read: true, write: 'offer' } },
    guards: [
      { id: 'guard1', on: 'input', mode: 'rules', rules: [{ kind: 'pii' }, { kind: 'keywords', value: ['password', 'iban'] }], action: 'block' },
      { id: 'guard2', on: 'output', mode: 'both', rules: [{ kind: 'schema', value: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] } }], model: { profileId, prompt: 'Fail if the reply promises a refund.', threshold: 0.7 }, action: 'retry' },
    ],
    limits: { maxTurns: 8, maxUsd: 0.5 }, authority: { defaultApproval: 'risky', remember: { ttlHours: 8 } },
  } } as never);
  def.state.reply = { schema: text, reducer: 'last' };
  def.edges = [{ from: 'start', fromPort: 'next', to: 'one', toPort: 'in' }, { from: 'one', fromPort: 'next', to: 'loop', toPort: 'in' }, { from: 'loop', fromPort: 'next', to: 'end', toPort: 'in' }];
  return def;
};

const routed: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { kind: { schema: text, reducer: 'last' }, a: { schema: text, reducer: 'last' } }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} }, set('kind', 'kind', '"bug report"'),
    { id: 'route', type: 'flow.router', config: { cases: ['bug', 'idea'] } },
    { id: 'smart', type: 'flow.ai_router', config: { profileId: 'p', cases: [{ name: 'refund', description: 'asks for money back' }, { name: 'question', description: 'asks how something works' }] } },
    { id: 'check', type: 'flow.guard', config: { value: { lang: 'cel', src: 'state.kind' }, mode: 'rules', rules: [{ kind: 'pii' }], action: 'check' } },
    set('x', 'a', '"1"'), { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [
    { from: 'start', fromPort: 'next', to: 'kind', toPort: 'in' }, { from: 'kind', fromPort: 'next', to: 'route', toPort: 'in' },
    { from: 'route', fromPort: 'bug', to: 'smart', toPort: 'in', when: { lang: 'cel', src: 'state.kind.contains("bug")' } },
    { from: 'route', fromPort: 'idea', to: 'check', toPort: 'in', when: { lang: 'cel', src: 'state.kind == "idea"' } },
    { from: 'route', fromPort: 'default', to: 'end', toPort: 'in' },
    { from: 'smart', fromPort: 'refund', to: 'x', toPort: 'in' }, { from: 'smart', fromPort: 'question', to: 'end', toPort: 'in' }, { from: 'smart', fromPort: 'default', to: 'end', toPort: 'in' },
    { from: 'check', fromPort: 'pass', to: 'x', toPort: 'in' }, { from: 'check', fromPort: 'fail', to: 'end', toPort: 'in' },
    { from: 'x', fromPort: 'next', to: 'end', toPort: 'in' },
  ],
};

for (const [form, size] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`p24ui shots, ${form}`, async ({ page }) => {
    test.skip(!OUT, 'ACC_SHOTS_DIR is not set');
    test.setTimeout(300_000);
    fs.mkdirSync(OUT!, { recursive: true });
    await page.setViewportSize(size);
    const profiles = await call(page, 'get', '/api/agents/profiles');
    const profile = profiles.profiles.find((p: { available: boolean }) => p.available) ?? profiles.profiles[0];
    const agent = await seed(page, `Agent ${form}`, agentDef(profile.id));
    const routes = await seed(page, `Routes ${form}`, routed);
    for (const mode of ['light', 'dark'] as const) {
      const shot = (name: string) => page.screenshot({ path: `${OUT}/p24-${form}-${mode}-${name}.png` });
      await page.goto('about:blank');
      await open(page, agent);
      await expect(node(page, 'loop')).toBeVisible();
      await theme(page, mode);
      await page.waitForTimeout(500);
      await shot('1-agent-node');
      await page.goto('about:blank');
      await open(page, agent, 'loop');
      await theme(page, mode);
      for (const [i, name] of TABS.entries()) {
        await inspector(page).getByRole('tab', { name: new RegExp(`^${name}`) }).click();
        await page.waitForTimeout(250);
        await shot(`${i + 2}-tab-${name.toLowerCase()}`);
      }
      await inspector(page).getByRole('tab', { name: /^Guards/ }).click();
      await inspector(page).locator('[data-guard="guard2"]').scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await shot('10-guard-editor');
      await page.goto('about:blank');
      await open(page, routes);
      await theme(page, mode);
      await page.waitForTimeout(700);
      await shot('11-router-edges');
      await page.goto('about:blank');
      await open(page, routes, 'check');
      await theme(page, mode);
      await page.waitForTimeout(500);
      await shot('12-guard-step');
    }
  });
}
