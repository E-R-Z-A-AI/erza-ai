import { Handle, Position as Side, type Node, type NodeProps } from '@xyflow/react';
import { AlertTriangle, MoreHorizontal, Play, Plus, Power, Trash2 } from 'lucide-react';
import { createContext, memo, useContext, type CSSProperties, type KeyboardEvent } from 'react';
import { settings } from '../../shared/settings.ts';
import { TONE_TEXT } from '../../shared/status.ts';
import { cx } from '../../shared/ui.tsx';
import { categoryOf, iconOf } from './creator/categories.ts';
import { stepName } from './model.ts';
import type { Chip } from './details/agent/agentChips.ts';
import type { AgentTab } from './details/agent/agentModel.ts';
import { dollars, doneWhenLine, failureShown, guardLine, runLook, seconds, type NodeRun } from './runView.ts';

const PLAIN_PORTS = new Set(['in', 'next']);
const PORT_TONE: Record<string, string> = { pass: 'text-ok', approved: 'text-ok', done: 'text-ok', fail: 'text-bad', rejected: 'text-bad', timeout: 'text-warn', unsure: 'text-warn', default: 'text-faint' };
const TOOL = 'wf-tap nodrag nopan grid size-7 place-items-center rounded-box text-muted hover:bg-sunk hover:text-ink disabled:cursor-not-allowed disabled:text-faint disabled:hover:bg-transparent';
const HANDLE = 'wf-target rounded-full! border-2! bg-paper!';

export interface StepData extends Record<string, unknown> {
  type: string;
  category: string;
  inputs: string[];
  outputs: string[];
  free: string[];
  flag: 'error' | 'warning' | null;
  needs: string | null;
  run: NodeRun | null;
  chips: Chip[] | null;
  off: boolean;
  start: boolean;
}
export type StepNodeType = Node<StepData, 'step'>;

export interface CanvasActions {
  readOnly: boolean;
  pending: { node: string; port: string } | null;
  begin: (node: string, port: string) => void;
  finish: (node: string, port: string) => void;
  addAfter: (node: string, port: string) => void;
  openTab: (node: string, tab: AgentTab) => void;
  nudge: (node: string, dx: number, dy: number) => void;
  runTo: ((node: string) => void) | null;
  toggle: (node: string) => void;
  remove: (node: string) => void;
  menu: (node: string, at: { x: number; y: number }) => void;
}
export const Actions = createContext<CanvasActions | null>(null);

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const onEnter = (run: () => void) => (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); run(); } };

