import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

// A .tsx module is loaded by a computed path: the server project that typechecks tests does not compile JSX.
const HELD = '../../web/src/features/sessions/HeldControls.tsx';
const { HeldControls } = (await import(HELD)) as { HeldControls: (p: { held: boolean; reason: string; children: unknown }) => ReturnType<typeof createElement> };
const html = (held: boolean) => renderToStaticMarkup(createElement(HeldControls as never, { held, reason: 'The workflow decides who works on each step.' }, createElement('button', { type: 'button' }, 'Agent'), createElement('select', { defaultValue: 'ask' }, createElement('option', { value: 'ask' }, 'Ask'))));

describe('the agent controls while a workflow is chosen', () => {
  it('are disabled together and say why, keeping their values', () => {
    const out = html(true);
    expect(out).toMatch(/<fieldset disabled="" aria-describedby="([^"]+)"/);
    const [, id] = out.match(/aria-describedby="([^"]+)"/)!;
    expect(out).toContain(`<p id="${id}"`);
    expect(out).toContain('The workflow decides who works on each step.');
    expect(out).toContain('<option value="ask" selected="">Ask</option>');
  });

  it('are usable again with no line once the workflow is cleared', () => {
    const out = html(false);
    expect(out).not.toContain('disabled=""');
    expect(out).not.toContain('aria-describedby');
    expect(out).not.toContain('The workflow decides');
  });
});

describe('asking Auto from the composer', () => {
  it('is skipped while a workflow is chosen and resumes once it is cleared', async () => {
    const { autoWanted } = await import('../../web/src/features/sessions/autoGate.ts');
    const base = { prompt: 'fix the tests' };
    expect(autoWanted({ ...base, paused: true })).toBe(false);
    expect(autoWanted({ ...base, paused: false })).toBe(true);
    expect(autoWanted({ ...base, paused: false, prompt: '  ' })).toBe(false);

  });
});
