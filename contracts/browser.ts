export const BROWSER_CONTROLLERS = ['agent', 'person', 'paused'] as const;
export type BrowserController = (typeof BROWSER_CONTROLLERS)[number];

export const BROWSER_STATUSES = ['starting', 'open', 'closed'] as const;
export type BrowserStatus = (typeof BROWSER_STATUSES)[number];

export const BROWSER_CLOSE_REASONS = ['person', 'agent', 'owner-ended', 'idle', 'lifetime', 'crashed', 'shutdown', 'recovered', 'launch-failed'] as const;
export type BrowserCloseReason = (typeof BROWSER_CLOSE_REASONS)[number];

export const BROWSER_ACTION_CLASSES = ['read', 'act', 'sensitive', 'refused'] as const;
export type BrowserActionClass = (typeof BROWSER_ACTION_CLASSES)[number];

export interface BrowserTab { tabId: string; url: string; title: string; active: boolean }

// A sensitive action waiting for the person, answered in the conversation (approvalId); null when the agent asked the person to take over.
export interface BrowserPending { approvalId: string | null; summary: string; host: string }

// A site the browser was not let through to, and why, in the proxy's own words.
// listable: the owner can allow the host by listing it, with its port, under the project's private hosts.
export interface BrowserRefusal { host: string; why: string; listable: boolean }

export interface BrowserSessionView {
  id: string;
  projectId: string;
  owner: { kind: 'session' | 'run' | 'person'; id: string };
  status: BrowserStatus;
  controller: BrowserController;
  // Grows by one on every change of controller; control and input requests carry the value they saw.
  epoch: number;
  tabs: BrowserTab[];
  viewport: { width: number; height: number };
  profile: { id: string; name: string } | null;
  // Cookie domains where the person signed in; the agent asks before acting there.
  authorityDomains: string[];
  pending: BrowserPending | null;
  // The latest refusals, so the panel can say why a page did not open instead of leaving the proxy's error in the picture.
  refusals: BrowserRefusal[];
  // Whether this viewer may take control: the person at this computer.
  mayControl: boolean;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  closeReason?: BrowserCloseReason;
}

// enabled false: the feature is off; problem: why no session can start, in plain words, or null; problemDetail: the technical fix.
export interface BrowserSessionsResponse { sessions: BrowserSessionView[]; max: number; enabled: boolean; problem: string | null; problemDetail?: string | null }

export interface BrowserStartRequest { projectId: string; url?: string }

export const BROWSER_CONTROL_ACTIONS = ['take', 'return', 'pause', 'resume'] as const;
// Return only. allowDomains: authority domains the agent may act on for this session without asking; askDomains: sites the person left on "Ask each time".
export interface BrowserControlRequest { action: (typeof BROWSER_CONTROL_ACTIONS)[number]; epoch: number; allowDomains?: string[]; askDomains?: string[] }

// x, y: CSS pixels of the page viewport. mods: Alt 1, Ctrl 2, Meta 4, Shift 8.
export type BrowserInputEvent =
  | { t: 'move'; x: number; y: number }
  | { t: 'down' | 'up'; x: number; y: number; button: 'left' | 'middle' | 'right'; clicks?: number }
  | { t: 'wheel'; x: number; y: number; dx: number; dy: number }
  | { t: 'key'; phase: 'down' | 'up'; key: string; code: string; mods: number }
  | { t: 'text'; text: string };
export interface BrowserInputRequest { epoch: number; tabId: string; events: BrowserInputEvent[] }

export const BROWSER_TAB_ACTIONS = ['open', 'activate', 'close', 'navigate', 'back', 'forward', 'reload'] as const;
export interface BrowserTabRequest { action: (typeof BROWSER_TAB_ACTIONS)[number]; epoch: number; tabId?: string; url?: string }

// The SSE stream of one session. jpeg: base64. seq grows per session; a viewer may skip frames.
export type BrowserStreamEvent =
  | { type: 'state'; session: BrowserSessionView }
  | { type: 'frame'; tabId: string; seq: number; at: number; width: number; height: number; jpeg: string }
  | { type: 'closed'; reason: BrowserCloseReason };

export interface BrowserActionRow { seq: number; at: string; actor: 'agent' | 'person' | 'app'; kind: string; class: BrowserActionClass; host: string | null; outcome: string }
export interface BrowserActionsResponse { rows: BrowserActionRow[]; next: number | null }
