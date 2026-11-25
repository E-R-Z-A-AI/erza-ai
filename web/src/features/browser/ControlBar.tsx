import { Bot, Hand, Pause, Play, PowerOff, Undo2 } from 'lucide-react';
import type { BrowserSessionView } from '../../../../contracts/browser.ts';
import { Button, cx } from '../../shared/ui.tsx';
import { CONTROLLER_TEXT } from './text.ts';

export type ControlAction = 'take' | 'return' | 'pause' | 'resume';

// Who drives, said aloud whenever it changes; the buttons only for the person at this computer.
export function ControlBar({ session: s, busy, onAction }: { session: BrowserSessionView; busy: ControlAction | null; onAction: (a: ControlAction) => void }) {
  const open = s.status === 'open';
  const Icon = s.status === 'closed' ? PowerOff : s.controller === 'person' ? Hand : s.controller === 'paused' ? Pause : Bot;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="status" aria-live="polite" data-testid="browser-controller"
        className={cx('flex min-h-[44px] min-w-0 flex-[1_1_16rem] items-center gap-2 rounded-box border px-3 py-1.5 text-body',
          s.controller === 'person' ? 'border-live/40 bg-live/10' : s.controller === 'paused' ? 'border-warn/40 bg-warn-soft' : 'border-rule bg-sunk')}>
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0">{open ? CONTROLLER_TEXT[s.controller] : s.status === 'starting' ? 'The browser is starting.' : 'This browser is closed.'}</span>
      </div>
      {open && s.mayControl && (
        <div className="flex flex-wrap gap-2">
          {s.controller !== 'person' && <Button tone="primary" icon={Hand} busy={busy === 'take'} disabled={busy !== null} onClick={() => onAction('take')} className="min-h-[44px]">Take over</Button>}
          {s.controller === 'person' && <Button tone="safe" icon={Undo2} busy={busy === 'return'} disabled={busy !== null} onClick={() => onAction('return')} className="min-h-[44px]">Give back to the agent</Button>}
          {s.controller === 'agent' && <Button icon={Pause} busy={busy === 'pause'} disabled={busy !== null} onClick={() => onAction('pause')} className="min-h-[44px]">Pause the agent</Button>}
          {s.controller === 'paused' && <Button icon={Play} busy={busy === 'resume'} disabled={busy !== null} onClick={() => onAction('resume')} className="min-h-[44px]">Resume</Button>}
        </div>
      )}
      {open && !s.mayControl && <p className="text-meta text-muted">Only the person at the computer running ERZA can take over this browser.</p>}
    </div>
  );
}
