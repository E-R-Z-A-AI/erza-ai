import { Unlink } from 'lucide-react';
import { Button, Panel } from '../../../shared/ui.tsx';
import { ExpressionField, refsOf } from '../ExpressionField.tsx';
import { upstreamValues } from '../model.ts';
import { Problems } from './SettingsBody.tsx';
import type { StepDetailsProps } from './types.ts';

export function EdgeDetails({ p, index }: { p: StepDetailsProps; index: number }) {
  const { def, readOnly } = p;
  const e = def.edges[index];
  const from = def.nodes.find((n) => n.id === e.from);
  const needsWhen = from?.type === 'flow.router' && e.fromPort !== 'default';
  const refs = refsOf(upstreamValues(def, e.from), Object.keys((def.inputs.properties ?? {}) as Record<string, unknown>));
  return (
    <Panel label="Connection" title="Connection" className="space-y-3 p-4">
      <p className="text-body">From <strong>{e.from}</strong> ({e.fromPort}) to <strong>{e.to}</strong>.</p>
      {needsWhen && (
        <div className="space-y-1">
          <div className="text-label font-medium text-faint">Take this branch when</div>
          <ExpressionField key={`${index}`} field="when" src={e.when?.src ?? ''} refs={refs} readOnly={readOnly} onChange={(src) => p.onWhen(index, src)} />
        </div>
      )}
      <Problems list={p.issues.filter((i) => i.edgeIndex === index)} />
      {!readOnly && <Button tone="danger" icon={Unlink} onClick={() => p.onRemoveEdge(index)}>Remove connection</Button>}
    </Panel>
  );
}
