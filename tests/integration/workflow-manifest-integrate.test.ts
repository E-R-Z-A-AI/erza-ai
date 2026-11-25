import { afterEach, describe, expect, it } from 'vitest';
import { projectFlow, projectWorld, type ProjectWorld } from '../support/project-workflow.ts';
import { draftOf, publish, publishApproved, saveDefinition } from '../support/workflow-manifest.ts';

const worlds: ProjectWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

describe('merging is a widening the person approves', () => {
  it('AC-S22: switching mode to merge makes publish ask for approval and writes an audit row', async () => {
    const w = projectWorld();
    worlds.push(w);
    const flow = (mode: string) => projectFlow(w.projectId, [{ id: 'merge', type: 'git.integrate', config: { branch: 'card/run-1', mode, output: 'merged' } }]);
    const id = await draftOf(w.app, flow('check'), 'Integrate');
    expect((await publishApproved(w.app, id)).version).toBeTruthy();
    await saveDefinition(w.app, id, flow('merge'));
    const asked = await publish(w.app, id);
    expect(asked.status).toBe(200);
    expect(asked.body.approval).toBe('required');
    expect(asked.body.diff).toMatchObject({ widened: ['paths'], added: { paths: ['git:merge-run-branch'] } });
    expect(w.audit().some((a) => a.action === 'manifest approval required' && a.detail.includes('paths'))).toBe(true);
  }, 60_000);
});
