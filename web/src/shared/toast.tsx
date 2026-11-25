import { CheckCircle2, Info, Undo2, X, XCircle, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { settings } from './settings.ts';
import { TONE_TEXT } from './status.ts';
import { cx } from './ui.tsx';

type ToastTone = 'ok' | 'bad' | 'neutral';
// undo: offered for the toast's time; commit: a change held back until then, carried out unless undone.
// go: one way onward from what just happened, such as opening what was started.
// key: a later toast with the same key replaces this one in place, so a running tally never stacks.
export interface ToastInput { tone?: ToastTone; title: string; detail?: string; undo?: () => unknown; commit?: () => unknown; go?: { label: string; run: () => void }; ms?: number; key?: string }
interface Toast extends ToastInput { id: number }

const ICON: Record<ToastTone, LucideIcon> = { ok: CheckCircle2, bad: XCircle, neutral: Info };
let shown: Toast[] = [];
let next = 0;
const listeners = new Set<() => void>();
const publish = (list: Toast[]) => { shown = list; listeners.forEach((l) => l()); };

export function toast(input: ToastInput): void {
  const held = input.key ? shown.find((x) => x.key === input.key) : undefined;
  publish(held ? shown.map((x) => (x === held ? { tone: 'ok', ...input, id: x.id } : x)) : [...shown, { tone: 'ok', ...input, id: ++next }]);
}

export const shownToasts = (): readonly ToastInput[] => shown;
export const hasToast = (key: string): boolean => shown.some((x) => x.key === key);

export function dismissToast(key: string): void { if (shown.some((x) => x.key === key)) publish(shown.filter((x) => x.key !== key)); }

// The one place a failed action is reported in passing, in the same words as a successful one.
export const toastError = (title: string, error: unknown) => toast({ tone: 'bad', title, detail: (error as Error)?.message ?? String(error) });

function settle(id: number, undone: boolean) {
  const t = shown.find((x) => x.id === id);
  if (!t) return;
  publish(shown.filter((x) => x.id !== id));
  if (undone) void Promise.resolve(t.undo?.()).catch((e: unknown) => toastError('Could not undo', e));
  else if (t.commit) void Promise.resolve(t.commit()).catch((e: unknown) => toastError(`Could not finish: ${t.title}`, e));
}

// A page closing mid-countdown still carries out what was held back.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { for (const t of shown) if (t.commit) settle(t.id, false); });

function Item({ t }: { t: Toast }) {
  const [paused, setPaused] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => settle(t.id, false), t.ms ?? (t.undo || t.commit ? settings.undoMs : settings.toastMs));
    return () => clearTimeout(timer);
  }, [paused, t]);
  const tone = t.tone ?? 'ok';
  const Icon = ICON[tone];
  return (
    <div ref={box} role={tone === 'bad' ? 'alert' : 'status'} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) setPaused(false); }}
      className="toast-in pointer-events-auto flex w-full items-start gap-2.5 rounded-panel border border-rule-strong bg-paper px-3.5 py-2.5 shadow-pop sm:w-[22rem]">
      <Icon aria-hidden className={cx('mt-0.5 size-4 shrink-0', TONE_TEXT[tone])} />
      <div className="min-w-0 flex-1">
        <div className="bidi text-body font-medium text-ink [overflow-wrap:anywhere]" dir="auto">{t.title}</div>
        {t.detail && <div className="bidi mt-0.5 text-note text-muted [overflow-wrap:anywhere]" dir="auto">{t.detail}</div>}
      </div>
      {t.go && (
        <button type="button" onClick={() => { settle(t.id, false); t.go!.run(); }} className="inline-flex h-7 shrink-0 items-center rounded-box px-2 text-note font-semibold text-live hover:bg-live-soft">{t.go.label}</button>
      )}
      {t.undo && (
        <button type="button" onClick={() => settle(t.id, true)} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-box px-2 text-note font-semibold text-live hover:bg-live-soft">
          <Undo2 aria-hidden className="size-3.5" />Undo
        </button>
      )}
      <button type="button" onClick={() => settle(t.id, false)} aria-label="Dismiss" className="-me-1 inline-flex size-7 shrink-0 items-center justify-center rounded-box text-faint hover:bg-sunk hover:text-ink">
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}

const CLEAR = '--toast-clear';

// Lifts notices above a composer sitting in the lower half of the screen, so they never cover its send button.
export function useToastClearance(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement.style;
    const measure = () => {
      const r = el.getBoundingClientRect(), h = window.innerHeight;
      const lifted = r.bottom > 0 && r.top < h && r.top >= h / 2;
      root.setProperty(CLEAR, lifted ? `${Math.round(h - r.top)}px` : '0px');
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('scroll', measure, { passive: true, capture: true });
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('scroll', measure, { capture: true }); window.removeEventListener('resize', measure); root.removeProperty(CLEAR); };
  }, [ref]);
}

const TOP = '--toast-top';

// Drops top-start notices below a header that wraps to several rows, so they never cover its buttons.
export function useToastBelow(el: HTMLElement | null): void {
  useEffect(() => {
    if (!el) return;
    const root = document.documentElement.style;
    const measure = () => root.setProperty(TOP, `${Math.round(el.getBoundingClientRect().bottom) + 8}px`);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { ro.disconnect(); root.removeProperty(TOP); };
  }, [el]);
}

const PLACE = {
  end: 'bottom-[calc(max(var(--dock-b),var(--toast-clear,0px))+1rem)] items-center sm:start-auto sm:end-6 sm:items-end',
  'top-start': 'top-[var(--toast-top,3.5rem)] items-center sm:end-auto sm:start-6 sm:items-start',
} as const;

// Under the drawer (z-30) and gone while a modal dialog is open, so it never covers what the person is working in.
export function Toaster({ at = 'end' }: { at?: keyof typeof PLACE }) {
  const list = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, shownToasts) as Toast[];
  return (
    <section aria-label="Notifications" className={cx('pointer-events-none fixed inset-x-4 z-[25] flex flex-col gap-2 [body:has(dialog[open])_&]:hidden', PLACE[at])}>
      {list.map((t) => <Item key={t.id} t={t} />)}
    </section>
  );
}
