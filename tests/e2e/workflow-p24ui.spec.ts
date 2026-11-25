import { expect, test, type Page } from '@playwright/test';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { addStep, call, chain, inspector, node, open, openSteps, palette, saved, seed, set, text } from './workflow-support.ts';

// The agent node, the guard step, the dynamic steps and readable edges.
const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const draft = async (page: Page, id: string) => (await call(page, 'get', `/api/workflows/${id}`)).draft;
const configOf = async (page: Page, id: string, node: string) => (await draft(page, id)).definition.nodes.find((n: { id: string }) => n.id === node).config;
const tab = (page: Page, name: RegExp | string) => inspector(page).getByRole('tab', { name });

test.describe('AI agent', () => {
  test.describe.configure({ timeout: 240_000 });
  test('is built from its chips and tabs: model, prompt, tools, knowledge, memory, a guard, authority and limits, then published', async ({ page }) => {
    const id = await seed(page, 'Agent build', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await addStep(page, 'AI agent');
    const agent = node(page, 'agent');
    await expect(agent).toBeVisible();
    await expect(agent.locator('[data-chip]')).toHaveCount(6);
    await expect(agent.locator('[data-chip="model"]')).toContainText('Choose one');
    await expect(agent.locator('[data-chip="tools"]')).toContainText('None');
    await expect(agent.locator('[data-chip="authority"]')).toContainText('Ask on risky');
    await saved(page);
    expect((await configOf(page, id, 'agent')).output).toBe('answer');

    const profiles = await call(page, 'get', '/api/agents/profiles');
    const profile = profiles.profiles.find((p: { available: boolean }) => p.available) ?? profiles.profiles[0];
    await expect(tab(page, 'Model')).toHaveAttribute('aria-selected', 'true');
    await inspector(page).locator('select[data-field="profileId"]').selectOption(profile.id);
    await expect(agent.locator('[data-chip="model"]')).toContainText(profile.label);

    await tab(page, 'Prompt').click();
    await inspector(page).getByLabel('Instructions', { exact: true }).fill('Answer the question about {{ state.a }}.');
    await expect(inspector(page).locator('[data-preview]')).toBeVisible();

    await agent.locator('[data-chip="tools"]').click();
    await expect(tab(page, /^Tools/)).toHaveAttribute('aria-selected', 'true');
    await expect(inspector(page).getByText('An agent needs at least a tool')).toBeVisible();
    await inspector(page).getByLabel('Add a tool').selectOption('http|slack.incoming-webhook');
    const row = inspector(page).locator('[data-tool]').first();
    await expect(row).toBeVisible();
    await expect(row.getByLabel(/^Approval for/)).toHaveValue('inherit');
    await expect(row.getByLabel(/^Approval for/).locator('option')).toHaveText(['Inherit', 'Ask when risky', 'Always ask', 'Never ask']);
    await row.getByLabel(/^Approval for/).selectOption('always');
    await expect(agent.locator('[data-chip="tools"]')).toContainText('1 tool');

    await tab(page, 'Knowledge').click();
    await inspector(page).getByLabel('Add a knowledge source').selectOption('project');
    await expect(inspector(page).locator('[data-knowledge="project"]')).toBeVisible();
    await expect(agent.locator('[data-chip="knowledge"]')).toContainText('Project');

    await tab(page, 'Memory').click();
    await inspector(page).getByLabel('Read ERZA memory').check();
    await expect(agent.locator('[data-chip="memory"]')).toContainText('ERZA memory');

    await agent.locator('[data-chip="guards"]').click();
    await inspector(page).getByRole('button', { name: 'Add a guard' }).click();
    const guard = inspector(page).locator('[data-guard="guard1"]');
    await expect(guard.locator('[data-rule="pii"]')).toBeVisible();
    await guard.getByRole('button', { name: 'Both' }).click();
    await expect(guard.locator('[data-part="model"]')).toBeVisible();
    await guard.getByRole('button', { name: 'Rules' }).click();
    await expect(guard.locator('[data-part="model"]')).toHaveCount(0);
    await guard.getByLabel('Add a rule').selectOption('keywords');
    await guard.locator('[data-rule="keywords"]').getByLabel('Add to Words').fill('refund');
    await page.keyboard.press('Enter');
    await expect(guard.getByRole('button', { name: 'Remove refund' })).toBeVisible();
    await expect(agent.locator('[data-chip="guards"]')).toContainText('in: PII, Words');

    await tab(page, 'Authority').click();
    await expect(inspector(page).locator('[data-runs-as]')).not.toHaveText('…');
    await inspector(page).getByLabel('When a tool is used').selectOption('always');
    await inspector(page).getByText('Let me remember approvals').click();
    await inspector(page).getByLabel('Hours to remember approvals').fill('12');
    await expect(agent.locator('[data-chip="authority"]')).toContainText('Always ask');
    await expect(inspector(page).getByText('None. When you choose')).toBeVisible();

    await tab(page, 'Limits').click();
    await inspector(page).getByLabel('Most money (US dollars)').fill('0.5');

    await saved(page);
    const c = await configOf(page, id, 'agent');
    expect(c).toMatchObject({ v: 2, profileId: profile.id, tools: [{ kind: 'http', approval: 'always' }], knowledge: [{ kind: 'project' }], memory: { erza: { read: true } }, authority: { defaultApproval: 'always', remember: { ttlHours: 12 } }, limits: { maxUsd: 0.5 } });
    expect(c.guards[0]).toMatchObject({ id: 'guard1', on: 'input', mode: 'rules', action: 'block' });
    expect(c.guards[0].rules).toEqual([{ kind: 'pii' }, { kind: 'keywords', value: ['refund'] }]);
    await expect(inspector(page).locator('textarea.font-mono[data-field]')).toHaveCount(0);

    await call(page, 'post', `/api/workflows/${id}/publish`).catch(() => undefined);
    const wf = await call(page, 'get', `/api/workflows/${id}`);
    expect(wf.issues.filter((i: { level: string; nodeId?: string; message: string }) => i.level === 'error' && i.nodeId === 'agent' && !/No path|names no API endpoint/.test(i.message)).map((i: { message: string }) => i.message)).toEqual([]);
  });

  test('shows a problem on the field it belongs to, and the other tab it is on', async ({ page }) => {
    const id = await seed(page, 'Agent problems', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await addStep(page, 'AI agent');
    await expect(page.getByRole('region', { name: 'Step details' })).toBeVisible();
    await tab(page, /^Tools/).click();
    await expect(inspector(page).getByText(/An agent needs at least one tool/)).toBeVisible();
    await expect(inspector(page).getByRole('button', { name: /^Model:/ })).toBeVisible();
  });

  test('saved before v2 reads as the new tabs', async ({ page }) => {
    const def = chain([set('one', 'a', '"1"')]);
    def.nodes.splice(1, 0, { id: 'old', type: 'agent.loop', config: { profileId: 'p', prompt: 'x', tools: [{ connectionId: 'c', tool: 'search' }], output: 'out', maxTurns: 4 } } as never);
    def.edges = [{ from: 'start', fromPort: 'next', to: 'old', toPort: 'in' }, { from: 'old', fromPort: 'next', to: 'one', toPort: 'in' }, { from: 'one', fromPort: 'next', to: 'end', toPort: 'in' }];
    const id = await seed(page, 'Agent old', def);
    await open(page, id);
    await expect(node(page, 'old').locator('[data-chip="tools"]')).toContainText('1 tool');
  });
});

const GUARDED: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { msg: { schema: text, reducer: 'last' }, clean: { schema: text, reducer: 'last' }, why: { schema: text, reducer: 'last' } }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    set('msg', 'msg', '"write to sam@example.com please"'),
    { id: 'check', type: 'flow.guard', config: { value: { lang: 'cel', src: 'state.msg' }, mode: 'rules', rules: [{ kind: 'pii' }], action: 'check', reason: 'why' } },
    set('good', 'clean', 'state.msg'),
    set('bad', 'clean', '"blocked"'),
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [
    { from: 'start', fromPort: 'next', to: 'msg', toPort: 'in' }, { from: 'msg', fromPort: 'next', to: 'check', toPort: 'in' },
    { from: 'check', fromPort: 'pass', to: 'good', toPort: 'in' }, { from: 'check', fromPort: 'fail', to: 'bad', toPort: 'in' },
    { from: 'good', fromPort: 'next', to: 'end', toPort: 'in' }, { from: 'bad', fromPort: 'next', to: 'end', toPort: 'in' },
  ],
};

test.describe('guard step', () => {
  test('has the same guard editor, labelled pass and fail exits, and shows its result on the node after a run', async ({ page }) => {
    const id = await seed(page, 'Guarded', GUARDED, true);
    await open(page, id, 'check');
    await expect(node(page, 'check').locator('[data-port-label="pass"]')).toHaveText('pass');
    await expect(node(page, 'check').locator('[data-port-label="fail"]')).toHaveText('fail');
    await expect(inspector(page).locator('[data-rule="pii"]')).toBeVisible();
    await expect(inspector(page).getByRole('button', { name: 'Both' })).toBeVisible();
    await expect(inspector(page).getByLabel('Value to check')).toBeVisible();
    await page.getByRole('button', { name: 'Test', exact: true }).click();
    await page.getByRole('button', { name: 'Run the test' }).click();
    await expect(page.locator('[data-run-status="finished"]')).toBeVisible();
    await expect(node(page, 'check').locator('[data-guard-result="failed"]')).toContainText('Guard failed');
    await expect(node(page, 'bad').locator('[data-run-state="done"]')).toBeVisible();
  });
});

const ROUTED: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { kind: { schema: text, reducer: 'last' }, a: { schema: text, reducer: 'last' } }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    set('kind', 'kind', '"bug report"'),
    { id: 'route', type: 'flow.router', config: { cases: ['bug', 'idea'] } },
    { id: 'smart', type: 'flow.ai_router', config: { profileId: 'p', cases: [{ name: 'refund', description: 'asks for money back' }, { name: 'question', description: 'asks how' }] } },
    set('x', 'a', '"1"'),
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [
    { from: 'start', fromPort: 'next', to: 'kind', toPort: 'in' }, { from: 'kind', fromPort: 'next', to: 'route', toPort: 'in' },
    { from: 'route', fromPort: 'bug', to: 'smart', toPort: 'in', when: { lang: 'cel', src: 'state.kind.contains("bug")' } },
    { from: 'route', fromPort: 'idea', to: 'x', toPort: 'in', when: { lang: 'cel', src: 'state.kind == "idea"' } },
    { from: 'route', fromPort: 'default', to: 'end', toPort: 'in' },
    { from: 'smart', fromPort: 'refund', to: 'x', toPort: 'in' }, { from: 'smart', fromPort: 'question', to: 'end', toPort: 'in' }, { from: 'smart', fromPort: 'default', to: 'end', toPort: 'in' },
    { from: 'x', fromPort: 'next', to: 'end', toPort: 'in' },
  ],
};

