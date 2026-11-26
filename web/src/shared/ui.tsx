import { AlertTriangle, CheckCircle2, ChevronRight, CircleHelp, Info, Loader2, RotateCw, Search, X, XCircle, type LucideIcon } from 'lucide-react';
import { createContext, Fragment, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { scriptDir } from './direction.ts';
import { exactly, splitPath, when } from './format.ts';
import { lineOf } from './projectLine.ts';
import { settings } from './settings.ts';
import { TONE_FILL, TONE_SOFT, TONE_SOLID, TONE_TEXT, type StateLook, type Tone } from './status.ts';
import { WORDS } from './words.ts';

export function cx(...parts: (string | false | null | undefined)[]): string { return parts.filter(Boolean).join(' '); }

// A state stamp: icon plus word, so state never rests on colour alone.
export function StateCell({ look, size = 'md', className }: { look: StateLook; size?: 'sm' | 'md'; className?: string }) {
  const Icon = look.icon;
  return (
    <span
      title={look.hint ?? look.label}
      className={cx(
        'inline-flex max-w-full min-w-min items-center gap-1.5 rounded-[0.875rem] font-medium',
        size === 'sm' ? 'min-h-6 px-2.5 py-0.5 text-caption' : 'min-h-7 px-3 py-1 text-note',
        TONE_FILL[look.tone], className,
      )}
    >
      <Icon aria-hidden className={cx('shrink-0', size === 'sm' ? 'size-3.5' : 'size-4', look.spin && 'animate-spin')} strokeWidth={2.25} />
      <span className="[overflow-wrap:break-word]">{look.label}</span>
    </span>
  );
}

export function StateText({ look }: { look: StateLook }) {
  const Icon = look.icon;
  return (
    <span className={cx('inline-flex items-center gap-1 font-medium whitespace-nowrap', TONE_TEXT[look.tone])} title={look.hint}>
      <Icon aria-hidden className={cx('size-3.5', look.spin && 'animate-spin')} strokeWidth={2.25} />
      {look.label}
    </span>
  );
}

// Inside a Bay with a column header the label is said once above the rows; phones keep it on each row.
export function Field({ label, children, className, mono, title, wrap }: { label: string; children: ReactNode; className?: string; mono?: boolean; title?: string; wrap?: boolean }) {
  const headed = useContext(Headed);
  return (
    <div className={cx('min-w-0 px-3 py-1', className)}>
      <div className={cx('text-label text-faint', headed && 'sm:sr-only')}>{label}</div>
      <div className={cx(wrap ? '[overflow-wrap:anywhere]' : 'truncate', 'text-ink', mono ? 'font-mono text-note' : 'text-body')} title={title ?? (typeof children === 'string' ? children : undefined)}>{children}</div>
    </div>
  );
}

export function Strip({ state, children, actions, selected, onSelect, label }: {
  state: ReactNode; children: ReactNode; actions?: ReactNode; selected?: boolean; onSelect?: () => void; label?: string;
}) {
  const interactive = !!onSelect;
  const tile = useContext(Tiles);
  return (
    <div
      className={cx(
        'group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 transition-[background-color,box-shadow,border-color]',
        tile ? 'surface min-w-0 grid-rows-[auto_1fr_auto] gap-y-3 overflow-hidden rounded-panel p-4 hover:border-rule-strong' : 'px-3 py-2.5 sm:flex sm:flex-row sm:gap-0 sm:py-2',
        selected ? (tile ? 'border-live/60 shadow-glow' : 'bg-live-soft') : interactive && cx('cursor-pointer', !tile && 'hover:bg-bubble'),
      )}
      onClick={onSelect}
      role={interactive ? 'group' : undefined}
      aria-label={label}
    >
      {/* The row's own button sits under its content (clicks pass through it), so action buttons are never nested in a button. */}
      {interactive && <button type="button" aria-label={label} aria-pressed={selected} className="absolute inset-0 rounded-[inherit]" />}
      {selected && !tile && <span aria-hidden className="absolute inset-y-1.5 start-0 w-px bg-live" />}
      <div className={cx('relative col-start-1 row-start-1 flex min-w-0 shrink-0 items-center', !tile && 'sm:w-(--state-col)', interactive && 'pointer-events-none [&_a,&_button,&_input,&_select,&_summary]:pointer-events-auto')}>{state}</div>
      <div className={cx('relative col-span-2 row-start-2 flex min-w-0 flex-1', interactive && 'pointer-events-none [&_a,&_button,&_input,&_select,&_summary]:pointer-events-auto', tile ? 'flex-row flex-wrap content-start items-start gap-x-6 gap-y-2 self-start [&>*]:w-auto [&>*]:min-w-0 [&>*]:border-0 [&>*]:px-0 [&>*:first-child]:basis-full' : 'flex-col sm:flex-row sm:items-center')}>{children}</div>
      {actions && <div className={cx('relative flex shrink-0 items-center gap-2', tile ? 'col-span-2 row-start-3 mt-auto flex-wrap' : 'col-start-2 row-start-1 justify-self-end sm:ps-3')} onClick={(e) => e.stopPropagation()}>{actions}</div>}
    </div>
  );
}

// Rows inside a tiled Bay stand as separate cards in a grid instead of lines on one card.
const Tiles = createContext(false);
const Headed = createContext(false);

// A column takes the same width classes as the Field below it, so header and values line up.
export interface Column { label: string; className?: string }

// sub: what every row has in common, said once under the heading instead of on each row.
export function Bay({ title, count, children, empty, action, tiles, columns, sub }: {
  title: ReactNode; count?: number; children: ReactNode; empty?: ReactNode; action?: ReactNode; tiles?: boolean; columns?: Column[]; sub?: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 className="flex items-baseline gap-2 text-heading font-semibold text-ink">
            {title}{count !== undefined && <span className="text-body font-normal text-faint">{count}</span>}
          </h2>
          {sub && <div className="mt-0.5 text-meta text-muted">{sub}</div>}
        </div>
        {action}
      </div>
      {count === 0 && empty
        ? <div className="rounded-panel bg-bubble px-4 py-3 text-body text-muted">{empty}</div>
        : tiles
          ? <Tiles.Provider value><div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3">{children}</div></Tiles.Provider>
          : (
            <div className="divide-y divide-rule border-y border-rule">
              {columns && (
                <div aria-hidden className="hidden items-center px-3 py-1.5 text-label font-medium text-faint sm:flex">
                  <span className="w-(--state-col) shrink-0" />
                  {columns.map((c) => <span key={c.label} className={cx('min-w-0 truncate px-3', c.className)}>{c.label}</span>)}
                </div>
              )}
              <Headed.Provider value={!!columns}>{children}</Headed.Provider>
            </div>
          )}
    </section>
  );
}

export function Panel({ title, action, children, className, label }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label} className={cx('min-w-0 surface rounded-[18px]', className)}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 border-b border-rule px-4 py-2.5">
          {title && <h2 className="text-heading font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-panel bg-bubble px-5 py-5 sm:flex-row sm:items-center">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-bubble-hi text-muted"><Icon aria-hidden className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="text-item font-semibold">{title}</div>
        {children && <div className="mt-0.5 text-body text-muted">{children}</div>}
      </div>
      {action}
    </div>
  );
}

