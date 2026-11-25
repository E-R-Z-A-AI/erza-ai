import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import { parseService, problemsOf } from '../../server/src/features/connections/definition.ts';
import { buildRequest } from '../../server/src/features/connections/mapping.ts';
import { servicePresets } from '../../server/src/features/connections/presets.ts';
import { signature, signatureHolds } from '../../server/src/features/connections/webhook.ts';

const catalog = new ServiceCatalog(null);
const svc = (id: string) => catalog.get(id)!;
const act = (s: string, a: string) => svc(s).actions.find((x) => x.id === a)!;
const build = (s: string, a: string, input: Record<string, unknown>, settings: Record<string, string> = {}) => {
  const r = buildRequest(svc(s).baseUrl, act(s, a), input, settings);
  return { method: r.method, url: r.url, headers: r.headers, body: r.body && r.body.startsWith('{') ? JSON.parse(r.body) : undefined, raw: r.body };
};
const verifier = (s: string, t: string) => (svc(s).triggers.find((x) => x.id === t) as { verify: Parameters<typeof signature>[0] & { header: string } }).verify;
const noHeader = () => undefined;

describe('service files for chat and work tools', () => {
  it('validate, and every webhook names a signing secret and every sending action asks first', () => {
    for (const id of ['slack', 'discord', 'discord-webhook', 'telegram', 'whatsapp', 'twilio', 'github', 'gitlab', 'jira', 'linear', 'notion', 'trello', 'asana', 'airtable', 'clickup']) {
      const s = svc(id);
      expect(problemsOf(s), id).toEqual([]);
      for (const a of s.actions) if (/send|post|reply|comment|create-(issue|task|card)/.test(a.id)) expect(a.risky, `${id}.${a.id}`).toBeDefined();
    }
    for (const [id, a] of [['discord', 'send-message'], ['discord-webhook', 'send-message'], ['telegram', 'send-message'], ['whatsapp', 'send-text'], ['whatsapp', 'send-template'], ['twilio', 'send-sms']]) expect(act(id, a).risky, `${id}.${a}`).toBe('send');
  });

  it('a webhook handshake needs a verifyToken entry; WhatsApp keeps its token out of the settings', () => {
    const wa = JSON.parse(JSON.stringify(svc('whatsapp')));
    expect(Object.keys(wa.settings)).toEqual(['phone_number_id']);
    wa.verifyToken = undefined;
    expect(problemsOf(parseService(wa).service).join(' ')).toMatch(/verifyToken/);
  });

  it('keeps the old Notion preset id, now a service step', () => {
    const presets = servicePresets(catalog, { list: () => [] } as never);
    expect(presets.find((p) => p.id === 'notion.create-page')).toMatchObject({ type: 'service.action', config: { service: 'notion', action: 'create-page' } });
  });

  it('refuses an action that has both a body and a GraphQL query, and an unknown verify scheme', () => {
    const base = JSON.parse(JSON.stringify(svc('linear')));
    base.actions[0].body = {};
    expect(problemsOf(parseService(base).service).join(' ')).toMatch(/body or a graphql/);
    const hook = JSON.parse(JSON.stringify(svc('gitlab')));
    hook.triggers[0].verify = { scheme: 'md5', header: 'x' };
    expect(() => parseService(hook)).toThrow();
  });
});

