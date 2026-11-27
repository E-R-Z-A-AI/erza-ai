import { useSyncExternalStore } from 'react';
import { approvalToItem, type ApprovalCard, type InboxCall, type InboxItem, type InboxResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { focusNext, openSessionNext } from '../../shared/draft.ts';
import { onLive } from '../../shared/live.ts';
import { settings } from '../../shared/settings.ts';
import { toast, toastError } from '../../shared/toast.tsx';
import { countsWithout, needsYouCount } from './count.ts';

// One refresh (on live events, with a slow poll behind them) for every reader (rail badge, Home card, Inbox screen, palette), running while any of them is on screen.
export interface InboxState { data: InboxResponse | null; error: string | null; counts: InboxResponse['counts'] | null; items: InboxItem[]; waiting: number; moreApprovals: boolean; loadingMore: boolean }

let data: InboxResponse | null = null;
let error: string | null = null;
// Items settled in this tab whose change still waits out its Undo.
const held = new Set<string>();
// Answered items that stay on screen a little longer, so their card can say what happened.
const kept = new Map<string, InboxItem>();
// Items whose first click on a confirm answer has been made; the second click sends it.
const armed = new Set<string>();
export const isArmed = (id: string): boolean => armed.has(id);

function arm(id: string): void {
  armed.add(id);
  publish();
  setTimeout(() => { if (armed.delete(id)) publish(); }, settings.confirmArmMs);
}
// Approvals read past the first page, oldest first; next is the cursor for the page after them (null when there is none).
let extra: InboxItem[] = [];
let next: string | null | undefined;
let loadingMore = false;
let snapshot: InboxState = { data, error, counts: null, items: [], waiting: 0, moreApprovals: false, loadingMore };
const listeners = new Set<() => void>();
let readers = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let offLive: (() => void) | undefined;

const SESSION_APPROVAL = /^\/api\/sessions\/[^/]+\/approvals\//;
// A reviewed card goes through the gate, which can refuse; its review panel decides, not a one-click action.
const reviewOnly = (i: InboxItem): InboxItem => (i.kind === 'card' && i.action ? { ...i, action: null } : i);
const unheld = (list: InboxItem[]) => list.filter((i) => !held.has(i.id));

function publish() {
  const base = (data?.items ?? []).map(reviewOnly);
  const more = extra.filter((e) => !base.some((i) => i.id === e.id));
  const items = unheld([...base, ...more]);
  const stay = [...kept.values()].filter((k) => !items.some((i) => i.id === k.id));
  const counts = data ? countsWithout(data, held) : null;
  snapshot = {
    data, error, counts, items: [...items, ...stay], loadingMore,
    waiting: needsYouCount(data?.total ?? 0, data?.items.length ?? 0, items.length),
    moreApprovals: Boolean(data?.moreApprovals) && next !== null,
  };
  listeners.forEach((l) => l());
}

export async function refreshInbox(): Promise<void> {
  try { data = await api<InboxResponse>('/api/inbox'); error = null; } catch (e) { error = (e as Error).message; }
  publish();
}

const newestApproval = (items: InboxItem[]) => items.flatMap((i) => (i.approval ? [i.approval] : [])).reduce<ApprovalCard | null>((a, c) => (!a || `${c.since}|${c.interruptId}` > `${a.since}|${a.interruptId}` ? c : a), null);

export async function loadMoreApprovals(): Promise<void> {
  const at = next ?? (() => { const a = newestApproval([...(data?.items ?? []), ...extra]); return a ? `${a.since}|${a.interruptId}` : null; })();
  if (!at || loadingMore) return;
  loadingMore = true;
  publish();
  try {
    const page = await api<{ approvals: ApprovalCard[]; next: string | null }>(`/api/workflow-approvals?after=${encodeURIComponent(at)}`);
    extra = [...extra, ...page.approvals.map(approvalToItem)];
    next = page.next;
    error = null;
  } catch (e) { error = (e as Error).message; }
  loadingMore = false;
  publish();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (readers++ === 0) {
    void refreshInbox();
    timer = setInterval(() => { void refreshInbox(); }, settings.notifyPollMs);
    offLive = onLive(['inbox-changed', 'session-settled', 'workflow-run-finished'], () => { void refreshInbox(); });
  }
  return () => { listeners.delete(listener); if (--readers === 0) { clearInterval(timer); offLive?.(); } };
}

export const useInbox = (): InboxState => useSyncExternalStore(subscribe, () => snapshot);

const drop = (id: string) => { extra = extra.filter((e) => e.id !== id); };
const hold = (id: string, on: boolean) => { if (on) held.add(id); else held.delete(id); publish(); };

// The change is held back for the Undo, then made with the request the item names.
export function settle(item: InboxItem, call: InboxCall): void {
  if (call.confirm && !armed.delete(item.id)) { arm(item.id); return; }
  if (item.kind === 'approval' && SESSION_APPROVAL.test(call.path)) { void answerNow(item, call); return; }
  hold(item.id, true);
  toast({
    title: call.done, detail: item.title, undo: () => hold(item.id, false),
    commit: async () => { try { await api(call.path, { method: call.method, body: call.body }); drop(item.id); } finally { await refreshInbox(); hold(item.id, false); } },
  });
}

// Answering an agent is sent at once, as in the chat: the agent is waiting, and nothing here can be undone.
async function answerNow(item: InboxItem, call: InboxCall): Promise<void> {
  hold(item.id, true);
  try { await api(call.path, { method: call.method, body: call.body }); drop(item.id); toast({ title: call.done, detail: item.title }); }
  catch (e) { toastError(`Could not answer: ${item.title}`, e); }
  finally { await refreshInbox(); hold(item.id, false); }
}

// One toast and one Undo for the lot; the calls go one at a time, as a person would click them.
export function settleAll(items: InboxItem[], label: string): void {
  const doing = items.filter((i) => i.action);
  if (doing.some((i) => i.action!.confirm) && !armed.delete(doing[0].id)) { arm(doing[0].id); return; }
  if (doing.every((i) => i.kind === 'approval' && SESSION_APPROVAL.test(i.action!.path))) { void answerAll(doing, label); return; }
  for (const i of doing) hold(i.id, true);
  toast({
    title: `${label}: ${doing.length} done`, undo: () => { for (const i of doing) hold(i.id, false); },
    commit: async () => {
      try { for (const i of doing) { await api(i.action!.path, { method: i.action!.method, body: i.action!.body }); drop(i.id); } } finally { await refreshInbox(); for (const i of doing) hold(i.id, false); }
    },
  });
}

async function answerAll(items: InboxItem[], label: string): Promise<void> {
  for (const i of items) hold(i.id, true);
  try { for (const i of items) { await api(i.action!.path, { method: i.action!.method, body: i.action!.body }); drop(i.id); } toast({ title: `${label}: ${items.length} done` }); }
  catch (e) { toastError(`Could not answer: ${label}`, e); }
  finally { await refreshInbox(); for (const i of items) hold(i.id, false); }
}

export function openItem(item: InboxItem, go: (view: string, projectId?: string | null) => void): void {
  const { view, projectId, sessionId, focus, details, workflowId, path } = item.open;
  if (sessionId && projectId) openSessionNext(projectId, sessionId, details);
  focusNext(view, focus ?? '');
  if (workflowId) {
    const next = `#/${view}/${projectId ?? ''}/${encodeURIComponent(workflowId)}`;
    if (window.location.hash === next) window.dispatchEvent(new HashChangeEvent('hashchange'));
    else window.location.hash = next;
    return;
  }
  if (path && projectId) {
    const next = `#/${view}/${projectId}/${path}`;
    if (window.location.hash === next) window.dispatchEvent(new HashChangeEvent('hashchange'));
    else window.location.hash = next;
    return;
  }
  go(view, projectId ?? undefined);
}

export function keepAnswered(item: InboxItem): void {
  kept.set(item.id, item);
  drop(item.id);
  publish();
  setTimeout(() => { kept.delete(item.id); publish(); }, settings.approvalKeepMs);
}
