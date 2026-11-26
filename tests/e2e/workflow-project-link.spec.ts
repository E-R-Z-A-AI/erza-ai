import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { loopProject } from './loop-support.ts';
import { unregisterUnder } from './project.ts';
import { call, chain, saved, seed, set, sideways } from './workflow-support.ts';

const flow = (n: string) => chain([set(n, 'k', '"1"')]);
const serious = async (page: Page) => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);
const nameOf = async (page: Page, id: string) => ((await call(page, 'get', '/api/projects')).projects as { id: string; name: string }[]).find((p) => p.id === id)!.name;

test('a project lists its workflows, links one, and the editor and list show the project', async ({ page, request }) => {
  const a = await loopProject(page, 'link-a');
  const b = await loopProject(page, 'link-b');
  const bound = await seed(page, 'Bound flow', { ...flow('a'), settings: { projectId: a.id } }, true);
  const loose = await seed(page, 'Loose flow', flow('b'), true);
  const draft = await seed(page, 'Draft flow', flow('c'));
  const [nameA, nameB] = [await nameOf(page, a.id), await nameOf(page, b.id)];

  await page.goto(`/#/overview/${a.id}`);
  const section = page.locator('[data-project-links]');
  await expect(section.getByRole('heading', { name: 'Workflows in this project' })).toBeVisible();
  await expect(section).toBeInViewport();
  await expect(section).toContainText('A project can use any number of workflows; each workflow runs in one project.');
  await expect(section.locator(`[data-linked-workflow="${bound}"]`)).toContainText('Live');
  await expect(section.locator(`[data-linked-workflow="${loose}"]`)).toHaveCount(0);
  await section.getByRole('button', { name: 'Run Bound flow' }).click();
  await expect(section.locator(`[data-linked-workflow="${bound}"]`)).toContainText(/Last run|Started/);

  expect(await serious(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });

  await section.getByRole('button', { name: 'Use a workflow here' }).click();
  await page.locator('[data-field="pick-workflow"]').selectOption({ label: 'Loose flow' });
  await page.getByRole('button', { name: /^Run it in/ }).click();
  await expect(section.locator(`[data-linked-workflow="${loose}"]`)).toBeVisible();
  const settings = async (path: string) => (await call(page, 'get', path));
  expect((await settings(`/api/workflows/${loose}`)).draft.definition.settings.projectId).toBe(a.id);
  const versions = (await settings(`/api/workflows/${loose}/versions`)).versions as { id: string }[];
  expect((await settings(`/api/workflows/${loose}/versions/${versions[0]!.id}`)).version.definition.settings.projectId).toBe(a.id);

  await page.goto(`/#/workflows/${a.id}/${loose}`);
  const chip = page.locator('[data-badge="project"]');
  await expect(chip).toContainText(nameA);
  await page.locator('[data-change-project]').click();
  await page.locator('#wf-chip-project').selectOption(b.id);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(chip).toContainText(nameB);
  await saved(page);
  expect((await settings(`/api/workflows/${loose}`)).draft.definition.settings.projectId).toBe(b.id);

  await page.route(`**/api/workflows/${draft}`, async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    await route.fulfill({ response: r, json: { ...body, issues: [{ level: 'warning', message: 'It starts a session. Its runs start with no project: set "Runs in project" in the workflow settings.', pointer: '/nodes/0' }] } });
  });
  await page.goto(`/#/workflows/${a.id}/${draft}`);
  await expect(page.locator('[data-badge="project"][data-missing]')).toContainText('No project');

  await page.goto(`/#/workflows/${a.id}`);
  await expect(page.getByRole('group', { name: 'Bound flow' }).locator('[data-workflow-project]')).toContainText(nameA);
  await expect(page.getByRole('group', { name: 'Draft flow' }).locator('[data-workflow-project]')).toHaveText('Any project');
  await page.getByLabel('Filter by project').selectOption(b.id);
  await expect(page.getByRole('group', { name: 'Loose flow' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Bound flow' })).toHaveCount(0);
  await page.getByLabel('Filter by project').selectOption('__none');
  await expect(page.getByRole('group', { name: 'Draft flow' })).toBeVisible();
  await page.getByLabel('Filter by project').selectOption('');
  expect(await serious(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  for (const p of [a, b]) { fs.rmSync(p.dir, { recursive: true, force: true }); await unregisterUnder(request, p.dir); }
});
