import { describe, expect, it } from 'vitest';
import type { SettingView } from '../../contracts/api.ts';
import { listed } from '../../web/src/features/settings/developer.ts';

const s = (key: string, internal: boolean, source: SettingView['source'] = 'default', risky: string | null = null) => ({ key, internal, source, risky }) as SettingView;

describe('developer settings', () => {
  it('hide internal settings at their default only, and show everything when asked', () => {
    const all = [s('A', false), s('B', true), s('C', true, 'saved'), s('D', true, 'environment')];
    expect(listed(all, false).map((x) => x.key)).toEqual(['A', 'C', 'D']);
    expect(listed(all, true)).toHaveLength(4);
  });

  it('keep a risky setting listed even when it is internal and at its default', () => {
    expect(listed([s('R', true, 'default', 'Turns a guard off.')], false).map((x) => x.key)).toEqual(['R']);
  });
});
