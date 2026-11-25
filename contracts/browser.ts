import type { FileRef } from './files.ts';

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
  // Files this browser downloaded into ERZA's file store; never opened or run.
  files?: FileRef[];
  // True while ERZA types a saved sign-in: the live picture pauses until it is done.
  signingIn?: boolean;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  closeReason?: BrowserCloseReason;
}

// enabled false: the feature is off; problem: why no session can start, in plain words, or null; problemDetail: the technical fix.
export interface BrowserSessionsResponse { sessions: BrowserSessionView[]; max: number; enabled: boolean; problem: string | null; problemDetail?: string | null }

// profileId: open with a saved profile of the project (its sign-ins); one browser at a time may use a profile.
export interface BrowserStartRequest { projectId: string; url?: string; profileId?: string }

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

// A saved profile: the cookies and site storage of a browser, sealed on this computer, never readable by an agent.
// authorityDomains: sites it is signed in on, so the agent asks before acting there. inUse: an open browser holds it.
export interface BrowserProfileView { id: string; projectId: string; name: string; authorityDomains: string[]; bytes: number; inUse: boolean; createdAt: string; lastUsedAt: string; expiresAt: string }
export interface BrowserProfilesResponse { profiles: BrowserProfileView[]; max: number }
export interface BrowserProfileCreateRequest { name: string }

// A sign-in kept in the vault for one exact https origin. The user name and password are never sent back.
export interface BrowserSignInView { id: string; projectId: string; label: string; origin: string; createdAt: string; lastUsedAt: string | null }
// enabled: ACC_BROWSER_VAULT_SIGNIN; vault: whether this computer can seal secrets at all.
export interface BrowserSignInsResponse { signIns: BrowserSignInView[]; max: number; enabled: boolean; vault: boolean }
export interface BrowserSignInCreateRequest { label: string; origin: string; username: string; password: string }

// A project's rule for one site and its subdomains. allow: the agent acts where the person is signed in without asking
// (payments, personal data, posting and passwords still follow their own rules); never: the browser never opens it.
export const BROWSER_SITE_DECISIONS = ['allow', 'never'] as const;
export type BrowserSiteDecision = (typeof BROWSER_SITE_DECISIONS)[number];
export interface BrowserSiteRule { domain: string; decision: BrowserSiteDecision; by: string; at: string; risk?: 'loosens' }
export interface BrowserSitesResponse { sites: BrowserSiteRule[]; max: number }
export interface BrowserSiteRequest { decision: BrowserSiteDecision }

// One action of a Browser actions workflow step. An element is found by its role and name, its label, or its exact text.
export interface BrowserActTarget { role?: string; name?: string; label?: string; text?: string }
export type BrowserActStep =
  | { do: 'click'; target: BrowserActTarget }
  | { do: 'type'; target: BrowserActTarget; text: string; submit?: boolean }
  | { do: 'select'; target: BrowserActTarget; values: string[] }
  | { do: 'press'; key: string };
