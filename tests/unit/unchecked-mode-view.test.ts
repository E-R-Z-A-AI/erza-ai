import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';
import { AGY_DESCRIPTOR } from '../../server/src/features/sessions/providers/agy.ts';

// A .tsx module is loaded by a computed path: the server project that typechecks tests does not compile JSX.
const HEADER = '../../web/src/features/sessions/SessionHeader.tsx';
const PICKER = '../../web/src/features/sessions/ModePicker.tsx';
const { SessionHeader } = (await import(HEADER)) as { SessionHeader: unknown };
const { ModePicker } = (await import(PICKER)) as { ModePicker: unknown };

const SAID = 'Plan mode: Antigravity may still run commands; ERZA cannot check them.';
const base = { id: 's1', provider: 'agy', projectId: 'p1', projectName: 'P', root: 'D:/p', title: 'Plan it', status: 'completed', createdAt: 'now', updatedAt: 'now', providerSessionId: null, model: null, mode: 'plan', turn: 1, droppedEvents: 0, events: [] } as unknown as SessionRecord;
const header = (record: SessionRecord, unchecked: string | null) => renderToStaticMarkup(createElement(SessionHeader as never, { record, spend: null, runtime: 'Antigravity CLI', modeLabel: 'Plan mode', active: false, dangerous: false, unchecked, studyLimit: AGY_DESCRIPTOR.study!.limit, details: false, renaming: false, onRename: async () => true, onDetails: () => {} }));

describe('a mode ERZA cannot check', () => {
  it('is marked plainly on the chat header, and a study chat no longer claims its tools did not run', () => {
    const out = header({ ...base, study: true } as SessionRecord, SAID);
    expect(out).toContain(SAID);
    expect(out).not.toContain('its tools did not run');
    expect(header(base, null)).not.toContain('mode-unchecked');
  });

  it('is marked in the mode picker', () => {
    const out = renderToStaticMarkup(createElement(ModePicker as never, { modes: AGY_DESCRIPTOR.modes, value: 'plan', agent: 'Antigravity CLI', onChange: () => {} }));
    expect(out).toContain(SAID);
  });
});
