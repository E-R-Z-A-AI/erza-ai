import { Check, ChevronUp } from 'lucide-react';
import type { InboxItem } from '../../../../contracts/api.ts';
import { Markdown } from '../../shared/Markdown.tsx';
import { Button } from '../../shared/ui.tsx';
import { settle } from './store.ts';

export function NoteBody({ item, onClose }: { item: InboxItem; onClose: () => void }) {
  return (
    <li className="space-y-3 bg-bubble px-3 pb-3">
      <Markdown text={item.detail ?? ''} className="text-body text-ink" />
      <div className="flex flex-wrap gap-1.5">
        <Button icon={ChevronUp} onClick={onClose}>Close</Button>
        {item.dismiss && <Button tone="quiet" icon={Check} onClick={() => { onClose(); settle(item, { ...item.dismiss!, label: 'Mark read', done: 'Marked read' }); }}>Mark read</Button>}
      </div>
    </li>
  );
}
