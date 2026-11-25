import { describe, expect, it } from 'vitest';
import { builtWords, indexWords } from '../../web/src/features/harness/built.ts';

const indexed = (built: string) => ({ Spec: '01-a.md', Built: built });

describe('what a spec says it has built', () => {
  it('reads the marks and words of SPEC-INDEX', () => {
    expect(indexWords('✅')).toBe('Built');
    expect(indexWords('❌')).toBe('Not built');
    expect(indexWords('✅ cart done')).toBe('Built: cart done');
    expect(indexWords('cart done, receipt open')).toBe('cart done, receipt open');
  });

  it('prefers the tasks when they cover criteria, and falls back to the index otherwise', () => {
    expect(builtWords({ built: 'done', indexed: indexed('❌') })).toEqual({ text: 'Built', from: 'tasks' });
    expect(builtWords({ built: 'partial', indexed: null })).toEqual({ text: 'Partly built', from: 'tasks' });
    expect(builtWords({ built: null, indexed: indexed('✅') })).toEqual({ text: 'Built', from: 'index' });
    expect(builtWords({ built: 'none', indexed: indexed('not built') })).toEqual({ text: 'not built', from: 'index' });
    expect(builtWords({ built: 'none', indexed: indexed('') })).toEqual({ text: 'Not built', from: 'tasks' });
    expect(builtWords({ built: null, indexed: null })).toBeNull();
  });
});
