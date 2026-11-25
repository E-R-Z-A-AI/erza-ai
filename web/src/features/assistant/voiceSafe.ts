import type { AssistantProposal } from '../../../../contracts/api.ts';

// What the server routes to: a screen to open, or a session started in the runtime's default mode with someone there to approve.
// A route the server adds later is not confirmable by voice until it is listed here.
const BY_VOICE: ReadonlySet<string> = new Set<AssistantProposal['route']>(['open', 'skill', 'schedule', 'session']);

export const voiceSafe = (proposal: Pick<AssistantProposal, 'route'>): boolean => BY_VOICE.has(proposal.route);