type ButtonTone = 'primary' | 'default' | 'safe' | 'danger' | 'quiet';
const BUTTON: Record<ButtonTone, string> = {
  primary: 'bg-accent text-on-live border-transparent shadow-glow hover:bg-accent-hi',
  default: 'bg-bubble-hi text-ink border-transparent hover:bg-bubble-press',
  // The brand fill is red, so an answer that lets something proceed takes the ok colour, never the accent.
  safe: 'bg-ok-soft text-ok border-ok/40 font-semibold hover:brightness-110',
  danger: 'bg-bubble-hi text-bad border-transparent hover:bg-bad-soft',
  quiet: 'bg-transparent text-muted border-transparent hover:bg-bubble-hi hover:text-ink',
};

export function Button({ tone = 'default', size = 'md', icon: Icon, busy, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: ButtonTone; size?: 'md' | 'lg'; icon?: LucideIcon; busy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-full border font-medium whitespace-nowrap transition-[background-color,filter,color] duration-(--dur-hover)',
        size === 'lg' ? 'h-10 px-4 text-item' : 'h-8 px-3.5 text-meta',
        'disabled:cursor-not-allowed disabled:border-rule disabled:bg-sunk disabled:text-faint disabled:shadow-none', BUTTON[tone], className,
      )}
    >
      {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : Icon ? <Icon aria-hidden className="size-4" /> : null}
      {children}
    </button>
  );
}

