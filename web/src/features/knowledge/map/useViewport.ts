import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { settings } from '../../../shared/settings.ts';
import { clampView, IDENTITY, type Point, type Size, type View, zoomAt } from './viewport.ts';

export type { Size, View } from './viewport.ts';

const DRAG_START = 4;

export function useSize(ref: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const observer = new ResizeObserver(([entry]) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
      });
    });
    observer.observe(el);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [ref]);
  return size;
}

// Drag pans, two fingers pinch, Ctrl or ⌘ with the wheel (a trackpad pinch arrives so) zooms; a plain wheel scrolls the page.
export function useViewport(ref: RefObject<HTMLElement | null>, size: Size, reset: string) {
  const [view, setView] = useState<View>(IDENTITY);
  const pointers = useRef(new Map<number, Point>());
  const dragged = useRef(false);
  const max = settings.mapZoomMax;

  useEffect(() => setView(IDENTITY), [reset]);
  useEffect(() => setView((v) => clampView(v, size, max)), [size.w, size.h, max]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const box = el.getBoundingClientRect();
      setView((v) => zoomAt(v, Math.exp(-e.deltaY * settings.mapWheelZoom), { x: e.clientX - box.left, y: e.clientY - box.top }, size, max));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [ref, size, max]);

  const local = (e: ReactPointerEvent): Point => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const handlers = {
    onPointerDown: (e: ReactPointerEvent) => {
      pointers.current.set(e.pointerId, local(e));
      if (pointers.current.size === 1) dragged.current = false;
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const before = pointers.current.get(e.pointerId);
      if (!before) return;
      const now = local(e);
      if (pointers.current.size === 1) {
        if (!dragged.current && Math.hypot(now.x - before.x, now.y - before.y) < DRAG_START) return;
        if (!dragged.current) e.currentTarget.setPointerCapture(e.pointerId);
        dragged.current = true;
        setView((v) => clampView({ ...v, x: v.x + now.x - before.x, y: v.y + now.y - before.y }, size, max));
      } else {
        const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
        if (!other) return;
        dragged.current = true;
        const ratio = Math.hypot(now.x - other.x, now.y - other.y) / Math.max(Math.hypot(before.x - other.x, before.y - other.y), 1);
        setView((v) => zoomAt(v, ratio, { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 }, size, max));
      }
      pointers.current.set(e.pointerId, now);
    },
    onPointerUp: (e: ReactPointerEvent) => { pointers.current.delete(e.pointerId); },
    onPointerCancel: (e: ReactPointerEvent) => { pointers.current.delete(e.pointerId); },
  };
  const centre = { x: size.w / 2, y: size.h / 2 };
  return {
    view, dragged, handlers,
    zoomIn: () => setView((v) => zoomAt(v, settings.mapZoomStep, centre, size, max)),
    zoomOut: () => setView((v) => zoomAt(v, 1 / settings.mapZoomStep, centre, size, max)),
    fit: () => setView(IDENTITY),
  };
}
