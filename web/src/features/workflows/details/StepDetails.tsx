import { Maximize2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Button, Panel, Tabs, cx } from '../../../shared/ui.tsx';
import { categoryOf, iconOf } from '../creator/categories.ts';
import { stepName, upstreamValues, writtenKey } from '../model.ts';
import { WorkflowSettings } from './dynamic/StepFailure.tsx';
import { EdgeDetails } from './EdgeDetails.tsx';
import { FullView } from './FullView.tsx';
import { InputColumn } from './InputColumn.tsx';
import { Inserting } from './insertTarget.ts';
import { OutputColumn } from './OutputColumn.tsx';
import { RunResult } from './RunResult.tsx';
import { SettingsBody } from './SettingsBody.tsx';
import type { StepDetailsProps } from './types.ts';
import { pickable, type RunData } from './valuePicker.ts';

type Column = 'input' | 'settings' | 'output';
const TABS: { value: Column; label: string }[] = [{ value: 'input', label: 'Input' }, { value: 'settings', label: 'Settings' }, { value: 'output', label: 'Output' }];
const pretty = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));

export function StepDetails(p: StepDetailsProps) {
  const [column, setColumn] = useState<Column>('settings');
  const [armed, setArmed] = useState(false);
  const target = useRef<((text: string) => void) | null>(null);
  const insertTarget = useMemo(() => ({ register: (fn: ((text: string) => void) | null) => { target.current = fn; setArmed(fn !== null); }, insert: (text: string) => target.current?.(text), armed }), [armed]);

  if (p.edge !== null && p.def.edges[p.edge]) return <EdgeDetails p={p} index={p.edge} />;
  const n = p.node;
  if (!n) return <Panel label="Step details" title="Step details" className="space-y-4 p-4"><p className="text-body text-muted">Select a step to see what it does and change it. Select a connection to change when it is taken.</p><WorkflowSettings def={p.def} workflowId={p.workflowId} readOnly={p.readOnly} onChange={p.onSettings} /></Panel>;

  const info = p.infos.get(n.type);
  const inputs = (p.def.inputs.properties ?? {}) as Record<string, { type?: string }>;
  const runData: RunData | null = p.run ? { input: p.run.detail.input, values: p.run.detail.values } : null;
  const picks = pickable(upstreamValues(p.def, n.id), inputs, runData);
  const result = p.run?.nodes[n.id];
  const answer = (interruptId: string, decision: 'approve' | 'reject') => p.onAnswer(n.id, interruptId, decision);
  const category = categoryOf(n.type, info?.category ?? '');
  const key = writtenKey(n);
  const col = (c: Column) => cx(column === c ? 'block' : 'hidden', 'min-h-0 overflow-y-auto p-4 lg:block');

  return (
    <Inserting.Provider value={insertTarget}>
      <Panel label="Step details" title={`Step: ${n.id}`} action={<Button tone="quiet" icon={Maximize2} aria-label="Open full view" title="Open full view: input, settings and output side by side" onClick={() => p.onFull(true)} />} className="space-y-4 p-4">
        <p className="text-note text-muted">{info?.help.summary ?? 'A step this version does not know.'}</p>
        {p.full ? <p className="text-note text-muted">This step is open in the full view.</p> : (
          <>
            <SettingsBody p={p} node={n} picks={picks} runData={runData} />
            <div className="border-t border-rule pt-4"><InputColumn picks={picks} run={runData} ran={!!p.run} compact /></div>
            {result && p.run && (
              <section aria-label="Run result" className="space-y-2 border-t border-rule pt-4">
                <h3 className="text-label font-medium text-faint">In the test run</h3>
                <RunResult result={result} readOnly={p.readOnly} onAnswer={answer} />
                <div><div className="text-note text-faint">Input</div><pre className="max-h-40 overflow-auto rounded-box bg-sunk p-2 text-note whitespace-pre-wrap">{pretty(p.run.detail.input ?? {})}</pre></div>
                <div><div className="text-note text-faint">Output</div>
                  <pre className="max-h-40 overflow-auto rounded-box bg-sunk p-2 text-note whitespace-pre-wrap">{typeof key === 'string' && key in p.run.detail.values ? pretty(p.run.detail.values[key]) : 'This step kept no value.'}</pre></div>
              </section>
            )}
          </>
        )}
      </Panel>
      {p.full && (
        <FullView title={`Step: ${n.id}`} type={stepName(n.type)} icon={iconOf(n.type, info?.category ?? '')} tint={category.tint} onClose={() => p.onFull(false)}>
          <div className="border-b border-rule px-2 lg:hidden"><Tabs label="Step view" value={column} onChange={setColumn} tabs={TABS} /></div>
          <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)] lg:divide-x lg:divide-rule">
            <div className={cx(col('input'), 'bg-raised')}><InputColumn picks={picks} run={runData} ran={!!p.run} /></div>
            <div className={col('settings')}><h3 className="mb-3 text-heading font-semibold">Settings</h3><SettingsBody p={p} node={n} picks={picks} runData={runData} /></div>
            <div className={cx(col('output'), 'bg-raised')}><OutputColumn node={n} result={result} run={runData} readOnly={p.readOnly} canTest={p.canTest} onTest={() => { p.onFull(false); p.onTest(); }} onAnswer={answer} /></div>
          </div>
        </FullView>
      )}
    </Inserting.Provider>
  );
}
