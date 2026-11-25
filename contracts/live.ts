export const LIVE_EVENT_NAMES = ['session-started', 'session-settled', 'inbox-changed', 'workflow-run-finished', 'background-spend-changed', 'board-changed', 'iteration-changed', 'agile-ritual-posted', 'browser-session-changed'] as const;
export type LiveEventName = (typeof LIVE_EVENT_NAMES)[number];

// Names and ids only: a reader refetches what it shows through its own, authorised request.
export interface LiveEvent { name: LiveEventName; projectId?: string; sessionId?: string; runId?: string; cardId?: string; ritual?: string }
