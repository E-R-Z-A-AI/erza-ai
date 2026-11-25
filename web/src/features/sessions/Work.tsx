import { ChevronRight, Loader2, ShieldAlert, Wrench } from 'lucide-react';
import { Markdown } from '../../shared/Markdown.tsx';
import { Output } from '../../shared/ui.tsx';
import { AllowedRun } from './AllowedRun.tsx';
import { ReadRun } from './ReadRun.tsx';
import type { WorkStep } from './timeline.ts';
import { ToolLine } from './ToolLine.tsx';
import { foldRuns } from './workRuns.ts';

function Step({ step }: { step: WorkStep }) {
  if (step.type === 'note') return <li className="px-3 py-2"><Markdown text={step.text} className="text-body text-ink" /></li>;
  if (step.type === 'logs') return <li className="px-3 py-2"><Output label={`Agent log (${step.lines.length} ${step.lines.length === 1 ? 'line' : 'lines'})`} text={step.lines.join('\n')} /></li>;
  if (step.type === 'event') {
    const e = step.event;
    const brief = e.output.includes('SESSION BRIEF');
    return (
      <li className="space-y-1.5 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 text-note">
          <ShieldAlert aria-hidden className="size-4 shrink-0 text-faint" />
          <span className="font-medium">Hook ran</span>
          <span className="font-mono text-faint">{e.name || e.event}</span>
          <span className="text-faint">{e.event}{e.exitCode !== null ? ` · exit ${e.exitCode}` : ''}</span>
          {brief && <span className="text-live">harness brief loaded</span>}
        </div>
        {e.output && <Output label="Hook output" text={e.output} />}
      </li>
    );
  }
  if (step.type === 'allowed') return null;
  return <li><ToolLine step={step} /></li>;
}

// Tool work folds into one line; the steps open on request.
export function Work({ steps }: { steps: WorkStep[] }) {
  const tools = steps.filter((s): s is Extract<WorkStep, { type: 'tool' }> => s.type === 'tool');
  const failed = tools.filter((t) => t.isError).length;
  const current = tools.findLast((t) => !t.done);
  const count = tools.length ? `${tools.length} ${tools.length === 1 ? 'step' : 'steps'}` : `${steps.length} ${steps.length === 1 ? 'event' : 'events'}`;
  return (
    <details className="group">
      <summary className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-box px-1.5 py-1 text-note text-muted select-none hover:bg-sunk hover:text-ink">
        {current ? <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-live" /> : <Wrench aria-hidden className="size-3.5 shrink-0" />}
        <span className="font-medium">{current ? 'Working' : 'Worked'}</span>
        <span aria-hidden>·</span><span>{count}</span>
        {failed > 0 && <><span aria-hidden>·</span><span className="font-semibold text-bad">{failed} failed</span></>}
        {current && <code dir="auto" className="bidi min-w-0 truncate text-faint">{current.name || 'tool'}</code>}
        <ChevronRight aria-hidden className="size-3.5 shrink-0 transition-transform group-open:rotate-90 rtl:-scale-x-100" />
      </summary>
      <ul className="mt-1.5 divide-y divide-rule border-y border-rule">{foldRuns(steps).map((it) => it.type === 'run' ? <li key={it.key}><ReadRun tools={it.tools} /></li> : it.type === 'allowed' ? <li key={it.key}><AllowedRun steps={it.steps} /></li> : <Step key={it.step.key} step={it.step} />)}</ul>
    </details>
  );
}