describe('request mapping of the new services', () => {
  it('Slack: reply in thread and user lookup', () => {
    expect(build('slack', 'reply-in-thread', { channel: 'C1', thread_ts: '1.2', text: 'x' }).body).toEqual({ channel: 'C1', thread_ts: '1.2', text: 'x' });
    expect(build('slack', 'lookup-user', { user: 'U1' }).url).toBe('https://slack.com/api/users.info?user=U1');
    expect(act('slack', 'lookup-user').scopes).toEqual(['users:read']);
    expect(act('slack', 'lookup-user-by-email').scopes).toEqual(['users:read.email']);
  });

  it('GitHub: review comment never approves, labels, issue list', () => {
    expect(build('github', 'review-pull-request', { owner: 'o', repo: 'r', pull_number: 4, body: 'nit' })).toMatchObject({ url: 'https://api.github.com/repos/o/r/pulls/4/reviews', body: { body: 'nit', event: 'COMMENT' } });
    expect(build('github', 'add-labels', { owner: 'o', repo: 'r', issue_number: 4, labels: ['bug'] })).toMatchObject({ method: 'POST', body: { labels: ['bug'] } });
    expect(build('github', 'list-issues', { owner: 'o', repo: 'r', state: 'open', limit: 5 }).url).toBe('https://api.github.com/repos/o/r/issues?state=open&per_page=5');
  });

  it('Linear: the GraphQL body carries the query and typed variables', () => {
    const r = build('linear', 'create-issue', { team_id: 't', title: 'x', priority: 2 });
    expect(r.body.variables).toEqual({ teamId: 't', title: 'x', priority: 2 });
    expect(r.body.query).toContain('issueCreate');
    expect(r.url).toBe('https://api.linear.app/graphql');
  });

  it('Twilio: a form body; WhatsApp: a template with its components; Trello: JSON with the login added later', () => {
    const sms = build('twilio', 'send-sms', { to: '+1', body: 'a b&c' }, { account_sid: 'ACx' });
    expect(sms.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(sms.raw).toBe('To=%2B1&Body=a+b%26c');
    expect(sms.url).toBe('https://api.twilio.com/2010-04-01/Accounts/ACx/Messages.json');
    expect(build('whatsapp', 'send-template', { to: '1', template: 'hello', language: 'en_US' }, { phone_number_id: '9' }).body.template).toEqual({ name: 'hello', language: { code: 'en_US' } });
    expect(build('trello', 'move-card', { card_id: 'c', list_id: 'l' })).toMatchObject({ method: 'PUT', url: 'https://api.trello.com/1/cards/c', body: { idList: 'l' } });
  });

  it('Jira, Asana, ClickUp, Notion, Airtable, GitLab', () => {
    expect(build('jira', 'transition-issue', { issue: 'A-1', transition_id: '5' }, { domain: 'x' }).url).toBe('https://x.atlassian.net/rest/api/3/issue/A-1/transitions');
    expect(build('asana', 'complete-task', { task_gid: '7' }).body).toEqual({ data: { completed: true } });
    expect(build('clickup', 'update-status', { task_id: 't', status: 'done' })).toMatchObject({ method: 'PUT', body: { status: 'done' } });
    expect(build('notion', 'append-blocks', { block_id: 'b', children: [] })).toMatchObject({ method: 'PATCH', url: 'https://api.notion.com/v1/blocks/b/children' });
    expect(build('notion', 'query-database', {}, { database_id: 'dbid' }).url).toBe('https://api.notion.com/v1/databases/dbid/query');
    expect(build('airtable', 'find-records', { base: 'b', table: 'T', formula: '{A}=1' }).url).toBe('https://api.airtable.com/v0/b/T?filterByFormula=%7BA%7D%3D1');
    expect(build('gitlab', 'list-merge-requests', { project: 'g/p', state: 'opened' }, { host: 'h.test' }).url).toBe('https://h.test/api/v4/projects/g%2Fp/merge_requests?state=opened');
  });
});

describe('webhook signatures', () => {
  it('GitHub: the published example (secret "It\'s a Secret to Everybody", payload "Hello, World!")', () => {
    const v = verifier('github', 'push-event');
    expect(signature(v as never, "It's a Secret to Everybody", 'Hello, World!', noHeader)).toBe('sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17');
  });

  it('Jira: the published test vector for X-Hub-Signature', () => {
    const v = verifier('jira', 'issue-created');
    expect(signature(v as never, "It's a Secret to Everybody", 'Hello World!', noHeader)).toBe('sha256=a4771c39fbe90f317c7824e83ddef3caae9cb3d976c214ace1f2937e133263c9');
  });

  it('Twilio: HMAC-SHA1 over the address and the sorted fields, base64 (self-derived vector: Twilio publishes no auth token for its example)', () => {
    const v = { scheme: 'hmac-sha1', header: 'x-twilio-signature', signed: '{url}{form}', encoding: 'base64' } as never;
    const body = 'CallSid=CA1234567890ABCDE&Caller=%2B12349013030&Digits=1234&From=%2B12349013030&To=%2B18005551212';
    expect(signature(v, '12345', body, noHeader, 'https://mycompany.com/myapp.php?foo=1&bar=2')).toBe('0/KCTR6DLpKmkAf8muzZqo1nDgQ=');
  });

  it('GitLab compares the token as is; a missing or different token is refused', () => {
    const v = verifier('gitlab', 'issue-event') as never;
    const at = (given?: string) => signatureHolds(v, 'tok', '{}', (n) => (n === 'x-gitlab-token' ? given : undefined), 0, 1);
    expect([at('tok'), at('tok '), at(undefined)]).toEqual(['ok', 'bad', 'bad']);
  });

  it('a body that contains a template token cannot change what is signed', () => {
    const v = { scheme: 'hmac-sha256', header: 'h', signed: '{body}|{header.x}', encoding: 'hex' } as never;
    expect(signature(v, 's', '{header.x}', (n) => (n === 'x' ? 'INJECTED' : undefined))).toBe(createHmac('sha256', 's').update('{header.x}|INJECTED').digest('hex'));
  });

  it('a timestamped signature in base64 keeps its trailing padding', () => {
    const v = { scheme: 'timestamped-v1', header: 'sig', signed: '{t}.{body}', encoding: 'base64' } as never;
    const mac = createHmac('sha256', 's').update('100.{}').digest('base64');
    expect(mac.endsWith('=')).toBe(true);
    const at = (given: string) => signatureHolds(v, 's', '{}', (n) => (n === 'sig' ? given : undefined), 100_000, 1000);
    expect([at('t=100,v1=' + mac), at('t=100,v1=' + mac.replace(/=+$/, '')), at('t=100')]).toEqual(['ok', 'bad', 'bad']);
  });
});
