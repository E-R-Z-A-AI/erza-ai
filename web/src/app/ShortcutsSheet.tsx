import { useEffect, useState } from 'react';
import { Button, Dialog } from '../shared/ui.tsx';
import { typing } from './keys.ts';

const SHORTCUTS: [string, string][] = [
  ['Ctrl K', 'Search screens, projects, conversations, memories, skills and guide pages'],
  ['/', "Focus this screen's search box"],
  ['?', 'Show these shortcuts'],
  ['Esc', 'Close a menu, panel or dialog'],
  ['Alt N', 'New chat (on Chats)'],
  ['Alt ↑ / Alt ↓', 'Previous or next conversation (on Chats)'],
  ['Enter', 'Send a message; Shift Enter starts a new line. On a focused Inbox line: open it where it lives'],
  ['A', 'Do the main action of the focused Inbox line'],
  ['J / K · N · G then B, L or T', 'On the Board: next or previous card, new card, then board, list or table view. Space lifts a card, arrows move it, Space drops it'],
];

export function ShortcutsSheet() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '?') { e.preventDefault(); setOpen(true); }
      else if (e.key === '/') {
        const box = document.querySelector<HTMLInputElement>('main input[data-search]');
        if (box) { e.preventDefault(); box.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <Dialog open={open} title="Keyboard shortcuts" onClose={() => setOpen(false)} actions={<Button onClick={() => setOpen(false)}>Close</Button>}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="contents">
            <dt><kbd className="rounded-[5px] bg-bubble-hi px-1.5 py-1 text-label font-medium whitespace-nowrap text-ink">{keys}</kbd></dt>
            <dd className="text-body text-ink">{what}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