const NOTICE_ICON: Record<Tone, LucideIcon> = { ok: CheckCircle2, bad: XCircle, warn: AlertTriangle, live: Info, neutral: Info };

// onRetry: the resource's reload, offered as the way out of a failed read.
export function Notice({ tone, title, children, action, onRetry }: { tone: Tone; title: string; children?: ReactNode; action?: ReactNode; onRetry?: () => void }) {
  const Icon = NOTICE_ICON[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('flex flex-wrap items-start gap-x-2 gap-y-2 rounded-panel border px-4 py-3', tone === 'neutral' ? 'border-rule' : 'border-transparent', TONE_SOFT[tone])}>
      <div className="min-w-0 flex-[1_1_18rem]">
        <div className={cx('flex items-start gap-2 text-body font-semibold', TONE_TEXT[tone])}><Icon aria-hidden className="mt-0.5 size-4 shrink-0" /><span className="min-w-0">{title}</span></div>
        {children && <div className="mt-0.5 ps-6 text-body text-ink [overflow-wrap:anywhere]">{children}</div>}
      </div>
      {action ?? (onRetry && <Button icon={RotateCw} onClick={onRetry} className="self-start">Try again</Button>)}
    </div>
  );
}

// A single line of a person's text takes the direction most of its words are written in.
// line: a row title, kept at the row's start beside its stamp even when it reads right to left.
// path: a file or folder path reads left to right whatever script its folder names are in.
export function Bidi({ children, className, as: As = 'span', line, path }: { children: ReactNode; className?: string; as?: 'span' | 'p' | 'div'; line?: boolean; path?: boolean }) {
  const dir = path ? 'ltr' : typeof children === 'string' && !children.includes('\n') ? scriptDir(children) : 'auto';
  return <As dir={dir} className={cx(line ? 'bidi-line' : 'bidi', className)}>{children}</As>;
}

export function When({ at, className }: { at: string | null | undefined; className?: string }) {
  if (!at) return <span className={className}>{when(at)}</span>;
  return <time dateTime={at} title={exactly(at)} className={className}>{when(at)}</time>;
}

export function Output({ text, label }: { text: string; label: string }) {
  if (!text.trim()) return null;
  return (
    <details className="group rounded-box border border-rule bg-sunk">
      <summary className="flex cursor-pointer items-center gap-1 px-3 py-1.5 text-meta font-medium text-muted select-none hover:text-ink">
        <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />{label}
      </summary>
      <pre tabIndex={0} aria-label={label} dir="auto" className="bidi max-h-80 overflow-auto border-t border-rule px-3 py-2 text-meta leading-relaxed whitespace-pre-wrap text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">{text}</pre>
    </details>
  );
}

// The guide page for the screen on show; the app shell sets it, a screen header reads it.
export const HelpTopic = createContext<string | null>(null);

export function HelpLink({ className }: { className?: string }) {
  const topic = useContext(HelpTopic);
  if (!topic) return null;
  return (
    <a href={`#/guide/${topic}`} title="Open the guide for this screen" className={cx('inline-flex size-7 shrink-0 items-center justify-center rounded-full pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px] text-faint transition-colors hover:bg-sunk hover:text-live', className)}>
      <CircleHelp aria-hidden className="size-4" /><span className="sr-only">Guide for this screen</span>
    </a>
  );
}