test.describe('readable edges and dynamic steps', () => {
  test('a router edge shows the case name and keeps the expression in its tooltip; an AI router shows its cases as exits', async ({ page }) => {
    const id = await seed(page, 'Routed', ROUTED);
    await open(page, id);
    const pill = (label: string) => page.locator('.react-flow__edgelabel-renderer button', { hasText: new RegExp(`^${label}$`) });
    await expect(pill('bug')).toHaveAttribute('title', /contains\("bug"\)/);
    await expect(pill('idea')).toBeVisible();
    await expect(pill('otherwise').first()).toBeVisible();
    await expect(pill('refund')).toBeVisible();
    await expect(page.locator('.react-flow__edgelabel-renderer')).not.toContainText('state.kind');
    await expect(node(page, 'smart').locator('[data-port-label]')).toHaveText(['refund', 'question', 'default']);
  });

  test('the AI router has a case editor, with descriptions, not a JSON editor', async ({ page }) => {
    const id = await seed(page, 'Routed forms', ROUTED);
    await open(page, id, 'smart');
    await expect(inspector(page).locator('[data-case]')).toHaveCount(2);
    await inspector(page).getByLabel('Case 2: when to choose it').fill('asks how something works');
    await inspector(page).getByRole('button', { name: 'Add a case' }).click();
    await expect(inspector(page).locator('[data-case]')).toHaveCount(3);
    await saved(page);
    expect((await configOf(page, id, 'smart')).cases[1].description).toBe('asks how something works');
    await expect(node(page, 'smart').locator('[data-port-label]')).toHaveText(['refund', 'question', 'case3', 'default']);
  });

  test('map, until and wait for event have forms of their own, and a step can route its own failure', async ({ page }) => {
    const id = await seed(page, 'Dynamic forms', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await addStep(page, 'Map in parallel');
    await expect(inspector(page).getByLabel('At the same time')).toHaveValue('3');
    await expect(inspector(page).getByLabel('When one item fails')).toHaveValue('fail-fast');
    await expect(inspector(page).getByLabel('When one item fails').locator('option')).toHaveText(['Not set', 'Stop at the first failure', 'Keep going and list the failures']);
    await inspector(page).getByRole('button', { name: 'Add' }).click();
    await expect(inspector(page).getByLabel(/^What each run receives name 1/)).toBeVisible();
    await inspector(page).getByLabel('If this step fails').selectOption('route');
    await saved(page);
    expect((await draft(page, id)).definition.nodes.find((n: { id: string }) => n.id === 'map').onError).toEqual({ route: 'error' });
    await expect(node(page, 'map').locator('[data-port-label="error"]')).toBeVisible();

    await addStep(page, 'Repeat until');
    await expect(inspector(page).getByLabel('Most rounds')).toHaveValue('5');
    await expect(inspector(page).getByLabel('When it runs out of rounds')).toHaveValue('fail');
    await expect(inspector(page).getByRole('group', { name: /fixed or expression/ })).toHaveCount(0);

    await openSteps(page);
    await palette(page).getByLabel('Find a step').fill('wait for event');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/wait_event$/);
    await expect(inspector(page).locator('[data-resume]')).toContainText('Each run has its own address');
    await inspector(page).getByLabel('Set a limit').check();
    await expect(inspector(page).getByLabel('Unit')).toHaveValue('days');

    await addStep(page, 'Workflow ended');
    await expect(inspector(page).getByLabel('When this workflow ends')).toBeVisible();
  });

  test('the workflow settings name an error workflow', async ({ page }) => {
    const other = await seed(page, 'Handle failures', chain([set('one', 'a', '"1"')]), true);
    const id = await seed(page, 'Has an error workflow', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
    await inspector(page).getByLabel('When a run fails, start').selectOption(other);
    await saved(page);
    expect((await draft(page, id)).definition.settings).toEqual({ errorWorkflowId: other });
  });
});

test.describe('templates and names', () => {
  test('the template toggle on a text field inserts {{ state.x }} where the caret is', async ({ page }) => {
    const def = chain([set('one', 'a', '"1"')]);
    def.nodes.splice(2, 0, { id: 'tell', type: 'notify', config: { title: 'Heads up', message: { lang: 'cel', src: '"hi"' } } } as never);
    def.edges = [{ from: 'start', fromPort: 'next', to: 'one', toPort: 'in' }, { from: 'one', fromPort: 'next', to: 'tell', toPort: 'in' }, { from: 'tell', fromPort: 'next', to: 'end', toPort: 'in' }];
    const id = await seed(page, 'Templates', def);
    await open(page, id, 'tell');
    const title = inspector(page).locator('[data-field="title"]');
    await title.click();
    await inspector(page).getByRole('button', { name: 'Template', exact: true }).first().click();
    await title.click();
    await title.press('End');
    // The title field's own chips: the message field below it has value chips too.
    await inspector(page).locator('div:has(> [data-field="title"])').locator('[data-pick="state.a"]').click();
    await expect(title).toHaveValue('Heads up{{ state.a }}');
    await saved(page);
    expect((await configOf(page, id, 'tell')).title).toBe('Heads up{{ state.a }}');
  });

  test('value chips replace an empty expression and join with + after text', async ({ page }) => {
    const def = chain([set('one', 'a', '"1"')]);
    def.nodes.splice(2, 0, { id: 'tell', type: 'notify', config: { title: 'Heads up', message: { lang: 'cel', src: '""' } } } as never);
    def.edges = [{ from: 'start', fromPort: 'next', to: 'one', toPort: 'in' }, { from: 'one', fromPort: 'next', to: 'tell', toPort: 'in' }, { from: 'tell', fromPort: 'next', to: 'end', toPort: 'in' }];
    const id = await seed(page, 'Chips', def);
    await open(page, id, 'tell');
    const message = inspector(page).locator('[data-field="message"]');
    const chips = inspector(page).locator('div:has(> [data-field="message"])');
    await message.click();
    await chips.locator('[data-pick="state.a"]').click();
    await expect(message).toHaveValue('state.a');
    await message.click();
    await message.press('End');
    await chips.locator('[data-pick="state.a"]').click();
    await expect(message).toHaveValue('state.a + state.a');
  });

  test('a new step gets a saved-answer name, and renaming the step offers to rename it', async ({ page }) => {
    const id = await seed(page, 'Names', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await addStep(page, 'Ask a model');
    await saved(page);
    expect((await configOf(page, id, 'model')).output).toBe('answer');
    await inspector(page).getByLabel('Name', { exact: true }).fill('classify');
    await inspector(page).getByLabel('Name', { exact: true }).press('Enter');
    await expect(inspector(page).getByText('Rename the saved answer too?')).toBeVisible();
    await inspector(page).getByRole('button', { name: 'Rename it' }).click();
    await saved(page);
    expect((await configOf(page, id, 'classify')).output).toBe('classify');
    expect(Object.keys((await draft(page, id)).definition.state)).toContain('classify');
  });
});

test.describe('opening a wide graph', () => {
  test('a 15-step workflow either fits whole or opens at the start with a hint and a Fit all button that shows everything or stays readable', async ({ page }) => {
    const nodes = Array.from({ length: 13 }, (_, i) => set(`s${i + 1}`, `k${i + 1}`, '"1"'));
    const id = await seed(page, 'Wide', chain(nodes));
    await open(page, id);
    const c = (await page.locator('[data-canvas]').boundingBox())!;
    const inside = async (nid: string) => { const n = (await node(page, nid).boundingBox())!; return n.x >= c.x - 1 && n.x + n.width <= c.x + c.width + 1; };
    await expect(node(page, 'start')).toBeVisible();
    if (await page.locator('[data-partial-hint]').count()) {
      await expect(page.locator('[data-partial-hint]')).toContainText('15 steps');
      await page.getByRole('button', { name: 'Fit all' }).click();
      const readable = page.locator('[data-partial-hint]');
      if (await readable.count()) {
        await expect(readable).toContainText('readable size');
        await expect.poll(async () => Number(await page.locator('[data-canvas]').getAttribute('data-zoom'))).toBeGreaterThanOrEqual(0.59);
        await expect.poll(() => inside('start')).toBe(true);
        return;
      }
    }
    await expect.poll(async () => (await inside('start')) && (await inside('end'))).toBe(true);
  });
});
