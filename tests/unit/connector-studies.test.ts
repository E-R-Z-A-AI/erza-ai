import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { studyProblems } from '../../server/src/features/connections/sdk/quality.ts';
import { replayFetch } from '../../server/src/features/connections/sdk/testing/replay.ts';
import { FIXTURES, STUDIES } from '../support/connectors.ts';

const studies = fs.readdirSync(STUDIES).filter((f) => f.endsWith('.md'));

describe('connector studies', () => {
  it('every study has the seven headings, three edge cases, a licence per source and what was copied', () => {
    expect(studies.length).toBeGreaterThanOrEqual(5);
    for (const f of studies) expect(studyProblems(fs.readFileSync(path.join(STUDIES, f), 'utf8')), f).toEqual([]);
  });

  it('a study missing a heading, edge cases, a licence or a copy statement is refused', () => {
    const ok = fs.readFileSync(path.join(STUDIES, 'pipedrive.md'), 'utf8').replace(/\r\n/g, '\n');
    expect(studyProblems(ok.replace('## Pagination', '## Paging'))).toContain('missing heading ## Pagination');
    expect(studyProblems(ok.replace(/## Edge cases\n[\s\S]*?\n## /, '## Edge cases\n\n- one\n\n## '))).toContain('fewer than 3 edge cases');
    expect(studyProblems(ok.replace(/licence: proprietary documentation, read only\n/, 'read only\n')).join(' ')).toMatch(/no licence/);
    expect(studyProblems(ok.replace(/## Code copied\n\nnone/, '## Code copied\n\nsome of it'))).toContain('Code copied must be "none" or name a file and its licence');
  });
});

const TOKENISH: [RegExp, string][] = [[/[A-Za-z0-9+/]{40,}={0,2}/, 'long base64'], [/\b[a-f0-9]{32,}\b/i, 'long hex'], [/Bearer\s+\S/, 'Bearer token'], [/\bsk-[A-Za-z0-9]/, 'sk- key'], [/\bxox[abpr]-/, 'Slack token'], [/\bghp_[A-Za-z0-9]/, 'GitHub token'], [/[\w.+-]+@[\w-]+\.[\w.]+/, 'email address']];

describe('connector fixtures are clean', () => {
  const services = fs.existsSync(FIXTURES) ? fs.readdirSync(FIXTURES) : [];
  it('every fixture has a source and holds no token, email address or password', () => {
    expect(services.length).toBeGreaterThanOrEqual(5);
    for (const s of services) for (const f of fs.readdirSync(path.join(FIXTURES, s))) {
      const text = fs.readFileSync(path.join(FIXTURES, s, f), 'utf8');
      const fx = JSON.parse(text) as { source?: string; request?: Record<string, unknown> };
      expect(['live', 'docs'], `${s}/${f}`).toContain(fx.source);
      for (const [re, what] of TOKENISH) expect(re.test(text), `${s}/${f} holds a ${what}`).toBe(false);
      expect(/"(password|token|secret)"\s*:\s*"[^"]+"/i.test(text), `${s}/${f} holds a credential value`).toBe(false);
    }
  });

  it('replay throws on a request nobody recorded', async () => {
    const f = replayFetch(path.join(FIXTURES, 'pipedrive'));
    await expect(f('https://acme.pipedrive.com/api/v1/deals?sort=other')).rejects.toThrow(/No recorded fixture/);
    await expect(f('https://acme.pipedrive.com/api/v1/persons', { method: 'DELETE' })).rejects.toThrow(/No recorded fixture/);
  });
});