function StepNodeView({ id, data, selected }: NodeProps<StepNodeType>) {
  const a = useContext(Actions)!;
  const Icon = iconOf(data.type, data.category);
  const tint = { '--cat': categoryOf(data.type, data.category).tint } as CSSProperties;
  const run = data.run;
  const rows = Math.max(data.inputs.length, data.outputs.length);
  const nudge = (e: KeyboardEvent) => {
    const by = ARROWS[e.key];
    if (e.altKey && by && !a.readOnly) { e.preventDefault(); const step = e.shiftKey ? settings.builderGridPx * 2 : settings.builderGridPx / 2; a.nudge(id, by[0] * step, by[1] * step); }
  };
  return (
    <div data-node={id} style={{ width: data.chips ? settings.builderAgentWidthPx : settings.builderNodeWidthPx }}
      className={cx('group/node relative rounded-panel border bg-paper shadow-card', data.off && 'border-dashed', selected ? 'border-live ring-2 ring-live/40' : data.flag === 'error' ? 'border-bad' : data.flag === 'warning' ? 'border-warn' : 'border-rule-strong',
        run?.state === 'running' && 'ring-2 ring-live/50', run?.state === 'failed' && 'border-bad')}>
      <button type="button" data-main aria-pressed={selected} onKeyDown={nudge} className={cx('flex w-full items-center gap-2.5 rounded-t-panel p-3 text-start', a.readOnly ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing')}>
        <span style={tint} className="cat-chip grid size-9 shrink-0 place-items-center rounded-box"><Icon aria-hidden className="size-[18px]" /></span>
        <span className={cx('min-w-0 flex-1', data.off && 'opacity-60')}>
          <span className={cx('block truncate text-item font-semibold leading-snug', data.off && 'line-through')}>{id}</span>
          <span className="block truncate text-note text-muted">{stepName(data.type)}</span>
        </span>
        {data.off && <span className="shrink-0 rounded-box bg-sunk px-1.5 py-0.5 text-meta font-medium text-muted">Off</span>}
        {data.flag && <AlertTriangle aria-label={data.flag === 'error' ? 'Has an error' : 'Has a warning'} role="img" className={cx('size-4 shrink-0', data.flag === 'error' ? 'text-bad' : 'text-warn')} />}
      </button>
      {!a.readOnly || a.runTo ? (
        <div role="toolbar" aria-label={`Actions for ${id}`} data-toolbar={id}
          className={cx('absolute bottom-full end-0 z-10 mb-0.5 hidden gap-0.5 rounded-box border border-rule-strong bg-paper p-0.5 shadow-card group-hover/node:flex group-focus-within/node:flex before:absolute before:inset-x-0 before:top-full before:h-2 before:content-[""]', selected && 'flex')}>
          {a.runTo && <button type="button" aria-label={`Run up to ${id}`} title="Run up to here" className={TOOL} onClick={() => a.runTo!(id)}><Play aria-hidden className="size-3.5" /></button>}
          {!a.readOnly && !data.start && <button type="button" aria-label={data.off ? `Activate ${id}` : `Deactivate ${id}`} aria-pressed={data.off} title={data.off ? 'Activate (D)' : 'Deactivate (D)'} className={cx(TOOL, data.off && 'text-warn')} onClick={() => a.toggle(id)}><Power aria-hidden className="size-3.5" /></button>}
          {!a.readOnly && <button type="button" aria-label={`Delete ${id}`} title="Delete (Del)" className={cx(TOOL, 'hover:text-bad')} onClick={() => a.remove(id)}><Trash2 aria-hidden className="size-3.5" /></button>}
          <button type="button" aria-label={`More actions for ${id}`} aria-haspopup="menu" title="More" className={TOOL} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); a.menu(id, { x: r.left, y: r.bottom + 4 }); }}><MoreHorizontal aria-hidden className="size-3.5" /></button>
        </div>
      ) : null}
      {data.needs && <div className="mx-3 mb-2 -mt-1 rounded-box bg-warn-soft px-2 py-0.5 text-note font-medium text-warn">{data.needs}</div>}
      {rows > 0 && (
        <div className="space-y-1 pb-2">
          {Array.from({ length: rows }, (_, r) => {
            const pin = data.inputs[r];
            const pout = data.outputs[r];
            const from = pout && a.pending?.node === id && a.pending.port === pout;
            return (
              <div key={r} className="wf-row relative flex min-h-11 items-center justify-between px-6 text-note text-muted">
                <span className={cx(pin && PORT_TONE[pin])}>{pin && !PLAIN_PORTS.has(pin) ? pin : ''}</span>
                <span data-port-label={pout} className={cx('font-medium', pout && PORT_TONE[pout])}>{pout && !PLAIN_PORTS.has(pout) ? pout : ''}</span>
                {pin && (
                  <Handle type="target" position={Side.Left} id={pin} isConnectable={!a.readOnly} role="button" aria-label={`Entry ${pin} of ${id}`} tabIndex={a.pending ? 0 : -1}
                    {...(a.readOnly ? {} : { 'data-in': `${id}|in|${pin}` })} onKeyDown={onEnter(() => a.finish(id, pin))}
                    className={cx(HANDLE, a.pending ? 'border-live!' : 'border-rule-strong!')} />
                )}
                {pout && (
                  <Handle type="source" position={Side.Right} id={pout} isConnectable={!a.readOnly} role="button" aria-label={`Exit ${pout} of ${id}. Press Enter, then choose an entry.`} tabIndex={a.readOnly ? -1 : 0}
                    {...(a.readOnly ? {} : { 'data-out': `${id}|out|${pout}` })} onKeyDown={onEnter(() => a.begin(id, pout))}
                    className={cx(HANDLE, from ? 'border-live! bg-live!' : 'border-rule-strong!')} />
                )}
                {pout && !a.readOnly && data.free.includes(pout) && (
                  <button type="button" aria-label={`Add a step after ${id} (${pout})`} onClick={() => a.addAfter(id, pout)}
                    className="wf-target wf-add nodrag nopan absolute top-1/2 grid -translate-y-1/2 place-items-center rounded-full border border-rule-strong bg-paper text-muted hover:border-live hover:text-live">
                    <Plus aria-hidden className="size-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {data.chips && (
        <ul aria-label={`Parts of ${id}`} className="grid grid-cols-2 gap-1 border-t border-rule p-2">
          {data.chips.map((c) => (
            <li key={c.tab} className="min-w-0">
              <button type="button" data-chip={c.tab} title={`${c.label}: ${c.value}. Open its settings.`} onClick={() => a.openTab(id, c.tab)}
                className={cx('nodrag nopan block w-full rounded-box border px-2 py-1 text-start hover:border-live', c.warn ? 'border-warn bg-warn-soft' : 'border-rule bg-sunk/60')}>
                <span className="block text-meta text-faint">{c.label}</span>
                <span className={cx('block truncate text-note font-medium', c.warn ? 'text-warn' : 'text-ink')}>{c.value}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {run && (() => {
        const look = runLook(run);
        return (
          <div className="space-y-0.5 border-t border-rule px-3 py-2 text-note" data-run-state={run.state}>
            <div className={cx('flex flex-wrap items-center gap-x-1.5 font-medium', TONE_TEXT[look.tone])}>
              <look.icon aria-hidden className={cx('size-3.5', look.spin && 'animate-spin')} />{look.label}
              {run.ms !== null && <span className="font-normal text-muted">{seconds(run.ms)} · {dollars(run.costUsd)}</span>}
            </div>
            {failureShown(run) && <div className="break-words text-bad">{failureShown(run)}</div>}
            {run.unsure && <div data-unsure-reason className="break-words text-warn">{run.unsure}</div>}
            {run.route && <div data-route className="break-words text-muted" title={run.route.reason}>Chose <strong className="text-ink">{run.route.case}</strong>{run.route.reason ? `: ${run.route.reason}` : ''}</div>}
            {run.doneWhen && <div data-done-when={run.doneWhen.result} title={run.doneWhen.reason} className={cx('break-words', run.doneWhen.result === 'met' ? 'text-muted' : 'text-bad')}>{doneWhenLine(run.doneWhen)}</div>}
            {run.guards.map((g, i) => <div key={i} data-guard-result={g.outcome} title={g.reason} className={cx('break-words', g.outcome === 'failed' ? 'text-bad' : 'text-muted')}>{guardLine(g)}</div>)}
          </div>
        );
      })()}
    </div>
  );
}

export const StepNodeBox = memo(StepNodeView);
