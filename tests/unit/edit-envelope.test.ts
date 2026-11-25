import { describe, expect, it } from 'vitest';
import { applyEdits, envelopeSchema, parseEdits, targetSections } from '../../server/src/features/kit-numbers/envelope.ts';

const DOC = ['# Title', 'intro', '', '## Setup', 'run `a.py`', 'then wait', '', '## Usage', 'run `a.py` again', '### Deep', 'detail', '## End', 'bye'].join('\n');

describe('the edit envelope for small models', () => {
  it('sends only the section a finding names, with its subsections', () => {
    expect(targetSections(DOC, ['`README.md:5` names a.py'])).toBe('## Setup\nrun `a.py`\nthen wait\n');
    expect(targetSections(DOC, ['`README.md:9` x'])).toBe('## Usage\nrun `a.py` again\n### Deep\ndetail');
    expect(targetSections(DOC, ['`README.md:5` x', '`README.md:6` y'])).toBe('## Setup\nrun `a.py`\nthen wait\n');
  });

  it('sends the whole doc when a finding names no line', () => {
    expect(targetSections(DOC, ['`README.md` is old'])).toBe(DOC);
  });

  it('limits the path to the doc in scope', () => {
    const schema = envelopeSchema('README.md') as { properties: { edits: { items: { properties: { path: { enum: string[] } } } } } };
    expect(schema.properties.edits.items.properties.path.enum).toEqual(['README.md']);
    expect(parseEdits('{"edits":[{"path":"other.md","search":"a","replace":"b"}]}', 'README.md')).toMatchObject({ code: 'path-not-allowed' });
  });

  it('treats anything but the exact envelope as a refusal', () => {
    expect(parseEdits('here is the fix', 'README.md')).toMatchObject({ code: 'invalid-envelope' });
    expect(parseEdits('{"edits":[{"path":"README.md","search":1,"replace":"b"}]}', 'README.md')).toMatchObject({ code: 'invalid-envelope' });
    expect(parseEdits('```json\n{"edits":[]}\n```', 'README.md')).toEqual({ edits: [] });
  });

  it('applies an edit only when search is a verbatim unique substring', () => {
    expect(applyEdits(DOC, [{ path: 'README.md', search: 'then wait', replace: 'then stop' }])).toEqual({ text: DOC.replace('then wait', 'then stop') });
    expect(applyEdits(DOC, [{ path: 'README.md', search: 'run `a.py`', replace: 'x' }])).toMatchObject({ code: 'search-not-unique' });
    expect(applyEdits(DOC, [{ path: 'README.md', search: 'not there', replace: 'x' }])).toMatchObject({ code: 'search-not-found' });
    expect(applyEdits(DOC, [{ path: 'README.md', search: '', replace: 'x' }])).toMatchObject({ code: 'search-empty' });
  });
});
