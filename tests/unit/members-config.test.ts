import { describe, expect, it } from 'vitest';
import { configKeys, loadConfig } from '../../server/src/shared/config.ts';

describe('company mode settings (spec 36)', () => {
  it('refuses company mode while the only identity is the local owner', () => {
    expect(loadConfig({}).agileCompanyMode).toBe(false);
    expect(() => loadConfig({ ACC_AGILE_COMPANY_MODE: '1' })).toThrow(/real sign-in/);
  });

  it('has no setting that turns off the role check or the separation rule', () => {
    const suspect = /ROLE|SEPARAT|ORIGINAT|TWO_PERSON|SELF_APPROV|COMPANY|(^|_)MEMBERS?_(CHECK|OFF|BYPASS|DISABLE)/;
    const found = configKeys({}).map((k) => k.name).filter((name) => suspect.test(name));
    expect(found).toEqual(['ACC_AGILE_COMPANY_MODE']);
  });
});
