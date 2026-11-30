import fs from 'node:fs';
import path from 'node:path';
import { LIBRARY, PAIRED, STARTUP_LOG, baseURL } from '../../playwright.config.ts';
import { pairedCookie, trackStartup } from '../support/pairing.ts';
import { plainRepo, recordsRepo, removeTree, richRepo } from '../support/fixture.ts';
import { stdioFixture, writeClaudeConfig, writeSkill } from '../support/library.ts';

export const FIXTURES = path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json');

export default async function globalSetup(): Promise<() => void> {
  const root = path.dirname(FIXTURES);
  fs.mkdirSync(root, { recursive: true });
  await pair();
  for (const name of fs.readdirSync(root)) {
    if (name.startsWith('e2e-data-') && name !== `e2e-data-${process.env.ACC_E2E_RUN}`) removeTree(path.join(root, name));
  }
  // Fixture repositories live under this checkout, not the user's temp folder: the kit's doctor warns about
  // instruction files in any folder above a repository, and a person's home folder may hold one.
  const repoTemp = path.join(root, `e2e-repos-${process.env.ACC_E2E_RUN}`);
  for (const name of fs.readdirSync(root)) {
    // An earlier run's server may still hold its folder for a moment; the next run clears it.
    if (name.startsWith('e2e-repos-')) try { fs.rmSync(path.join(root, name), { recursive: true, force: true }); } catch { /* still held */ }
  }
  fs.mkdirSync(repoTemp, { recursive: true });
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = repoTemp;
  removeTree(LIBRARY);
  writeSkill(path.join(LIBRARY, 'skills'), 'report-writer', { name: 'report-writer', description: 'Write a short report from notes, with a summary first.', license: 'MIT' }, 'Read the notes, then write three paragraphs.\n', { 'references/style.md': '# Style\n', 'scripts/wordcount.py': 'print(0)\n' });
  writeSkill(path.join(LIBRARY, 'skills'), 'meeting-notes', { name: 'meeting-notes', description: 'تلخيص الاجتماعات: turn a transcript into decisions and action items.' });
  writeClaudeConfig(path.join(LIBRARY, 'claude.json'), { fixture: stdioFixture('e2e') });
  const repos = { rich: richRepo('e2e-rich', 'checkout-service'), plain: plainRepo('e2e-plain', 'notes-site'), records: recordsRepo('e2e-records', 'tax-service') };
  fs.writeFileSync(FIXTURES, JSON.stringify(repos));
  return () => { for (const dir of Object.values(repos)) removeTree(path.dirname(dir)); };
}

// What `erza open` does: the one-time link the server printed at start, exchanged for the browser cookie the tests start with.
async function pair(): Promise<void> {
  trackStartup(baseURL, () => fs.readFileSync(STARTUP_LOG, 'utf8'));
  const { name, value } = await pairedCookie(baseURL);
  fs.mkdirSync(path.dirname(PAIRED), { recursive: true });
  fs.writeFileSync(PAIRED, JSON.stringify({ cookies: [{ name, value, domain: new URL(baseURL).hostname, path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Strict' }], origins: [{ origin: baseURL, localStorage: [{ name: 'acc-rail-compact', value: '0' }, { name: 'acc-developer-tools', value: '1' }, { name: 'acc-project-details', value: '1' }, { name: 'acc-board-settings', value: '1' }] }] }));
}
