import { Keyboard, KeyboardOff } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { BrowserInputEvent } from '../../../../contracts/browser.ts';
import { settings } from '../../shared/settings.ts';
import { Button, cx } from '../../shared/ui.tsx';

const RELEASE = 'browser-keys-release';
import { buttonOf, InputQueue, isOpaqueKey, isReleaseKey, isTextKey, modsOf, toPage, type Size } from './input.ts';

// The drawn page. While the person drives, pointer, wheel and keys go to the page; typed text goes as text, so Arabic and IME work.
export function Screen({ canvas, driving, page, hasFrame, send, label }: {
  canvas: RefObject<HTMLCanvasElement | null>; driving: boolean; page: Size; hasFrame: boolean; label: string;
  send: (events: BrowserInputEvent[]) => void;
}) {
  const keys = useRef<HTMLTextAreaElement>(null);
  const [typing, setTyping] = useState(false);
  const queue = useRef(new InputQueue(settings.browserInputMaxEvents));
  const frame = useRef(0);
  const latest = useRef({ send, page });
  latest.current = { send, page };

  const flushSoon = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      for (const batch of queue.current.take()) latest.current.send(batch);
    });
  };
  const push = (e: BrowserInputEvent) => { queue.current.push(e); flushSoon(); };
  const at = (clientX: number, clientY: number) => toPage(clientX, clientY, canvas.current!.getBoundingClientRect(), latest.current.page);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => { if (!driving) { setTyping(false); keys.current?.blur(); } }, [driving]);

  // React's wheel listener is passive, so the page's own scroll is stopped here.
  useEffect(() => {
    const el = canvas.current;
    if (!el || !driving) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); push({ t: 'wheel', ...at(e.clientX, e.clientY), dx: e.deltaX, dy: e.deltaY }); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driving, canvas]);

  const startTyping = () => { keys.current?.focus({ preventScroll: true }); };
  const stopTyping = () => { keys.current?.blur(); document.getElementById(RELEASE)?.focus(); };

  return (
    <div className="space-y-2">
      <div className={cx('relative overflow-hidden rounded-box border bg-sunk', typing ? 'border-live ring-2 ring-live/40' : 'border-rule')} style={{ aspectRatio: `${page.width} / ${page.height}` }}>
        <canvas ref={canvas} role="img" aria-label={label} tabIndex={-1}
          className={driving ? 'block size-full cursor-default touch-none' : 'block size-full'}
          onPointerDown={driving ? (e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); startTyping(); push({ t: 'down', ...at(e.clientX, e.clientY), button: buttonOf(e.button), clicks: Math.min(3, Math.max(1, e.detail || 1)) }); } : undefined}
          onPointerUp={driving ? (e) => push({ t: 'up', ...at(e.clientX, e.clientY), button: buttonOf(e.button) }) : undefined}
          onPointerMove={driving ? (e) => push({ t: 'move', ...at(e.clientX, e.clientY) }) : undefined}
          onContextMenu={driving ? (e) => e.preventDefault() : undefined} />
        {!hasFrame && <div className="pointer-events-none absolute inset-0 grid place-items-center p-4 text-center text-body text-muted">No picture of the page yet.</div>}
      </div>
      {driving && (
        <>
          <textarea ref={keys} aria-label="Typing into the page" aria-describedby="browser-keys-hint" autoComplete="off" spellCheck={false}
            className="sr-only" onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
            onKeyDown={(e) => {
              if (isReleaseKey(e)) { e.preventDefault(); stopTyping(); return; }
              if (e.nativeEvent.isComposing || isTextKey(e) || isOpaqueKey(e.key)) return;
              e.preventDefault();
              e.stopPropagation();
              push({ t: 'key', phase: 'down', key: e.key, code: e.code, mods: modsOf(e) });
            }}
            onKeyUp={(e) => { if (!e.nativeEvent.isComposing && !isTextKey(e) && !isReleaseKey(e) && !isOpaqueKey(e.key)) push({ t: 'key', phase: 'up', key: e.key, code: e.code, mods: modsOf(e) }); }}
            onCompositionEnd={(e) => { if (e.data) push({ t: 'text', text: e.data }); e.currentTarget.value = ''; }}
            onInput={(e) => {
              const native = e.nativeEvent as InputEvent;
              if (native.isComposing) return;
              const text = e.currentTarget.value;
              e.currentTarget.value = '';
              if (text) push({ t: 'text', text });
            }}
            onPaste={(e) => { e.preventDefault(); const text = e.clipboardData.getData('text/plain'); if (text) push({ t: 'text', text }); }} />
          <div className="flex flex-wrap items-center gap-2">
            {typing
              ? <Button id={RELEASE} icon={KeyboardOff} onClick={stopTyping} className="min-h-[44px]">Stop typing into the page</Button>
              : <Button id={RELEASE} icon={Keyboard} onClick={startTyping} className="min-h-[44px]">Type into the page</Button>}
            <span id="browser-keys-hint" className="text-meta text-muted">{typing ? 'Your keys go to the page. Shift+Esc gives them back to ERZA.' : 'Click the page or press Type into the page to use the keyboard there.'}</span>
          </div>
        </>
      )}
    </div>
  );
}
