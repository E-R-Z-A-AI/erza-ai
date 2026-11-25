import { useState } from 'react';
import { TASK_KINDS, type RoutingDecideResponse, type RoutingDecision, type TaskKind } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice, Panel } from '../../shared/ui.tsx';
import { PickLine } from './PickLine.tsx';

const SELECT = 'rounded-md border border-rule bg-bubble px-2 py-1 text-body text-ink';

export function TestRequest({ projectId }: { projectId: string }) {
  const [text, setText] = useState('');
  const [kind, setKind] = useState<TaskKind | ''>('');
  const [attended, setAttended] = useState(true);
  const [decision, setDecision] = useState<RoutingDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setError(null);
    try { setDecision((await api<RoutingDecideResponse>('/api/routing/decide', { method: 'POST', body: { projectId, text, attended, ...(kind ? { kind } : {}) } })).decision); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Panel label="Test a request" title="Test a request">
      <div className="space-y-2 px-4 py-3">
        <textarea aria-label="Request to test" value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Type a request. Nothing starts." className="w-full rounded-md border border-rule bg-bubble p-2 text-body text-ink" />
        <div className="flex flex-wrap items-center gap-3 text-body">
          <label className="flex items-center gap-1.5 text-muted">Kind
            <select aria-label="Kind of work" value={kind} onChange={(e) => setKind(e.target.value as TaskKind | '')} className={SELECT}>
              <option value="">read it</option>
              {TASK_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-muted"><input type="checkbox" checked={attended} onChange={(e) => setAttended(e.target.checked)} />Someone is watching</label>
          <Button onClick={() => void run()} disabled={!text.trim()}>Test</Button>
        </div>
        {error && <Notice tone="bad" title="No decision">{error}</Notice>}
        {decision && <p role="status" className="text-meta text-muted"><PickLine decision={decision} /></p>}
      </div>
    </Panel>
  );
}
