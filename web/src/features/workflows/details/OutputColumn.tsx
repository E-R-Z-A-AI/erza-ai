import { Play } from 'lucide-react';
import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import { Button } from '../../../shared/ui.tsx';
import { writtenKey } from '../model.ts';
import type { NodeRun } from '../runView.ts';
import { DataView } from './DataView.tsx';
import { RunResult } from './RunResult.tsx';
import type { RunData } from './valuePicker.ts';

// What the step produced in the run on screen: how it went, and the one value it keeps.
export function OutputColumn({ node, result, run, readOnly, canTest, onTest, onAnswer }: {
  node: WorkflowNode; result: NodeRun | undefined; run: RunData | null; readOnly: boolean; canTest: boolean; onTest: () => void; onAnswer: (interruptId: string, decision: 'approve' | 'reject') => void;
}) {
  const key = writtenKey(node);
  const value = key && run ? run.values[key] : undefined;
  const rows = key && value !== undefined ? [{ ref: `state.${key}`, name: key, kind: 'state' as const, type: typeof value === 'string' ? 'text' : Array.isArray(value) ? 'list' : typeof value, from: node.id, sample: value }] : [];
  return (
    <section aria-label="Step output" className="space-y-3">
      <h3 className="text-heading font-semibold">Output</h3>
      {result ? <RunResult result={result} readOnly={readOnly} onAnswer={onAnswer} /> : <p className="text-note text-muted">This step has not run in the run on screen.</p>}
      <DataView rows={rows} raw={key ? { [key]: value ?? null } : {}} none={result ? (key ? 'This step has no value in the run yet.' : 'This step keeps no value.') : ''} />
      <div className="space-y-2 border-t border-rule pt-3">
        <p className="text-note text-muted">A step cannot be run alone yet. Testing runs the whole workflow, and this shows what this step had in the latest run.</p>
        {canTest && <Button icon={Play} onClick={onTest}>Open the test run</Button>}
      </div>
    </section>
  );
}
