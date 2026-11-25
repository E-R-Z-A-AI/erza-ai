import { describe, expect, it } from 'vitest';
import { scopesFor } from '../../server/src/features/connections/oauth.ts';
import { harness } from '../support/connectors.ts';

const G = 'https://www.googleapis.com/auth/';
const make = () => harness('google-docs', { creds: { access: 'AT-docs-123456' }, scopes: [`${G}documents.readonly`, `${G}documents`] });

describe('google docs', () => {
  it('runs every action against its recorded answer with the bearer token', async () => {
    const h = make();
    const got = await h.calls.execute('c1', 'google-docs', 'get-document', { documentId: 'doc123' });
    expect(got.output).toMatchObject({ id: 'doc123', title: 'Meeting notes', revision: 'rev-1' });
    expect((await h.calls.execute('c1', 'google-docs', 'create-document', { title: 'New notes' })).output).toEqual({ id: 'doc789', title: 'New notes' });
    expect((await h.calls.execute('c1', 'google-docs', 'replace-text', { documentId: 'doc456', find: 'a', replace: 'b' })).output).toEqual({ id: 'doc456', changed: 3 });
    expect(h.seen.every((s) => (s.init?.headers as Record<string, string>).authorization === 'Bearer AT-docs-123456')).toBe(true);
  });

  it('append-text sends endOfSegmentLocation and no index', async () => {
    const h = make();
    const out = await h.calls.execute('c1', 'google-docs', 'append-text', { documentId: 'doc123', text: 'More' });
    expect(out.output).toEqual({ id: 'doc123', revision: 'rev-2' });
    const body = JSON.parse(String(h.seen[0]!.init!.body)) as { requests: { insertText: Record<string, unknown> }[] };
    expect(body.requests[0]!.insertText).toEqual({ text: 'More', endOfSegmentLocation: {} });
    expect(JSON.stringify(body)).not.toMatch(/"index"/);
  });

  it('asks only for documents on append, and marks the read untrusted', () => {
    const h = make();
    expect(scopesFor(h.def, ['append-text'])).toEqual([`${G}documents`]);
    expect(h.def.actions.find((a) => a.id === 'get-document')?.untrusted).toBe(true);
    expect(h.def.actions.find((a) => a.id === 'append-text')?.untrusted).toBeUndefined();
  });

  it('a connection without the edit permission cannot append', () => {
    const h = harness('google-docs', { creds: { access: 'AT' }, scopes: [`${G}documents.readonly`] });
    expect(h.calls.problem('c1', 'google-docs', 'append-text')).toMatch(/without the permission/);
  });
});
