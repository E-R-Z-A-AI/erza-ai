import { CalendarDays, FolderOpen, Wrench, type LucideIcon } from 'lucide-react';
import type { FirstUseWords } from '../../shared/firstUseWords.ts';

interface Example { label: string; fill: string; icon: LucideIcon; run?: () => void }

// What a new person can try; only the two that need a folder ask for one.
export const examples = (w: FirstUseWords, onFolderTask: (task: string) => void): Example[] => [
  { label: w.folder.label, fill: w.folder.task, icon: FolderOpen, run: () => onFolderTask(w.folder.task) },
  { label: w.week.label, fill: w.week.task, icon: CalendarDays },
  { label: w.code.label, fill: w.code.task, icon: Wrench, run: () => onFolderTask(w.code.task) },
];

export interface HomeFacts { agents: 'ready' | 'unchecked' | 'none' | null; chatReady: boolean | null; sessions: number }

// blocked: neither an agent nor a chat model can take a request. opening: no chat to come back to, so the question leads and whatever waits comes under it.
export const homeMode = (f: HomeFacts) => ({
  blocked: f.agents === 'none' && f.chatReady === false,
  opening: f.sessions === 0,
  canHandOff: f.agents === 'ready' || f.agents === 'unchecked',
});
