import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PersonalAnswer, PersonalStatus, Project } from '../../contracts/api.ts';
import { loadRouteRules, routeQuestion } from '../../server/src/features/personal/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

// A labelled sample in both languages the owner uses; AC-4 reports the share the rules route correctly.
const SAMPLE: [string, string | null][] = [
  ['What is waiting for me?', 'status'], ["What's running right now?", 'status'], ['Show my inbox', 'status'], ['What did the nightly run finish?', 'status'],
  ['شو في بينتظرني؟', 'status'], ['شو الوضع؟', 'status'],
  ['Which projects use SendGrid?', 'cross-project'], ['Which repos depend on postgres', 'cross-project'], ['who uses react', 'cross-project'],
  ['أي مشاريع بتستخدم stripe؟', 'cross-project'],
  ['Where did we decide on the schema?', 'recall'], ['What did we agree about refunds?', 'recall'], ['Remind me why I picked PGlite', 'recall'],
  ['وين قررنا شكل الجداول؟', 'recall'], ['ذكرني شو اتفقنا', 'recall'],
  ['Plan my week across everything', 'reasoning'], ['Should I split the server?', 'reasoning'], ['Compare the two engines', 'reasoning'],
  ['رتب أولوياتي لهالأسبوع', 'reasoning'], ['شو رأيك بالتصميم؟', 'reasoning'],
  ['hello', null],
];

describe('the personal router', () => {
  it('AC-4: the shipped rules route the labelled sample, in English and Arabic', () => {
    const config = loadConfig(isolatedEnv(tempDir('router')));
    const rules = loadRouteRules(config.personalRouterRules);
    const wrong = SAMPLE.filter(([q, kind]) => (routeQuestion(q, rules)?.kind ?? null) !== kind).map(([q]) => q);
    const share = (SAMPLE.length - wrong.length) / SAMPLE.length;
    console.log(`router: ${SAMPLE.length - wrong.length} of ${SAMPLE.length} routed correctly (${Math.round(share * 100)}%)`);
    expect(wrong).toEqual([]);
  });

  it('refuses a rules file with an unknown kind instead of using part of it', () => {
    const file = path.join(tempDir('bad-rules'), 'rules.json');
    fs.writeFileSync(file, JSON.stringify([{ kind: 'gossip', patterns: ['x'] }]));
    expect(() => loadRouteRules(file)).toThrow(/kind gossip/);
  });
});

describe('quick personal answers', () => {
  it('AC-1 to AC-3: status from the store with no model in under a second, cross-project from the graph, and a warning only where a model was needed', async () => {
    const home = tempDir('answer-projects');
    const shop = path.join(home, 'shop');
    fs.mkdirSync(shop, { recursive: true });
    fs.writeFileSync(path.join(shop, 'package.json'), JSON.stringify({ dependencies: { '@sendgrid/mail': '8', react: '19' } }));
    const app = makeApp({ ACC_GRAPH: '1', ACC_GRAPH_START_DELAY_MS: '0' });
    app.services.graph.start();
    try {
      const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: shop } })).body.project;
      await app.services.graph.idle();
      const ask = (text: string) => app.json<PersonalAnswer>('/api/personal/answer', { method: 'POST', body: { text } });

      const status = (await ask('What is waiting for me?')).body;
      expect(status).toMatchObject({ route: 'status', routedBy: 'rule', modelFree: true, warning: null, next: null });
      expect(status.latencyMs).toBeLessThan(1_000);
      expect((await app.json<PersonalStatus>('/api/personal/status')).body).toMatchObject({ running: [], finished: [] });

      const cross = (await ask('Which projects use sendgrid?')).body;
      expect(cross).toMatchObject({ route: 'cross-project', modelFree: true, warning: null });
      expect(cross.text).toContain('@sendgrid/mail');
      expect(cross.sources).toEqual([{ kind: 'graph', ref: `project:${p.id}`, label: 'shop', projectId: p.id }]);

      const reasoning = (await ask('Plan my week across everything')).body;
      expect(reasoning.route).toBe('reasoning');
      expect(reasoning.warning).toMatch(/No model answered/);
      expect(reasoning.text).toMatch(/Nothing is waiting for you/);

      const unknown = (await ask('hello there')).body;
      expect(unknown).toMatchObject({ route: 'reasoning', routedBy: 'fallback' });
      expect((await app.json('/api/personal/answer', { method: 'POST', body: { text: '' } })).status).toBe(400);
    } finally { app.services.graph.stop(); await app.services.databases.close(); }
  }, 60_000);
});
