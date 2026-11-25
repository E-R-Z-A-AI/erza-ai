import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import { ServiceSchema, type Risk, type ServiceDefinition } from '../../server/src/features/connections/definition.ts';
import { scopesFor } from '../../server/src/features/connections/oauth.ts';
import { qualityProblems, studyProblems, type Evidence } from '../../server/src/features/connections/sdk/quality.ts';
import { evidenceOf, STUDIES } from '../support/connectors.ts';

const G = 'https://www.googleapis.com/auth/';
interface Wave { risks: Record<string, Risk | null>; untrusted: string[]; scopes?: Record<string, string[]> }
const WAVE_1: Record<string, Wave> = {
  'google-docs': { risks: { 'get-document': null, 'create-document': null, 'append-text': null, 'replace-text': null }, untrusted: ['get-document'], scopes: { 'get-document': [`${G}documents.readonly`], 'create-document': [`${G}documents`], 'append-text': [`${G}documents`], 'replace-text': [`${G}documents`] } },
  wordpress: { risks: { 'list-posts': null, 'get-post': null, 'create-draft': null, 'publish-post': 'publish', 'delete-post': 'delete' }, untrusted: ['list-posts', 'get-post'] },
  supabase: { risks: { 'select-rows': null, 'insert-rows': null, 'update-rows': null, 'delete-rows': 'delete' }, untrusted: ['select-rows'] },
  linkedin: { risks: { 'get-profile': null, 'create-text-post': 'publish', 'create-link-post': 'publish', 'delete-post': 'delete' }, untrusted: [], scopes: { 'get-profile': ['openid', 'profile'], 'create-text-post': ['w_member_social'], 'create-link-post': ['w_member_social'], 'delete-post': ['w_member_social'] } },
  redis: { risks: { 'get-value': null, 'set-value': null, increment: null, 'list-push': null, 'list-range': null, 'scan-keys': null, 'delete-keys': 'delete', 'publish-message': 'send' }, untrusted: ['get-value', 'list-range'] },
  'facebook-graph': { risks: { 'list-pages': null, 'list-page-posts': null, 'post-to-page': 'publish', 'reply-to-comment': 'send', 'list-instagram-media': null, 'publish-instagram-photo': 'publish' }, untrusted: ['list-page-posts', 'list-instagram-media'], scopes: { 'list-pages': ['pages_show_list'], 'list-page-posts': ['pages_read_engagement'], 'post-to-page': ['pages_manage_posts'], 'reply-to-comment': ['pages_manage_engagement'], 'list-instagram-media': ['instagram_basic'], 'publish-instagram-photo': ['instagram_content_publish', 'instagram_basic'] } },
  'email-imap-smtp': { risks: { 'send-mail': 'send', 'list-messages': null, 'get-message': null, 'mark-message': null, 'delete-message': 'delete' }, untrusted: ['list-messages', 'get-message'] },
  pipedrive: { risks: { 'list-deals': null, 'create-person': null, 'create-deal': null, 'update-deal': null, 'add-note': null, 'delete-deal': 'delete' }, untrusted: ['list-deals'] },
};

const catalog = new ServiceCatalog(null);
const study = (id: string) => { const f = path.join(STUDIES, `${id}.md`); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };

describe('the quality bar on wave 1', () => {
  for (const [id, wave] of Object.entries(WAVE_1)) {
    it(`${id} passes every rule`, () => {
      const def = catalog.get(id);
      expect(def, id).toBeDefined();
      expect(qualityProblems(def!, evidenceOf(id, study(id) !== '' && studyProblems(study(id)).length === 0), { risks: wave.risks, untrusted: wave.untrusted })).toEqual([]);
    });
    if (wave.scopes) it(`${id} asks for exactly the minimum scopes per action`, () => {
      for (const [action, scopes] of Object.entries(wave.scopes!)) expect(scopesFor(catalog.get(id)!, [action]), action).toEqual(scopes);
    });
  }
});

const good = (): ServiceDefinition => ServiceSchema.parse({
  id: 'demo', name: 'Demo', category: 'other', icon: 'plug', docs: 'https://example.com/docs', baseUrl: 'https://{sub}.example.com',
  settings: { sub: { label: 'Sub', pattern: '^[a-z0-9-]{1,30}$', example: 'acme' } }, auth: { kind: 'oauth2', authorizeUrl: 'https://example.com/a', tokenUrl: 'https://example.com/t', pkce: true },
  setup: { console: 'https://example.com/console', steps: ['Make an app.'] }, limits: { buckets: { default: { perMinute: 10 } } },
  actions: ['list-items', 'create-item', 'delete-item'].map((id) => ({ id, title: id, summary: 'A summary that is long enough to explain the action.', method: id.startsWith('delete') ? 'DELETE' : id.startsWith('list') ? 'GET' : 'POST', path: '/x', scopes: ['items.read'], input: { type: 'object', properties: { q: { type: 'string', title: 'Query' } } }, ...(id.startsWith('delete') ? { risky: 'delete' } : {}), ...(id.startsWith('list') ? { untrusted: true, output: { extract: { items: 'data' } } } : {}) })),
  triggers: [{ kind: 'polling', id: 'new-item', title: 'New', summary: 'Starts when an item is added to the account.', request: { path: '/x' }, idPath: 'id', scopes: ['items.read'] }],
});
const ev = (): Evidence => ({ fixtures: ['list-items', 'create-item', 'delete-item', 'new-item'].map((action) => ({ action, source: 'docs', body: { data: [] } })), studyFile: true });
const expected = { risks: { 'list-items': null, 'create-item': null, 'delete-item': 'delete' as const }, untrusted: ['list-items'] };

describe('the quality bar refuses a broken service, one rule at a time', () => {
  it('a good service passes', () => expect(qualityProblems(good(), ev(), expected)).toEqual([]));

  const breaks: [string, (d: ServiceDefinition, e: Evidence) => void][] = [
    ['Q1', (d) => { delete (d as { setup?: unknown }).setup; }],
    ['Q2', (d) => { d.actions.splice(1, 1); }],
    ['Q3', (d) => { d.triggers = []; }],
    ['Q4', (_d, e) => { e.fixtures = e.fixtures.filter((f) => f.action !== 'create-item'); }],
    ['Q5', (d) => { d.actions[2]!.risky = undefined; }],
    ['Q6', (d) => { d.actions[1]!.summary = 'Too short.'; }],
    ['Q7', (d) => { d.limits = undefined; }],
    ['Q8', (d) => { d.actions[1]!.scopes = ['https://mail.google.com/']; }],
    ['Q9', (_d, e) => { e.studyFile = false; }],
    ['Q10', (d) => { d.settings!.sub!.pattern = '^.+$'; }],
    ['Q11', (d) => { d.actions[0]!.untrusted = false; }],
    ['Q12', (_d, e) => { e.fixtures[0]!.body = { other: [] }; }],
  ];
  for (const [rule, mutate] of breaks) it(`${rule} fails alone`, () => {
    const d = good();
    const e = ev();
    mutate(d, e);
    const problems = qualityProblems(d, e, expected);
    expect(problems.length, problems.join(' | ')).toBeGreaterThan(0);
    expect(problems.every((p) => p.startsWith(`${rule}:`)), problems.join(' | ')).toBe(true);
  });
});
