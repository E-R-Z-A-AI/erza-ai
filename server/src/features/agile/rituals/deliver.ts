import type { Ritual } from '../../../../../contracts/rituals.ts';
import type { AppEvent } from '../../events/index.ts';

export interface Delivery {
  notes: { add(note: { title: string; message: string; projectId: string; open?: { label: string; view: 'work'; path: string } }): string };
  chat: { ready(): Promise<boolean>; notice(text: string): Promise<void> };
  emit: (e: AppEvent) => void;
  warn: (line: string) => void;
}

// The Inbox always; the linked chat only when asked and ready. Only the Inbox note can carry a decision, and no ritual sends buttons.
export async function deliver(d: Delivery, o: { projectId: string; ritual: Ritual; title: string; message: string; chat: boolean; open: { label: string; path: string } }): Promise<void> {
  d.notes.add({ title: o.title, message: o.message, projectId: o.projectId, open: { ...o.open, view: 'work' } });
  if (o.chat) {
    try { if (await d.chat.ready()) await d.chat.notice(`${o.title}\n\n${o.message}`); } catch (e) { d.warn(`Rituals: the chat notice failed: ${e instanceof Error ? e.message : String(e)}`); }
  }
  d.emit({ name: 'agile-ritual-posted', projectId: o.projectId, ritual: o.ritual });
}
