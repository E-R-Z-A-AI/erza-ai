import { describe, expect, it } from 'vitest';
import { profileEntry } from '../../server/src/features/export/profile-entry.ts';

describe('the profile an export carries', () => {
  it('names a variable for a key kept in the vault, and the address ERZA really calls', () => {
    expect(profileEntry({ runtime: 'claude', model: 'haiku', launch: { baseUrl: 'https://api.anthropic.com', keyProvider: 'provider-1' } }))
      .toEqual({ runtime: 'claude', model: 'haiku', baseUrl: 'https://api.anthropic.com/v1', keyEnv: 'ANTHROPIC_API_KEY' });
  });

  it('keeps a variable the profile already names, and no key where none is used', () => {
    expect(profileEntry({ runtime: 'api', model: 'm', launch: { baseUrl: 'https://gw.example/v1', keyEnv: 'GW_KEY', keyProvider: 'p' } })).toMatchObject({ baseUrl: 'https://gw.example/v1', keyEnv: 'GW_KEY' });
    expect(profileEntry({ runtime: 'api', model: 'm', launch: { baseUrl: 'http://127.0.0.1:11434/v1' } })).toMatchObject({ keyEnv: null });
    expect(profileEntry({ runtime: 'claude-code', model: null })).toEqual({ runtime: 'claude-code', model: null, baseUrl: null, keyEnv: null });
  });
});