export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3 pb-1 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2"><h1 className="display truncate text-page leading-[1.25] font-semibold text-ink">{title}</h1><HelpLink /></div>
        {sub && <div className="mt-2.5 max-w-[80ch] text-body text-muted">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export interface TracingStage { label: string; value?: ReactNode; reached: boolean; tone?: Tone; hint?: string }

// Compact, the furthest stage reached is written out, so it never rests on the dots alone.
export function Tracing({ stages, compact, label = 'Provenance' }: { stages: TracingStage[]; compact?: boolean; label?: string }) {
  const furthest = stages.reduce((n, s, i) => (s.reached ? i : n), -1);
  if (compact) {
    return (
      <span className="inline-flex h-6 items-center gap-2 rounded-full bg-bubble-hi px-2.5" title={stages.map((s) => `${s.label}: ${s.reached ? 'yes' : 'not yet'}`).join(' · ')}>
        <span aria-hidden className="flex items-center">
          {stages.map((s, i) => (
            <Fragment key={s.label}>
              {i > 0 && <span className={cx('h-px w-2.5', i <= furthest ? 'bg-live' : 'bg-rule-strong')} />}
              <span className={cx('size-2 rounded-full', s.reached ? (s.tone ? TONE_SOLID[s.tone] : i === furthest ? 'bg-live' : 'bg-ink') : 'bg-transparent ring-1 ring-inset ring-rule-strong')} />
            </Fragment>
          ))}
        </span>
        <span className="text-meta text-muted"><span className="sr-only">{label}: </span>{furthest >= 0 ? stages[furthest].label : 'Not started'}</span>
      </span>
    );
  }
  return (
    <ol aria-label={label} className="grid grid-cols-2 gap-y-3 sm:grid-cols-(--stages)" style={{ '--stages': `repeat(${stages.length}, minmax(0, 1fr))` } as CSSProperties}>
      {stages.map((s, i) => (
        <li key={s.label} className="relative min-w-0 pe-3" title={s.hint}>
          {i < stages.length - 1 && <span aria-hidden className={cx('absolute top-[7px] start-5 end-0 hidden h-px sm:block', i < furthest ? 'bg-live' : 'bg-rule-strong')} />}
          <span aria-hidden className={cx('relative block size-4 rounded-full', s.reached ? cx('stamp-in', s.tone ? TONE_SOLID[s.tone] : 'bg-live') : 'bg-paper ring-1 ring-inset ring-rule-strong')} />
          <div className={cx('mt-1.5 text-caption font-semibold', s.reached ? 'text-ink' : 'text-faint')}>{s.label}<span className="sr-only">: {s.reached ? 'yes' : 'not yet'}</span></div>
          {s.value !== undefined && <div className="text-meta text-muted">{s.value}</div>}
        </li>
      ))}
    </ol>
  );
}

export function ProjectMark({ id, name, className }: { id: string; name?: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex min-w-0 items-center gap-2', className)}>
      <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" data-project-line style={{ background: lineOf(id) }} />
      {name !== undefined && <span className="min-w-0 truncate">{name}</span>}
    </span>
  );
}

// The file name first, then its folder cut in the middle; the whole path is on hover.
export function PathText({ path, className }: { path: string; className?: string }) {
  const { name, folder } = splitPath(path, settings.pathFolderChars);
  return (
    // relative: the sr-only copy is absolute, and without a positioned box it escapes a scrolling list and lengthens the page.
    <span className={cx('relative inline-flex min-w-0 max-w-full items-baseline gap-x-2 font-mono text-note', className)} title={path}>
      {folder && <span className="sr-only">{path}</span>}
      <span aria-hidden={folder ? true : undefined} dir="auto" className="bidi-line max-w-full shrink-0 truncate text-ink">{name}</span>
      {folder && <span aria-hidden dir="ltr" className="bidi-line min-w-0 truncate text-faint">{folder}</span>}
    </span>
  );
}

export const INPUT = 'h-9 w-full rounded-[14px] border border-field bg-paper px-3 text-body font-normal text-ink transition-[border-color,box-shadow] placeholder:text-faint focus:border-[color-mix(in_srgb,var(--live)_55%,var(--bubble))] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--live)_18%,transparent)]';
export const TEXTAREA = 'bidi w-full resize-y rounded-[14px] border border-field bg-paper px-3 py-2 text-item font-normal text-ink transition-[border-color,box-shadow] placeholder:text-faint focus:border-[color-mix(in_srgb,var(--live)_55%,var(--bubble))] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--live)_18%,transparent)]';

export function SearchInput({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <label className="relative min-w-[220px] flex-1">
      <span className="sr-only">{label}</span>
      <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
      <input data-search value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} dir="auto" className={cx('bidi bg-bubble ps-9', INPUT)} />
    </label>
  );
}

