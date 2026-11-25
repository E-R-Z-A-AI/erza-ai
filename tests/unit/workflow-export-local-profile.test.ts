import { describe, expect, it } from 'vitest';
import type { WorkflowVersion } from '../../contracts/workflows.ts';
import { resolveClosure } from '../../server/src/features/export/closure.ts';

const version = (profileId: string) => ({
  pins: [], definition: { nodes: [{ id: 'sum', type: 'model.call', config: { profileId } }] },
}) as unknown as WorkflowVersion;

describe('export closure with a local model profile', () => {
  it('says a local model cannot go to a client instead of blaming the file name', () => {
    expect(() => resolveClosure(version('local:provider-1:qwen2.5:7b'), { get: () => null })).toThrow(/model on this computer.*API provider profile/);
  });
  it('still resolves an API profile', () => {
    const out = resolveClosure(version('agent-1'), { get: () => ({ content: { id: 'agent-1' } }) });
    expect(out.entries.map((e) => e.path)).toEqual(['closure/profile/agent-1.json']);
  });
});
