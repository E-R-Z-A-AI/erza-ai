import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';

// A .tsx module is loaded by a computed path: the server project that typechecks tests does not compile JSX.
const HEADER = '../../web/src/features/sessions/SessionHeader.tsx';
const { SessionHeader } = (await import(HEADER)) as { SessionHeader: unknown };

const base = { id: 's1', provider: 'claude', projectId: 'p1', projectName: 'P', root: 'D:/p', title: 'Fix it', status: 'completed', createdAt: 'now', updatedAt: 'now', providerSessionId: null, model: null, mode: 'default', turn: 1, droppedEvents: 0, events: [] } as unknown as SessionRecord;
const html = (record: SessionRecord) => renderToStaticMarkup(createElement(SessionHeader as never, { record, spend: null, runtime: 'Claude Code', modeLabel: 'Default', active: false, dangerous: false, details: false, renaming: false, onRename: async () => true, onDetails: () => {} }));

describe('the session header', () => {
  it('marks a session the person ran without isolation, with the reason on the session', () => {
    const out = html({ ...base, withoutIsolation: true, sandbox: { mode: 'preferred', active: false, backend: null, chosen: true, note: 'Not sandboxed (your choice): its hooks cannot run inside it.' } });
    expect(out).toContain('Not sandboxed (your choice)');
    expect(out).toContain('its hooks cannot run inside it');
  });

  it('says nothing of the kind for an isolated session', () => {
    expect(html({ ...base, sandbox: { mode: 'preferred', active: true, backend: 'mxc', note: 'Sandboxed.' } })).not.toContain('your choice');
  });
});
