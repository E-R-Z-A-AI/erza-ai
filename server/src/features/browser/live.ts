import type { BrowserContext } from 'playwright-core';
import type { BrowserCloseReason, BrowserPending, BrowserStatus, BrowserStreamEvent } from '../../../../contracts/browser.ts';
import type { FileRef } from '../../../../contracts/files.ts';
import type { ForwardProxy } from '../../shared/net-guard/index.ts';
import type { Controller } from './controller.ts';
import type { BrowserOwner } from './sessions.ts';
import { allowedBy, type SiteRules } from './site-rules.ts';
import type { TabHost } from './tabs.ts';

// One open browser: its process, its proxy, who drives it, and what it learned about the person's sign-ins.
export interface LiveBrowser extends TabHost {
  id: string;
  projectId: string;
  owner: BrowserOwner;
  createdAt: string;
  expiresAt: string;
  lastActive: number;
  status: BrowserStatus;
  closeReason?: BrowserCloseReason;
  context: BrowserContext | null;
  proxy: ForwardProxy | null;
  pid: number | null;
  dir: string;
  control: Controller;
  authority: Set<string>;
  // Hosts the proxy would not let the browser reach, with why.
  refused: Map<string, { why: string; listable: boolean }>;
  allowed: Set<string>;
  pending: (BrowserPending & { abort: AbortController }) | null;
  watchers: Set<(e: BrowserStreamEvent) => void>;
  // Set while the person drives: cookies and localStorage by domain when they took over, sites where they typed a password, events sent.
  handoff: { cookies: Map<string, string>; storage: Map<string, string>; secretHosts: Set<string>; events: number; hosts: Set<string> } | null;
  // Set when a page load during the agent's action passed through a site where the person is signed in (a sign-in redirect).
  viaAuthority: boolean;
  // Cookies when sign-in was last compared; moved on only by a comparison.
  cookieBase: Map<string, string> | null;
  // The epoch the agent last acted in; a newer one means it gets the hand-back note first.
  agentEpoch: number;
  // The person gave the browser back since the agent last acted (a pause and resume alone is not a hand-back).
  handedBack: boolean;
  cast: { follow(): Promise<void>; stop(): Promise<void> } | null;
  profile: { id: string; name: string } | null;
  sites: SiteRules;
  // Files this browser downloaded; the only files it may upload.
  files: Map<string, FileRef>;
  pendingDownloads: number;
  // While ERZA types a saved sign-in: no frame leaves the browser.
  filling: boolean;
}

// What the agent may do without asking: what the person allowed in this session, and the project's site rules.
export const allowedNow = (b: LiveBrowser): string[] => [...new Set([...b.allowed, ...allowedBy(b.authority, b.sites ?? { allow: [], never: [] })])];
