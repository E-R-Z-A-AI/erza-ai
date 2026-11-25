import { describe, expect, it } from 'vitest';
import { prdDraft } from '../../web/src/features/harness/prd.ts';

describe('a PRD turned into a spec request', () => {
  it('names a file when given one path', () => {
    const d = prdDraft('D:/docs/product requirements.md');
    expect(d.startsWith('Turn the PRD in this file into specs: D:/docs/product requirements.md\nRead it whole')).toBe(true);
    expect(d).toMatch(/coverage table/);
    expect(d).toMatch(/word for word/);
  });
  it('carries pasted text after the steps', () => {
    const d = prdDraft('# Checkout\nUsers pay by card.\n');
    expect(d).toMatch(/^Turn the PRD below into specs\./);
    expect(d.endsWith('The PRD:\n# Checkout\nUsers pay by card.')).toBe(true);
  });
});
