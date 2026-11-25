import { Equal, Eye, FilePlus2, FileX2, HelpCircle, PenLine, SearchX, ShieldOff, Undo2, type LucideIcon } from 'lucide-react';
import type { OutputChange, OutputFile } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';
import type { AnchorState } from './review/anchor.ts';

// What a turn did to a file, against the restore point before it; word and icon, never colour alone.
export const CHANGE: Record<OutputChange, StateLook> = {
  new: { label: 'New', tone: 'ok', icon: FilePlus2, hint: 'Not in the folder before this turn' },
  changed: { label: 'Changed', tone: 'warn', icon: PenLine, hint: 'Different from before this turn' },
  deleted: { label: 'Deleted', tone: 'bad', icon: FileX2, hint: 'Gone since this turn began' },
  same: { label: 'Same', tone: 'neutral', icon: Equal, hint: 'Written, but the same as before this turn' },
  unknown: { label: 'Not compared', tone: 'neutral', icon: HelpCircle, hint: 'No restore point was taken before this turn' },
};
const OBSERVED: StateLook = { label: 'Seen', tone: 'neutral', icon: Eye, hint: 'Changed while this turn ran, but no file tool reported writing it' };
const HIDDEN: StateLook = { label: 'Hidden', tone: 'neutral', icon: ShieldOff, hint: 'A credential file: never opened or shown here' };

export const fileLook = (f: OutputFile): StateLook => (f.sensitive && f.change !== 'deleted' ? HIDDEN : f.observed ? OBSERVED : CHANGE[f.change]);

// Where a comment's passage stands in the file now. handed: it was sent to an agent, so unchanged is worth a look.
export function anchorLook(state: AnchorState, handed: boolean): StateLook | null {
  if (state === 'kept') return handed ? { label: 'Unchanged since sent', tone: 'warn', icon: Equal, hint: 'The quoted passage is still exactly there' } : null;
  if (state === 'changed') return { label: handed ? 'Changed since sent' : 'Passage changed', tone: 'neutral', icon: PenLine, hint: 'The text around it is there, with different text between' };
  if (state === 'gone') return { label: handed ? 'Removed since sent' : 'Passage removed', tone: 'neutral', icon: Undo2, hint: 'The text around it closed up: the passage was deleted' };
  return { label: 'Passage not found', tone: 'warn', icon: SearchX, hint: 'Neither the passage nor the text around it is in the file now; the comment is kept' };
}
