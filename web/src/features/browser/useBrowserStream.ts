import { useEffect, useRef, useState, type RefObject } from 'react';
import type { BrowserCloseReason, BrowserSessionView, BrowserStreamEvent } from '../../../../contracts/browser.ts';
import { browserApi } from './api.ts';
import { FrameGate, paint, type Frame } from './frames.ts';

// A control answer and the stream can cross; a view from before the latest change of control is stale.
const newer = (had: BrowserSessionView, next: BrowserSessionView) => (next.epoch < had.epoch ? had : next);
// Once closed, a late view never brings the controls back.
const settled = (s: StreamState, next: BrowserSessionView): BrowserSessionView => { const v = newer(s.session, next); return s.closed ? { ...v, status: 'closed', closeReason: s.closed } : v; };

export interface StreamState { session: BrowserSessionView; closed: BrowserCloseReason | null; frame: { width: number; height: number; tabId: string } | null }

// Frames go straight to the canvas, never into React state or storage; only their size is kept for the input mapping.
export function useBrowserStream(id: string, canvas: RefObject<HTMLCanvasElement | null>, initial: BrowserSessionView) {
  const [state, setState] = useState<StreamState>({ session: initial, closed: initial.status === 'closed' ? initial.closeReason ?? 'person' : null, frame: null });
  const size = useRef<StreamState['frame']>(null);

  useEffect(() => {
    if (initial.status === 'closed') return;
    const gate = new FrameGate(async (f: Frame) => {
      if (!canvas.current) return;
      await paint(canvas.current, f);
      if (size.current?.width !== f.width || size.current?.height !== f.height || size.current?.tabId !== f.tabId) {
        size.current = { width: f.width, height: f.height, tabId: f.tabId };
        setState((s) => ({ ...s, frame: size.current }));
      }
    });
    const source = new EventSource(browserApi.streamPath(id));
    source.onmessage = (m) => {
      let e: BrowserStreamEvent;
      try { e = JSON.parse(m.data) as BrowserStreamEvent; } catch { return; }
      if (e.type === 'frame') gate.offer(e);
      else if (e.type === 'state') setState((s) => ({ ...s, session: settled(s, e.session) }));
      else if (e.type === 'closed') { source.close(); setState((s) => ({ ...s, closed: e.reason, session: { ...s.session, status: 'closed', closeReason: e.reason } })); }
    };
    return () => source.close();
  }, [id, canvas, initial.status]);

  const setSession = (session: BrowserSessionView) => setState((s) => ({ ...s, session: settled(s, session) }));
  return { ...state, setSession };
}
