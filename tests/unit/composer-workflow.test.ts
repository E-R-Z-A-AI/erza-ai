import { describe, expect, it } from 'vitest';
import type { AssistantRouteResponse } from '../../contracts/assistant.ts';
import { workflowBody, workflowSent } from '../../web/src/features/assistant/workflowChat.ts';

const decision = { route: 'answer', confidence: 1, reason: 'You chose to send this to a workflow.' } as AssistantRouteResponse['decision'];

describe('sending from the new-chat composer to a workflow', () => {
  it('names the workflow and project, and continues a run only for the workflow that asked', () => {
    expect(workflowBody('hi', 'w1', 'p1', null)).toEqual({ text: 'hi', workflowId: 'w1', projectId: 'p1' });
    expect(workflowBody('yes', 'w1', 'p1', { workflowId: 'w1', runId: 'r1' })).toEqual({ text: 'yes', workflowId: 'w1', projectId: 'p1', conversationId: 'r1' });
    expect(workflowBody('yes', 'w2', 'p1', { workflowId: 'w1', runId: 'r1' })).not.toHaveProperty('conversationId');
  });

  it('keeps the reply as a turn, holds the run open while it waits for a reply, and points to the Inbox when it parks', () => {
    const done = workflowSent('hi', 'w1', 'p1', { decision, answer: { text: 'hi!', sources: [] }, workflow: { runId: 'r1', status: 'finished', inbox: false } });
    expect(done).toEqual({ turn: { asked: 'hi', answered: 'hi!', sources: [], projectId: 'p1' }, conversation: null, inbox: false });
    expect(workflowSent('hi', 'w1', 'p1', { decision, answer: { text: 'Which one?', sources: [] }, workflow: { runId: 'r2', status: 'waiting', inbox: false, awaiting: true } }).conversation).toEqual({ workflowId: 'w1', runId: 'r2' });
    expect(workflowSent('hi', 'w1', 'p1', { decision, answer: { text: 'Waiting for approval.', sources: [] }, workflow: { runId: 'r3', status: 'waiting', inbox: true } })).toMatchObject({ conversation: null, inbox: true });
  });
});