type FilterOption = string | { value: string; label: string };
const optionOf = (o: FilterOption) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>);

// all: null leaves out the "any" choice, for a setting that always has a value such as a sort order.
export function Filter({ label, value, onChange, options, all = 'All', className }: { label: string; value: string; onChange: (v: string) => void; options: (FilterOption | { group: string; options: FilterOption[] })[]; all?: string | null; className?: string }) {
  return (
    <label className={cx('flex flex-col gap-1 text-label font-medium text-faint', className)}>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-full max-w-[240px] min-w-[120px] rounded-[14px] border border-field bg-bubble px-2.5 focus:border-[color-mix(in_srgb,var(--live)_55%,var(--bubble))] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--live)_18%,transparent)] text-body text-ink">
        {all !== null && <option value="">{all}</option>}
        {options.map((o) => (typeof o === 'object' && 'group' in o ? <optgroup key={o.group} label={o.group}>{o.options.map(optionOf)}</optgroup> : optionOf(o)))}
      </select>
    </label>
  );
}

// One phone width for every primitive that turns into a sheet below it.
const PHONE = '(width < 40rem)';

// Below this width the detail cannot sit beside its list, so it lies over the page instead of opening below it.
const BESIDE = '(width >= 80rem)';

// The detail of one selected row: beside the list on wide screens, a drawer over the page on narrower ones,
// and on a phone a sheet between the top bar and the tab bar, so it never opens out of sight.
export function DetailPanel({ label, anchor, onClose, children }: { label: string; anchor: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    if (window.matchMedia(BESIDE).matches) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    else { el.scrollTop = 0; el.focus({ preventScroll: true }); }
  }, [anchor]);
  return (
    <aside ref={panel} tabIndex={-1} aria-label={label} data-allow-overlay onKeyDown={(e) => { if (e.key === 'Escape' && !window.matchMedia(BESIDE).matches) onClose(); }}
      className="relative h-fit max-h-[calc(100dvh-3rem)] min-w-0 space-y-5 overflow-auto surface rounded-[18px] p-5 shadow-pop focus:outline-none xl:sticky xl:top-6 sm:max-xl:fixed sm:max-xl:inset-y-3 sm:max-xl:end-3 sm:max-xl:z-30 sm:max-xl:h-auto sm:max-xl:max-h-none sm:max-xl:w-[min(30rem,calc(100vw-1.5rem))] sm:max-xl:overscroll-contain max-sm:fixed max-sm:inset-x-0 max-sm:top-(--topbar-h) max-sm:bottom-(--dock-b) max-sm:z-10 max-sm:h-auto max-sm:max-h-none max-sm:overscroll-contain max-sm:rounded-none max-sm:border-x-0 max-sm:p-4">
      <Button tone="quiet" icon={X} onClick={onClose} aria-label="Close detail" className="absolute end-3 top-3" />
      {children}
    </aside>
  );
}

// The first lines of a detail panel: what the thing is in everyday words, its state in one word, and where it stands.
export function DetailHead({ title, summary, look, where }: { title: ReactNode; summary: ReactNode; look: StateLook; where?: ReactNode }) {
  return (
    <div className="space-y-2 pe-8">
      <h2 className="display text-title-lg font-semibold break-words">{title}</h2>
      <div className="text-body text-ink">{summary}</div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StateCell look={look} size="sm" />
        {where && <span className="min-w-0 text-meta text-muted">{where}</span>}
      </div>
    </div>
  );
}

// The one action the state calls for, with what it does written right under it.
export function NextStep({ children, note, extra }: { children?: ReactNode; note?: ReactNode; extra?: ReactNode }) {
  return (
    <section aria-label="Next step" className="space-y-1.5">
      {extra}
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      {note && <p className="text-note text-muted">{note}</p>}
    </section>
  );
}

