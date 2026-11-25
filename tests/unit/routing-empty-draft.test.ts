import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RoutingDecision } from '../../contracts/api.ts';

// .tsx modules load by a computed path: the server project that typechecks tests does not compile JSX.
const SELECT = '../../web/src/features/sessions/RuntimeModeSelect.tsx';
const ALWAYS = '../../web/src/features/routing/AlwaysUse.tsx';
const { RuntimeModeSelect } = (await import(SELECT)) as { RuntimeModeSelect: (p: object) => ReturnType<typeof createElement> };
const { AlwaysUse } = (await import(ALWAYS)) as { AlwaysUse: (p: object) => ReturnType<typeof createElement> };

const provider = { id: 'claude', name: 'Claude Code', modes: [{ value: 'default', label: 'Default', note: '' }], defaultMode: 'default', notes: [], notice: null, capabilities: { approvals: true, resume: true, cancel: true, hookEvents: true, floorsTools: true } };
const render = (auto: object) => renderToStaticMarkup(createElement(RuntimeModeSelect as never, { providers: [provider], value: { provider: '', mode: '', auto: true }, onChange: () => {}, auto }));

describe('Auto decides nothing before the person writes', () => {
  it('an empty draft shows one neutral line, with no pick, cost or Always use', () => {
    const html = render({ decision: null, error: null, fresh: false, idle: true });
    expect(html).toContain('Auto picks once you describe the task.');
    expect(html).not.toContain('$');
    expect(html).not.toContain('Always use');
    expect(html).not.toContain('reading your request');
  });

  it('once there is text and no answer yet, it says it is reading', () => {
    expect(render({ decision: null, error: null, fresh: false, idle: false })).toContain('Auto is reading your request');
  });

  it('never offers Always use for work it could not read', () => {
    const decision = { chosen: { profileId: 'x' }, pinned: false, label: 'X', read: { kind: 'unknown' } } as unknown as RoutingDecision;
    const project = { id: 'p1', name: 'P' };
    expect(renderToStaticMarkup(createElement(AlwaysUse as never, { decision, project }))).toBe('');
    const known = { ...decision, read: { kind: 'question' } };
    expect(renderToStaticMarkup(createElement(AlwaysUse as never, { decision: known, project }))).toContain('Always use this for question work here');
  });
});
