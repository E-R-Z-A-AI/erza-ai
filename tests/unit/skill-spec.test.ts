import { describe, expect, it } from 'vitest';
import { specWarnings } from '../../server/src/features/skills/spec.ts';

const warn = (fields: Record<string, string>, folder = 'pdf-tools') => specWarnings(fields, folder);
const good = { name: 'pdf-tools', description: 'Read and merge PDF files.' };

describe('agentskills.io spec warnings', () => {
  it('a conforming skill has none', () => {
    expect(warn(good)).toEqual([]);
  });

  it('missing name and description', () => {
    expect(warn({})).toEqual(['The name is missing; the spec requires one.', 'The description is missing; the spec requires one.']);
    expect(warn({ name: '  ', description: ' ' })).toHaveLength(2);
  });

  it('name rules: length, charset, hyphens, folder match', () => {
    const long = 'a'.repeat(65);
    expect(warn({ ...good, name: long }, long).join()).toMatch(/65 characters; the spec allows at most 64/);
    expect(warn({ ...good, name: 'PDF_Tools' }, 'PDF_Tools').join()).toMatch(/lowercase letters, digits and hyphens/);
    expect(warn({ ...good, name: '-pdf' }, '-pdf').join()).toMatch(/start or end with a hyphen/);
    expect(warn({ ...good, name: 'pdf-' }, 'pdf-').join()).toMatch(/start or end with a hyphen/);
    expect(warn({ ...good, name: 'pdf--tools' }, 'pdf--tools').join()).toMatch(/consecutive hyphens/);
    expect(warn(good, 'other-folder')).toEqual(['The name must match its folder, "other-folder".']);
    expect(warn({ ...good, name: 'a'.repeat(64) }, 'a'.repeat(64))).toEqual([]);
  });

  it('description and compatibility limits', () => {
    expect(warn({ ...good, description: 'x'.repeat(1024) })).toEqual([]);
    expect(warn({ ...good, description: 'x'.repeat(1025) })).toEqual(['The description is 1025 characters; the spec allows at most 1024.']);
    expect(warn({ ...good, compatibility: 'x'.repeat(500) })).toEqual([]);
    expect(warn({ ...good, compatibility: 'x'.repeat(501) })).toEqual(['The compatibility note is 501 characters; the spec allows at most 500.']);
  });
});
