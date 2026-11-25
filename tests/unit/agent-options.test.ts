import { describe, expect, it } from 'vitest';
import { agentOptions } from '../../web/src/features/agents/agentOptions.ts';
import { LIVE_PROFILES } from '../support/liveProfiles.ts';

const options = agentOptions(LIVE_PROFILES);
const groups = [...new Set(options.map((o) => o.group))];

describe('agentOptions', () => {
  it('groups by runtime, then local models, then the person\'s own API profiles', () => {
    expect(groups).toEqual(['Claude Code', 'Codex', 'Grok', 'Local models', 'Your API profiles']);
  });

  it('collapses the plain entry and its default-model twin into one option that resolves both ids', () => {
    const defaults = options.filter((o) => o.label === 'Claude Code · default model');
    expect(defaults).toHaveLength(1);
    expect(defaults[0]).toMatchObject({ value: 'claude', also: ['claude:default'] });
    expect(options.some((o) => o.value === 'claude:default')).toBe(false);
  });

  it('marks pinned versions older and keeps the current aliases and other runtimes\' models plain', () => {
    expect(options.filter((o) => o.older).map((o) => o.value)).toEqual(['claude:claude-fable-5-1', 'claude:claude-opus-4-8', 'claude:claude-haiku-4-5-20251001']);
    expect(options.find((o) => o.value === 'claude:opus')?.row).toBe('Opus 5.5');
  });

  it('disables an unavailable profile and gives the reason', () => {
    expect(options.find((o) => o.value === 'local:provider-1:llama')).toMatchObject({ disabled: true, detail: 'The model server is not running.', group: 'Local models' });
  });
});
