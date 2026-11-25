import { LIVE_EVENT_NAMES, type LiveEvent } from '../../../../contracts/live.ts';
import type { AppEvent } from './bus.ts';

export function liveEvent(e: AppEvent): LiveEvent | null {
  if (e.name === 'iteration-started' || e.name === 'iteration-ended' || e.name === 'iteration-closed') return { name: 'iteration-changed', projectId: e.projectId };
  if (e.name === 'board-card-changed') return { name: 'board-changed', projectId: e.projectId, cardId: e.cardId };
  if (!(LIVE_EVENT_NAMES as readonly string[]).includes(e.name)) return null;
  const out: LiveEvent = { name: e.name as LiveEvent['name'] };
  if ('projectId' in e && e.projectId) out.projectId = e.projectId;
  if ('sessionId' in e) out.sessionId = e.sessionId;
  if ('ritual' in e) out.ritual = e.ritual;
  if ('runId' in e) out.runId = e.runId;
  return out;
}
