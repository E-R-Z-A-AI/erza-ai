import { describe, expect, it } from 'vitest';
import { AUTO_AGENT } from '../../contracts/api.ts';
import { newChatDefaults } from '../../server/src/features/settings/index.ts';

const modes = () => [{ value: 'default', label: 'Ask', dangerous: false }];

describe('the agent a new chat starts with', () => {
  it('is Auto when none is saved and routing is on, so the runtime default model never decides', () => {
    expect(newChatDefaults({ defaultAgent: '', defaultMode: '', routingMode: 'on' }, modes as never).agent).toBe(AUTO_AGENT);
  });
  it('is the first runtime when none is saved and routing is off', () => {
    expect(newChatDefaults({ defaultAgent: '', defaultMode: '', routingMode: 'off' }, modes as never).agent).toBeNull();
  });
  it('is the saved agent when one is saved', () => {
    expect(newChatDefaults({ defaultAgent: 'claude', defaultMode: '', routingMode: 'on' }, modes as never).agent).toBe('claude');
  });
});

describe('a saved mode with no saved agent', () => {
  it('keeps the first runtime so the saved mode is not dropped', () => {
    expect(newChatDefaults({ defaultAgent: '', defaultMode: 'default', routingMode: 'on' }, modes as never).agent).toBeNull();
  });
});
