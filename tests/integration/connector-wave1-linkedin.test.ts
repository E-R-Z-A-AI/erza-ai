import { describe, expect, it } from 'vitest';
import { ConnectionProblem } from '../../server/src/features/connections/calls.ts';
import { NeedsReconnect, scopesFor } from '../../server/src/features/connections/oauth.ts';
import { harness } from '../support/connectors.ts';

const SCOPES = ['openid', 'profile', 'w_member_social'];
const make = () => harness('linkedin', { creds: { access: 'AT-li-0123456' }, scopes: SCOPES });

describe('linkedin', () => {
  it('reads the profile and returns the new post urn from x-restli-id', async () => {
    const h = make();
    expect((await h.calls.execute('c1', 'linkedin', 'get-profile', {})).output).toEqual({ id: 'AbC123xyz', name: 'Sample Member' });
    const post = await h.calls.execute('c1', 'linkedin', 'create-text-post', { person_id: 'AbC123xyz', text: 'Hello' });
    expect(post.output).toEqual({ _headers: { 'x-restli-id': 'urn:li:share:7000000000000000001' } });
    const sent = h.seen.at(-1)!;
    expect(JSON.parse(String(sent.init!.body))).toMatchObject({ author: 'urn:li:person:AbC123xyz', commentary: 'Hello', lifecycleState: 'PUBLISHED' });
    expect(sent.init!.headers).toMatchObject({ 'Linkedin-Version': '202411', 'X-Restli-Protocol-Version': '2.0.0' });
    expect((await h.calls.execute('c1', 'linkedin', 'create-link-post', { person_id: 'AbC123xyz', text: 'Read', url: 'https://example.com', title: 'Example' })).ok).toBe(true);
    expect((await h.calls.execute('c1', 'linkedin', 'delete-post', { urn: 'urn:li:share:7000000000000000001' })).ok).toBe(true);
    expect(h.seen.at(-1)!.url).toContain('/rest/posts/urn%3Ali%3Ashare%3A7000000000000000001');
  });

  it('asks for w_member_social only on posting and deleting, and openid profile on the profile', () => {
    const h = make();
    for (const a of ['create-text-post', 'create-link-post', 'delete-post']) expect(scopesFor(h.def, [a])).toEqual(['w_member_social']);
    expect(scopesFor(h.def, ['get-profile'])).toEqual(['openid', 'profile']);
  });

  it('both writing actions and delete ask first, and a delete id that is not a post urn is refused', async () => {
    const h = make();
    expect(h.calls.describe('c1', 'linkedin', 'create-text-post', { person_id: 'x', text: 'y' }).risky).toBe('publish');
    expect(h.calls.describe('c1', 'linkedin', 'create-link-post', { person_id: 'x', text: 'y', url: 'https://e.com', title: 't' }).risky).toBe('publish');
    expect(h.calls.describe('c1', 'linkedin', 'delete-post', { urn: 'urn:li:share:1' }).risky).toBe('delete');
    expect(() => h.calls.describe('c1', 'linkedin', 'delete-post', { urn: '../me' })).toThrow(/does not look right/);
  });

  it('a sign-in past its date with no refresh token gives the reconnect message and sends nothing', async () => {
    const h = harness('linkedin', { creds: {}, scopes: SCOPES, oauth: { fresh: async () => { throw new NeedsReconnect('The sign-in ended and LinkedIn gave no refresh token.'); } } });
    const err = await h.calls.execute('c1', 'linkedin', 'get-profile', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConnectionProblem);
    expect((err as ConnectionProblem).code).toBe('reconnect');
    expect(h.seen).toHaveLength(0);
  });
});
