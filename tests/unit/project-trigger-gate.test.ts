import { describe, expect, it } from 'vitest';
import { triggerGate } from '../../server/src/features/projects/triggers.ts';
import { workflowTriggersConfig } from '../../server/src/shared/config/workflow-triggers.ts';
import type { ProjectTriggers } from '../../contracts/projects.ts';

const projects: Record<string, { triggers?: ProjectTriggers }> = { home: {}, open: { triggers: { webhooks: true } }, closed: {} };
const registry = (personal: { triggers?: ProjectTriggers } = {}) => ({ get: (id: string) => (id === 'personal' ? personal : projects[id]), personalId: () => 'personal' });

describe('the webhook opt-in for a workflow with and without a project', () => {
  const config = workflowTriggersConfig({});

  it('points a workflow with no project at "Runs in project" and the Triggers settings, and still refuses it', () => {
    const why = triggerGate(config, registry())('webhooks', null);
    expect(why).toMatch(/this workflow has no project/);
    expect(why).toMatch(/"Runs in project"/);
    expect(why).toMatch(/under Triggers/);
  });

  it('says where to turn it on in a project, allows an opted-in project, and keeps the kill switch first', () => {
    expect(triggerGate(config, registry())('webhooks', 'closed')).toMatch(/off in this project: turn them on in Project settings, under Triggers/);
    expect(triggerGate(config, registry())('webhooks', 'open')).toBeNull();
    expect(triggerGate(workflowTriggersConfig({ ACC_WORKFLOW_WEBHOOKS: '0' }), registry())('webhooks', null)).not.toMatch(/Runs in project/);
  });

  it('changes nothing for a personal space that was already opted in', () => {
    expect(triggerGate(config, registry({ triggers: { webhooks: true } }))('webhooks', null)).toBeNull();
  });
});
