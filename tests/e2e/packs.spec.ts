import { expect, test } from '@playwright/test';

const skill = (id: string, scope: string, path: string) => ({ id, name: 'report-writer', scope, collection: 'c', path });

test('packs: plain-language cards, one action per state, checklist review', async ({ page }) => {
  await page.route('**/api/packs', async (r) => {
    try {
      const j = await (await r.fetch()).json();
      j.packs[0].state = 'fetched';
      await r.fulfill({ json: j });
    } catch { /* a request the page dropped while it was in flight */ }
  });
  await page.route('**/api/packs/*/review', (r) => r.fulfill({ json: { skills: [{
    repo: 'x', path: 'a/s', name: 'semgrep', description: 'd', license: null, declaredLicense: 'MIT', allowedTools: null,
    disclosure: { fingerprint: 'abc', bytes: 10, scripts: [{ path: 'run.sh', interpreter: 'bash' }], urls: [], secretPaths: ['~/.ssh'], checks: [] },
  }] } }));
  await page.goto('/#/packs');
  await expect(page.getByText('ready set of skills from a trusted source')).toBeVisible();
  await expect(page.getByText('Ready to review').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: /Review & confirm/ }).click();
  await expect(page.getByText(/Check: Includes 1 script/)).toBeVisible();
  await expect(page.getByText(/Check: Mentions secret locations/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add these skills' })).toBeVisible();
});

test('packs: plugins are read-only and overlaps offer a merge draft, never a delete', async ({ page }) => {
  await page.route('**/api/catalog/overlaps', (r) => r.fulfill({ json: { truncated: false, groups: [{ reason: 'same-name', mergeable: true, skills: [skill('a', 'user', 'C:/a/report-writer'), skill('b', 'user', 'C:/b/report-writer')] }, { reason: 'same-name', mergeable: false, skills: [skill('c', 'user', 'C:/c/notes'), skill('d', 'plugin', 'C:/d/notes')] }] } }));
  await page.route('**/api/skills/merge/draft', (r) => r.fulfill({ status: 503, json: { error: 'Set up a chat model in Models.' } }));
  await page.goto('/#/packs');
  await page.getByRole('tab', { name: 'Plugins' }).click();
  await expect(page.getByText(/\/plugin/)).toBeVisible();
  await page.getByRole('tab', { name: 'Overlaps' }).click();
  await expect(page.getByText('never deletes or moves a skill')).toBeVisible();
  await expect(page.getByRole('button', { name: /delete/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Merge into one improved skill' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Merge into one improved skill' }).click();
  await expect(page.getByText(/Set up a chat model in Models/)).toBeVisible();
});

test('packs: add your own pack from a link, pick skills, name it, review, added', async ({ page }) => {
  const repo = 'https://git.example.test/me/skills';
  const commit = 'a'.repeat(40);
  const mine = { id: 'yours-team-skills', name: 'Team skills', origin: 'yours', purpose: 'Skills you picked.', license: 'MIT', attribution: 'x', requirements: [], acceptance: [], review: { status: 'unreviewed' },
    sources: [{ repo, commit, ref: 'main', licenseFile: 'LICENSE', skills: [{ path: 'skills/alpha', license: 'MIT' }] }], error: null, registeredAt: null, registeredCommits: [] };
  let state = 'none';
  await page.route('**/api/packs', async (r) => {
    try {
      const j = await (await r.fetch()).json();
      if (state !== 'none') j.packs.push({ ...mine, state });
      await r.fulfill({ json: j });
    } catch { /* dropped while in flight */ }
  });
  let asked: unknown = null;
  await page.route('**/api/packs/yours/discover', async (r) => {
    asked = r.request().postDataJSON();
    await r.fulfill({ json: { repo, ref: 'main', commit, license: 'not stated', licenseFile: null, skills: [
      { path: 'skills/alpha', name: 'alpha', description: 'Alpha does a thing', license: 'not stated' },
      { path: 'skills/beta', name: 'beta', description: 'Beta does another', license: 'not stated' },
    ] } });
  });
  let saved: { name?: string; skills?: string[] } = {};
  await page.route('**/api/packs/yours', async (r) => { saved = r.request().postDataJSON(); state = 'available'; await r.fulfill({ status: 201, json: { pack: { ...mine, state } } }); });
  await page.route('**/api/packs/yours-team-skills/fetch', async (r) => { state = 'fetched'; await r.fulfill({ json: { pack: { ...mine, state }, skills: [{
    repo, path: 'skills/alpha', name: 'alpha', description: 'd', license: null, declaredLicense: 'not stated', allowedTools: null,
    disclosure: { fingerprint: 'f1', bytes: 10, scripts: [], urls: [], secretPaths: [], checks: [] },
  }] } }); });
  let seen: unknown = null;
  await page.route('**/api/packs/yours-team-skills/register', async (r) => { seen = r.request().postDataJSON(); state = 'registered'; await r.fulfill({ json: { pack: { ...mine, state } } }); });

  await page.goto('/#/packs');
  await page.getByRole('button', { name: 'Add a pack' }).click();
  await expect(page.getByRole('radio', { name: /Skills in a folder on this PC/ })).toBeVisible();
  await page.getByLabel('Repository link').fill(repo);
  await page.getByLabel(/Branch, tag or commit/).fill('main');
  await page.getByRole('button', { name: 'Look at it' }).click();
  expect(asked).toEqual({ url: repo, ref: 'main' });
  await expect(page.getByText('No licence is stated for 2 picked skills')).toBeVisible();
  await page.getByRole('checkbox', { name: /beta/ }).uncheck();
  await expect(page.getByText('1 of 2 skills picked')).toBeVisible();
  await expect(page.getByText('No licence is stated for 1 picked skill')).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('Pack name').fill('Team skills');
  await page.getByRole('button', { name: 'Save and download' }).click();
  await expect(page.getByText('Check what you are adding')).toBeVisible();
  expect(saved).toMatchObject({ name: 'Team skills', skills: ['skills/alpha'], commit });
  await page.getByRole('region', { name: 'Add a pack' }).getByRole('button', { name: 'Add these skills' }).click();
  await expect(page.getByText('Team skills is added')).toBeVisible();
  expect(seen).toEqual({ seen: { [`${repo}#skills/alpha`]: 'f1' } });
  await page.getByRole('button', { name: 'Done' }).click();
  const card = page.getByRole('article', { name: 'Pack Team skills' });
  await expect(card.getByText('Yours', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Check for a newer version' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Pack Data and analysis' }).getByRole('button', { name: 'Edit' })).toHaveCount(0);
});
