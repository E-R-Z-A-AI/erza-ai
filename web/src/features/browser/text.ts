import type { BrowserCloseReason, BrowserController, BrowserSessionView } from '../../../../contracts/browser.ts';

export const CONTROLLER_TEXT: Record<BrowserController, string> = {
  agent: 'The agent is using the browser.',
  person: 'You have the browser. The agent waits until you give it back.',
  paused: 'The browser is paused. The agent waits until you resume.',
};

// A row in the list: the full sentence is said once, in the control bar.
export const CONTROLLER_SHORT: Record<BrowserController, string> = { agent: 'The agent has it', person: 'You have it', paused: 'Paused' };

export const CLOSE_TEXT: Record<BrowserCloseReason, string> = {
  person: 'You closed it.',
  agent: 'The agent closed it.',
  'owner-ended': 'The conversation or run that used it ended.',
  idle: 'Nobody used or watched it for a while.',
  lifetime: 'It reached the longest time a browser stays open.',
  crashed: 'The browser stopped unexpectedly.',
  shutdown: 'ERZA was shutting down.',
  recovered: 'ERZA restarted while it was open.',
  'launch-failed': 'The browser could not start.',
};

export function ownerText(o: BrowserSessionView['owner'], sessionId?: string): string {
  if (o.kind === 'person') return 'Started by you';
  if (o.kind === 'run') return 'A workflow run';
  return o.id === sessionId ? 'This conversation' : 'Another conversation';
}

export const hostOf = (url: string): string => { try { return new URL(url).hostname; } catch { return ''; } };

const tabHosts = (s: BrowserSessionView): string[] => s.tabs.map((t) => hostOf(t.url)).filter(Boolean).flatMap((h) => (h.startsWith('www.') ? [h, h.slice(4)] : [h]));

// What the person may let the agent act on without asking: the open tabs' sites first, then sites already signed in.
export function offeredDomains(s: BrowserSessionView): string[] {
  return [...new Set([...tabHosts(s), ...s.authorityDomains])];
}

// Signed in before this take-over (a Windows sign-in, say) and not open in a tab: folded away below the rest.
export function earlierDomains(s: BrowserSessionView): string[] {
  const tabs = new Set(tabHosts(s));
  return s.authorityDomains.filter((d) => !tabs.has(d));
}
