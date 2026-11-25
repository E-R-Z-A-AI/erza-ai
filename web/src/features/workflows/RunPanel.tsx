import { Play, Square } from 'lucide-react';
import { useState } from 'react';
import type { WorkflowDefinition } from '../../../../contracts/workflows.ts';
import { TONE_TEXT, type Tone } from '../../shared/status.ts';
import { Button, INPUT, Notice, Panel, Tabs, cx } from '../../shared/ui.tsx';
import { RunApprovals } from '../approvals/index.ts';
import { RunsList } from './runs/RunsList.tsx';
import { TestsTab } from './tests/TestsTab.tsx';
import type { Tests } from './tests/useTests.ts';
import { RunTrace } from './runs/RunTrace.tsx';
import { RunItems } from './runs/items/RunItems.tsx';
import { Transcript, transcriptOf } from './runs/Transcript.tsx';
import { RUN_DONE, type RunDetail } from './runView.ts';

const TONES: Record<string, Tone> = { finished: 'ok', failed: 'bad', cancelled: 'neutral', waiting: 'warn', running: 'live', pending: 'live' };
const SAY: Record<string, string> = { finished: 'Finished', failed: 'Failed', cancelled: 'Cancelled', waiting: 'Waiting for an approval', running: 'Running', pending: 'Starting' };

export interface RunPanelProps {
  def: WorkflowDefinition;
  publishedNumber: number | null;
  changed: boolean;
  canRun: boolean;
  canChange: boolean;
  tests: Tests;
  workflowId: string;
  detail: RunDetail | null;
  changes: number;
  runId: string | null;
  error: string | null;
  upTo: string | null;
  onUpTo: (id: string | null) => void;
  onStart: (input: Record<string, unknown>) => void;
  onOpen: (id: string | null) => void;
  onCancel: () => void;
  // The step that handed the conversation to staff; its wait sends no interrupt event, so it shows as started and not finished.
  handoffAt?: string | null;
  onHandoff?: (outcome: 'back' | 'timeout') => void;
  onNode?: (id: string) => void;
  onSession?: (id: string) => void;
}

export function RunPanel(p: RunPanelProps) {
  const props = Object.entries((p.def.inputs.properties ?? {}) as Record<string, { type?: string }>);
  const [input, setInput] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<'test' | 'tests' | 'runs' | 'trace'>('test');
  const chat = transcriptOf(p.def, p.detail?.values);
  const live = p.detail && !RUN_DONE.includes(p.detail.status);
  const start = () => p.onStart(Object.fromEntries(props.filter(([k]) => input[k] !== undefined && input[k] !== '').map(([k, s]) => [k, s.type === 'number' || s.type === 'integer' ? Number(input[k]) : input[k]])));
  return (
    <Panel label="Test run" title="Test run" className="space-y-3 p-4">
      <Tabs label="Test or past runs" value={tab} onChange={setTab} tabs={[{ value: 'test', label: 'Test' }, { value: 'tests', label: 'Tests', count: p.tests.cases?.length ?? 0 }, { value: 'runs', label: 'Runs' }, ...(p.runId ? [{ value: 'trace' as const, label: 'Trace' }] : [])]} />
      {tab === 'trace' && p.runId ? <>{p.def.nodes.filter((n) => n.type === 'flow.map').map((n) => <RunItems key={n.id} runId={p.runId!} nodeId={n.id} live={!!live} />)}<RunTrace runId={p.runId} live={!!live} onNode={(id) => p.onNode?.(id)} onSession={(id) => p.onSession?.(id)} /></> : tab === 'tests' ? <TestsTab tests={p.tests} canChange={p.canChange} canRun={p.canRun} last={p.detail && p.detail.status === 'finished' ? { input: p.detail.input, values: p.detail.values } : null} /> : tab === 'runs' ? <RunsList workflowId={p.workflowId} openId={p.runId} changes={p.changes} onOpen={p.onOpen} /> : <>
      {p.publishedNumber === null
        ? <Notice tone="warn" title="Nothing to test yet">A test runs the published version. Publish this workflow first.</Notice>
        : <p className="text-body text-muted">Runs the published version (version {p.publishedNumber}).{p.changed ? ' Your draft has changes that are not published, so they are not in this run.' : ''}</p>}
      {props.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {props.map(([k, s]) => (
            <label key={k} className="flex flex-col gap-1 text-label font-medium text-faint">{k.charAt(0).toUpperCase() + k.slice(1)}
              <input className={INPUT} type={s.type === 'number' || s.type === 'integer' ? 'number' : 'text'} value={input[k] ?? ''} onChange={(e) => setInput({ ...input, [k]: e.target.value })} />
            </label>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="primary" icon={Play} disabled={!p.canRun || p.publishedNumber === null || !!live} onClick={start}>{p.upTo ? `Run up to ${p.upTo}` : 'Run the test'}</Button>
        {p.upTo && <Button tone="quiet" onClick={() => p.onUpTo(null)}>Whole workflow</Button>}
        {live && <Button icon={Square} onClick={p.onCancel}>Stop</Button>}
      </div>
      {p.error && <Notice tone="bad" title="The test run">{p.error}</Notice>}
      {p.detail && (
        <p role="status" className={cx('text-body font-medium', TONE_TEXT[TONES[p.detail.status] ?? 'neutral'])} data-run-status={p.detail.status}>
          {p.detail.status === 'waiting' && p.handoffAt ? 'Handed to staff' : p.detail.status === 'waiting' && chat.length ? 'Waiting for the next message' : (SAY[p.detail.status] ?? p.detail.status)}{p.detail.failure ? `: ${p.detail.failure}` : ''}
        </p>
      )}
      {chat.length > 0 && <Transcript messages={chat} />}
      {p.detail?.status === 'waiting' && p.handoffAt && (
        <div className="space-y-2" data-handoff={p.handoffAt}>
          <p className="text-note text-muted">At the client, staff answer from their Telegram group. Here, choose how the handoff ends.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => p.onHandoff?.('back')}>Staff ends</Button>
            <Button tone="quiet" onClick={() => p.onHandoff?.('timeout')}>Nobody answers</Button>
          </div>
        </div>
      )}
      {p.detail?.status === 'waiting' && !p.handoffAt && chat.length > 0 && <p className="text-note text-muted">Reply from Ask ERZA on Home: choose this workflow under Send to a workflow.</p>}
      {p.detail && !chat.length && p.runId && <RunApprovals runId={p.runId} tick={p.detail} />}
      </>}
    </Panel>
  );
}