// Technical facts stay one click away instead of in front of the person.
export function Details({ children, label = WORDS.details, className, open, onToggle }: { children: ReactNode; label?: string; className?: string; open?: boolean; onToggle?: (open: boolean) => void }) {
  return (
    <details open={open} onToggle={onToggle && ((e) => onToggle(e.currentTarget.open))} className={cx('group border-t border-rule pt-3', className)}>
      <summary className="flex cursor-pointer items-center gap-1 text-note font-medium text-muted select-none hover:text-ink pointer-coarse:min-h-[44px]">
        <ChevronRight aria-hidden className="size-4 transition-transform group-open:rotate-90 rtl:-scale-x-100" />{label}
      </summary>
      <div className="mt-3 space-y-4">{children}</div>
    </details>
  );
}

// A label and what it names, for the small facts of a detail panel.
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[112px_minmax(0,1fr)] gap-x-4 gap-y-2 text-body">
      {rows.map(([term, value]) => (
        <div key={term} className="contents"><dt className="text-faint">{term}</dt><dd className="min-w-0 break-words">{value}</dd></div>
      ))}
    </dl>
  );
}

// Native modal: focus is trapped, Escape closes it and focus returns to the opener without extra code.
export function Dialog({ open, title, onClose, children, actions, wide }: { open: boolean; title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    // The close event is queued: one left over from the last close must not shut a dialog opened again since.
    <dialog ref={ref} aria-labelledby={titleId} onClose={(e) => { if (!e.currentTarget.open) onClose(); }}
      className={cx('m-auto surface rounded-[18px] p-0 text-ink shadow-pop backdrop:bg-black/50', wide ? 'w-[min(44rem,calc(100vw-2rem))]' : 'w-[min(30rem,calc(100vw-2rem))]')}>
      {open && (
        <div className="space-y-3 p-5">
          <h2 id={titleId} className="text-heading font-semibold">{title}</h2>
          <div className="space-y-2 text-body text-muted">{children}</div>
          {actions && <div className="flex flex-wrap justify-end gap-2 pt-1">{actions}</div>}
        </div>
      )}
    </dialog>
  );
}

const POP_GAP = 6;

// Opened by a button with popoverTarget={id}; Escape or a click outside closes it and focus returns to that button.
// Beside the button on wider screens, opening toward the larger space; a bottom sheet on phones.
// lazy: the content exists only while open, so a closed list (for example other projects' names) is not in the page.
export function Popover({ id, label, children, className, onClose, lazy = false }: { id: string; label: string; children: (close: () => void) => ReactNode; className?: string; onClose?: () => void; lazy?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(!lazy);
  const closed = useRef(onClose);
  closed.current = onClose;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'open') return;
      if (lazy) setShown(true);
      el.removeAttribute('style');
      const opener = document.querySelector<HTMLElement>(`[popovertarget="${CSS.escape(id)}"]`);
      if (!opener || window.matchMedia(PHONE).matches) return;
      const r = opener.getBoundingClientRect();
      const up = r.top > window.innerHeight - r.bottom;
      const start = r.left + r.width / 2 < window.innerWidth / 2;
      Object.assign(el.style, {
        top: up ? 'auto' : `${r.bottom + POP_GAP}px`, bottom: up ? `${window.innerHeight - r.top + POP_GAP}px` : 'auto',
        left: start ? `${r.left}px` : 'auto', right: start ? 'auto' : `${window.innerWidth - r.right}px`,
        maxHeight: `${(up ? r.top : window.innerHeight - r.bottom) - 2 * POP_GAP}px`,
      });
    };
    const focus = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'open') { if (lazy) setShown(false); closed.current?.(); return; }
      // A selector list matches in document order, so the chosen row is looked for on its own first.
      const first = () => (el.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled)') ?? el.querySelector<HTMLElement>('button:not(:disabled), input, select, summary'))?.focus();
      if (lazy) requestAnimationFrame(first); else first();
    };
    const shut = () => { if (el.matches(':popover-open')) el.hidePopover(); };
    el.addEventListener('beforetoggle', place);
    el.addEventListener('toggle', focus);
    window.addEventListener('resize', shut);
    return () => { el.removeEventListener('beforetoggle', place); el.removeEventListener('toggle', focus); window.removeEventListener('resize', shut); };
  }, [id, lazy]);
  return (
    <div ref={ref} id={id} popover="auto" role="dialog" aria-label={label}
      className={cx('pop-in m-0 overflow-y-auto overscroll-contain surface rounded-[18px] p-0 text-ink shadow-pop backdrop:bg-transparent',
        'max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[85dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:pb-[env(safe-area-inset-bottom,0px)] max-sm:backdrop:bg-black/45', className)}>
      {shown && children(() => ref.current?.hidePopover())}
    </div>
  );
}

