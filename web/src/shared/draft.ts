const key = (scope: string) => `acc-draft:${scope}`;

// Unsent text, kept for this tab so a reload, another screen or a project switch does not lose it.
// Tab storage can be blocked; then nothing is kept and the app works the same.
export function readDraft(scope: string): string {
  try { return sessionStorage.getItem(key(scope)) ?? ''; } catch { return ''; }
}

export function saveDraft(scope: string, text: string): void {
  try {
    if (text) sessionStorage.setItem(key(scope), text);
    else sessionStorage.removeItem(key(scope));
  } catch { /* not kept */ }
}

// The event reaches a Sessions screen already showing the project, which the navigation that follows would not remount.
export function openSessionNext(projectId: string, sessionId: string, details = false): void {
  saveDraft(`open:${projectId}`, sessionId);
  if (details) saveDraft(`details:${sessionId}`, '1');
  window.dispatchEvent(new CustomEvent<Landing>(LAND_EVENT, { detail: { projectId, sessionId } }));
}
// The next new chat of a project starts in a separate copy, so what it writes is reviewed before it reaches the project.
// Read without clearing, since the new chat can mount more than once before it is used; it clears once a chat starts.
export const isolateNext = (projectId: string, on = true): void => saveDraft(`isolate:${projectId}`, on ? '1' : '');
export const wantsIsolate = (projectId: string): boolean => readDraft(`isolate:${projectId}`) === '1';
export function takeDetails(sessionId: string): boolean {
  const open = readDraft(`details:${sessionId}`) === '1';
  saveDraft(`details:${sessionId}`, '');
  return open;
}
// Read during render and cleared in an effect: React may render twice before committing, and a destructive read loses the value.
export const readDetails = (sessionId: string): boolean => readDraft(`details:${sessionId}`) === '1';
export const clearDetails = (sessionId: string): void => saveDraft(`details:${sessionId}`, '');
export const readOpenSession = (projectId: string): string | null => readDraft(`open:${projectId}`) || null;
export const clearOpenSession = (projectId: string): void => saveDraft(`open:${projectId}`, '');
export function takeOpenSession(projectId: string): string | null {
  const id = readDraft(`open:${projectId}`);
  saveDraft(`open:${projectId}`, '');
  return id || null;
}

export const LAND_EVENT = 'acc:land-on-message';
export interface Landing { projectId: string; sessionId: string }
// The message a conversation should open at. The next Sessions screen of the project opens the conversation; the
// event reaches a screen or conversation already open, which no navigation would remount.
export function landOnMessage(landing: Landing, seq: number): void {
  saveDraft(`land:${landing.sessionId}`, String(seq));
  openSessionNext(landing.projectId, landing.sessionId);
}
export function takeLanding(sessionId: string): number | null {
  const seq = readDraft(`land:${sessionId}`);
  saveDraft(`land:${sessionId}`, '');
  return seq ? Number(seq) : null;
}

// Text added to the next message of a conversation, or of the project's new chat when there is none; the conversation
// opens with it on the next Sessions screen. The person reads it there and sends it themselves.
export function addToChat(projectId: string, sessionId: string | null, block: string): void {
  const scope = sessionId ? `session:${sessionId}` : projectId;
  const draft = readDraft(scope);
  saveDraft(scope, draft ? `${draft.trimEnd()}\n\n${block}\n` : `${block}\n`);
  if (sessionId) openSessionNext(projectId, sessionId);
}

// Where Knowledge's attach sends the files it found: a conversation's next message, or, unset, the project's new chat.
export function attachTo(projectId: string, sessionId: string | null): void { saveDraft(`attach:${projectId}`, sessionId ?? ''); }
export const attachTarget = (projectId: string): string | null => readDraft(`attach:${projectId}`) || null;

// Attached files travel as a list of paths under the message, for the agent to open itself.
export interface Source { path: string; location?: string | null }
export function withSources(text: string, sources: Source[]): string {
  if (!sources.length) return text;
  const block = ['Sources to read (open these files yourself; nothing is pasted here):', ...sources.map((s) => `- ${s.path}${s.location ? ` (${s.location})` : ''}`)].join('\n');
  return text ? `${text.trimEnd()}\n\n${block}\n` : `${block}\n`;
}

// The item a screen should open with, handed over once, as openSessionNext does for sessions.
export function focusNext(view: string, id: string): void { saveDraft(`focus:${view}`, id); }
export function takeFocus(view: string): string | null {
  const id = readDraft(`focus:${view}`);
  saveDraft(`focus:${view}`, '');
  return id || null;
}

// The agent a project's next new chat starts with, chosen on another screen (Agents' "Start a chat with it").
export interface ChatAgent { provider: string; mode: string; profileId: string }
export const chatWithNext = (agent: ChatAgent): void => saveDraft('chat-agent', JSON.stringify(agent));
export const chatAgentWaiting = (): boolean => readDraft('chat-agent') !== '';
export function readChatAgent(): ChatAgent | null {
  const raw = readDraft('chat-agent');
  try { return raw ? JSON.parse(raw) as ChatAgent : null; } catch { return null; }
}
export const clearChatAgent = (): void => saveDraft('chat-agent', '');

export type AddProjectMode = 'register' | 'create';
export function chooseAddProject(mode: AddProjectMode): void { saveDraft('add-project', mode); }
export function chosenAddProject(): AddProjectMode { return readDraft('add-project') === 'create' ? 'create' : 'register'; }

// A persona chosen on Personas for the next new chat or Board card of a project; spent once that screen is on show.
export const chatAsNext = (personaId: string): void => saveDraft('chat-persona', personaId);
export const readChatPersona = (): string | null => readDraft('chat-persona') || null;
export const clearChatPersona = (): void => saveDraft('chat-persona', '');
export const boardAsNext = (personaId: string): void => saveDraft('board-persona', personaId);
export const readBoardPersona = (): string | null => readDraft('board-persona') || null;
export const clearBoardPersona = (): void => saveDraft('board-persona', '');
// A published workflow Schedules opens its new-schedule form with.
export const scheduleWorkflowNext = (workflowId: string): void => saveDraft('schedule-workflow', workflowId);
export function takeScheduleWorkflow(): string | null {
  const id = readDraft('schedule-workflow');
  saveDraft('schedule-workflow', '');
  return id || null;
}
