import { NodeResizer, type Node, type NodeProps } from '@xyflow/react';
import { Trash2 } from 'lucide-react';
import { memo, type CSSProperties } from 'react';
import { settings } from '../../../shared/settings.ts';
import { cx } from '../../../shared/ui.tsx';
import { NOTE_COLORS, tintOf } from './notes.ts';

export interface NoteData extends Record<string, unknown> {
  text: string;
  color: string;
  readOnly: boolean;
  set: (patch: { text?: string; color?: string }) => void;
  remove: () => void;
  resized: (box: { x: number; y: number; w: number; h: number }) => void;
}
export type NoteNodeType = Node<NoteData, 'note'>;

const MIN_W = 120;
const MIN_H = 72;

function NoteView({ data, selected }: NodeProps<NoteNodeType>) {
  return (
    <div data-note style={{ '--cat': tintOf(data.color) } as CSSProperties} className={cx('note-paper flex h-full w-full flex-col gap-1 rounded-box border p-2 shadow-card', selected && 'ring-2 ring-live/40')}>
      <NodeResizer minWidth={MIN_W} minHeight={MIN_H} isVisible={selected && !data.readOnly} onResizeEnd={(_, p) => data.resized({ x: p.x, y: p.y, w: p.width, h: p.height })} />
      <textarea aria-label="Note" dir="auto" value={data.text} readOnly={data.readOnly} maxLength={settings.builderNoteChars} placeholder="Write a note" onChange={(e) => data.set({ text: e.target.value })}
        className="nodrag nowheel nopan min-h-0 w-full flex-1 resize-none bg-transparent text-note text-ink outline-none placeholder:text-muted" />
      {selected && !data.readOnly && (
        <div className="nodrag nopan flex items-center gap-1">
          <div role="group" aria-label="Note colour" className="flex flex-1 items-center gap-1">
            {NOTE_COLORS.map((c) => (
              <button key={c.id} type="button" aria-label={c.label} aria-pressed={data.color === c.id} onClick={() => data.set({ color: c.id })}
                style={{ background: c.tint }} className={cx('size-4 rounded-full border border-paper', data.color === c.id && 'ring-2 ring-ink')} />
            ))}
          </div>
          <button type="button" aria-label="Delete the note" onClick={data.remove} className="grid size-6 place-items-center rounded-cell text-muted hover:bg-sunk hover:text-bad"><Trash2 aria-hidden className="size-3.5" /></button>
        </div>
      )}
    </div>
  );
}

export const NoteBox = memo(NoteView);