// The shape of a screen's content while it arrives, under the real page header, so content lands where it stood.
export function Skeleton({ rows = 3, label = 'Loading…', shape = 'tiles' }: { rows?: number; label?: string; shape?: 'tiles' | 'rows' }) {
  const many = Array.from({ length: rows }, (_, i) => i);
  return (
    <div role="status" aria-label={label} className="skeleton">
      {shape === 'rows'
        ? (
          <div className="divide-y divide-rule border-y border-rule">
            {many.map((i) => <div key={i} className="flex h-12 items-center gap-4 px-3"><span className="h-5 w-24 shrink-0 rounded-cell bg-rule" /><span className="h-3.5 max-w-md flex-1 rounded-box bg-rule" /></div>)}
          </div>
        )
        : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3">
            {many.map((i) => <div key={i} className="h-28 rounded-panel bg-bubble" />)}
          </div>
        )}
    </div>
  );
}

// What stands under the page header until a screen's data is read: its shape, or what failed and a way to try again.
export function Pending({ error, failed, onRetry, label, shape, rows }: { error: string | null; failed: string; onRetry: () => void; label: string; shape?: 'tiles' | 'rows'; rows?: number }) {
  return error ? <Notice tone="bad" title={failed} onRetry={onRetry}>{error}</Notice> : <Skeleton label={label} shape={shape} rows={rows} />;
}

// A strip wider than the screen scrolls sideways and fades at each edge that has more tabs behind it.
export function Tabs<T extends string>({ label, value, onChange, tabs, wrap = false }: { label: string; value: T; onChange: (v: T) => void; tabs: { value: T; label: string; count?: number }[]; wrap?: boolean }) {
  const strip = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const measure = () => {
      const max = el.scrollWidth - el.clientWidth;
      const fromLeft = getComputedStyle(el).direction === 'rtl' ? max + el.scrollLeft : el.scrollLeft;
      setEdge({ left: fromLeft > 1, right: fromLeft < max - 1 });
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => { seen.disconnect(); el.removeEventListener('scroll', measure); };
  }, []);
  useEffect(() => {
    const el = strip.current;
    if (el && el.scrollWidth > el.clientWidth) el.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value]);
  // The tab pattern: one stop in the Tab order, arrows (mirrored right to left), Home and End move and choose.
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.findIndex((t) => t.value === value);
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : step ? (at + step + tabs.length) % tabs.length : -1;
    if (next < 0 || !tabs.length) return;
    e.preventDefault();
    onChange(tabs[next].value);
    requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };
  return (
    <div ref={strip} role="tablist" aria-label={label} data-left={edge.left || undefined} data-right={edge.right || undefined} onKeyDown={keys}
      className={wrap ? 'flex flex-wrap gap-1.5' : 'edge-fade flex gap-1.5 overflow-x-auto [scrollbar-width:none]'}>
      {tabs.map((t, i) => (
        <button key={t.value} type="button" role="tab" aria-selected={value === t.value} tabIndex={value === t.value || (i === 0 && !tabs.some((x) => x.value === value)) ? 0 : -1} onClick={() => onChange(t.value)}
          className={cx('h-9 shrink-0 rounded-full px-3.5 text-item font-medium whitespace-nowrap transition-colors focus-visible:-outline-offset-2', value === t.value ? 'bg-bubble-hi text-ink' : 'text-muted hover:bg-bubble hover:text-ink')}>
          {t.label}{t.count !== undefined && <span className="ms-1.5 font-normal text-faint">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
