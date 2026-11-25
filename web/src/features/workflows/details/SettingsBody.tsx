import { Trash2, Unlink } from 'lucide-react';
import { useRef, useState } from 'react';
import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import { TONE_TEXT } from '../../../shared/status.ts';
import { Button, INPUT, Notice, cx } from '../../../shared/ui.tsx';
import { portsOf, stepName } from '../model.ts';
import { SchemaForm } from '../SchemaForm.tsx';
import { CUSTOM_FORMS } from './customForms.tsx';
import { ResumeAddress, StepFailure } from './dynamic/StepFailure.tsx';
import { StepDoneWhen } from './StepDoneWhen.tsx';
import { StepExpects } from './StepExpects.tsx';
import { byField } from './issues.tsx';
import type { StepDetailsProps } from './types.ts';
import type { PickValue, RunData } from './valuePicker.ts';

export const Problems = ({ list }: { list: StepDetailsProps['issues'] }) => (list.length ? (
  <ul aria-label="Problems with this step" className="space-y-1">
    {list.map((i, n) => <li key={n} className={cx('text-body', TONE_TEXT[i.level === 'error' ? 'bad' : 'warn'])}>{i.message}</li>)}
  </ul>
) : null);

// need: the server's reason this webhook cannot start runs, which replaces the general hint so it is said once.
function WebhookOptIn({ projectId, need }: { projectId: string | undefined; need: string | null }) {
  const settings = projectId && <a className="underline" href={`#/project-settings/${encodeURIComponent(projectId)}`}>this workflow's project settings</a>;
  return (
    <p data-hint="webhook-opt-in" className={cx('text-note', need ? TONE_TEXT.bad : 'text-muted')}>
      {need ? <>{need}{settings && <> Open {settings}.</>}</>
        : settings ? <>A webhook starts runs only in a project that turned webhooks on. Check it in {settings}, under Triggers.</>
        : <>A webhook starts runs only in a project that turned webhooks on, and this workflow has no project. Choose one under “Runs in project” in the workflow settings, shown when no step is selected, then turn webhooks on in that project's settings, under Triggers.</>}
    </p>
  );
}

// Steps of these kinds write no files in the project, so a file expectation has nothing to check.
const NO_FILES = new Set(['model', 'human', 'flow']);
const SELECT = 'h-9 w-full rounded-box border border-field bg-paper px-2.5 text-body text-ink';

// The step's own settings: its name, what is wrong with it, one control per field of its schema, and where it leads next.
export function SettingsBody({ p, node: n, picks, runData }: { p: StepDetailsProps; node: WorkflowNode; picks: PickValue[]; runData: RunData | null }) {
  const { def, infos, readOnly } = p;
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const info = infos.get(n.type);
  const ports = portsOf(n, info);
  const targets = def.nodes.filter((t) => t.id !== n.id && (portsOf(t, infos.get(t.type)).in.length > 0));
  const { fields, rest: all } = byField(p.issues, n.id);
  const optIn = n.id === def.entry && n.type === 'trigger.webhook';
  const need = optIn ? all.find((i) => i.pointer === `/nodes/${def.nodes.indexOf(n)}/config`) ?? null : null;
  const rest = all.filter((i) => i !== need);
  const config = n.config && typeof n.config === 'object' ? n.config as Record<string, unknown> : {};
  const CustomForm = CUSTOM_FORMS[n.type];
  const offer = p.offer?.node === n.id ? p.offer : null;
  const done = useRef<string | null>(null);
  const rename = (text: string) => {
    const next = text.trim();
    if (next === done.current) { setRenaming(null); return; }
    const reason = p.onRename(n.id, text);
    if (reason === null) done.current = next;
    setNote(reason);
    setRenaming(null);
  };
  return (
    <div className="space-y-4">
      {!readOnly && (
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Name
          <input className={INPUT} data-field="name" value={renaming?.id === n.id ? renaming.text : n.id} onFocus={() => { done.current = null; }} onChange={(e) => setRenaming({ id: n.id, text: e.target.value })}
            onBlur={() => renaming && rename(renaming.text)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); rename(renaming?.text ?? n.id); } }} />
        </label>
      )}
      {note && <Notice tone="warn" title="Not renamed">{note}</Notice>}
      {n.id === def.entry && n.type.startsWith('trigger.') && (
        <label className="flex flex-col gap-1 text-label font-medium text-faint">How it starts
          <select className={SELECT} data-field="start-type" value={n.type} disabled={readOnly} onChange={(e) => p.onStart(e.target.value)}>
            {[...infos.values()].filter((i) => i.category === 'trigger').map((i) => <option key={i.type} value={i.type}>{stepName(i.type)}</option>)}
          </select>
        </label>
      )}
      {optIn && <WebhookOptIn projectId={def.settings?.projectId} need={need?.message ?? null} />}
      {offer && (
        <Notice tone="neutral" title={`Rename the saved answer too?`} action={<div className="flex gap-1"><Button tone="primary" onClick={() => { p.onRenameKey(offer.node, offer.from, offer.to); p.onOffer(null); }}>Rename it</Button><Button tone="quiet" onClick={() => p.onOffer(null)}>Keep it</Button></div>}>
          It is called “{offer.from}”. Steps that read it will follow it to “{offer.to}”.
        </Notice>
      )}
      <Problems list={rest} />
      {info && CustomForm && <CustomForm node={n.id} config={config} onChange={(next) => p.onConfig(n.id, next)} picks={picks} run={runData} issues={p.issues} workflowId={p.workflowId} tab={p.agentTab} onTab={p.onAgentTab} ctx={{ picks, run: runData, personas: p.personas, profiles: p.profiles, tools: p.tools, readOnly }} />}
      {info && !CustomForm && Object.keys((info.config.properties ?? {}) as object).length > 0 && (
        <SchemaForm key={n.id} nodeId={n.id} type={n.type} schema={info.config} value={config} issues={fields} onChange={(next) => p.onConfig(n.id, next)}
          ctx={{ picks, run: runData, personas: p.personas, profiles: p.profiles, tools: p.tools, readOnly, ...(p.onConnectApp ? { connectApp: p.onConnectApp } : {}) }} />
      )}
      {n.type === 'flow.wait_event' && <ResumeAddress keyName={config.urlOutput} run={runData} node={n.id} />}
      {n.type.startsWith('agent.') && (
        <section aria-label="Done when" className="border-t border-rule pt-4">
          <StepDoneWhen id={n.id} value={n.doneWhen} readOnly={readOnly} issues={p.issues.filter((i) => i.pointer.startsWith(`/nodes/${def.nodes.indexOf(n)}/doneWhen`))} onChange={(v) => p.onDoneWhen(n.id, v)} />
        </section>
      )}
      {!n.type.startsWith('trigger.') && n.type !== 'flow.end' && (
        <section aria-label="Expects" className="border-t border-rule pt-4">
          <StepExpects files={!NO_FILES.has(info?.category ?? '') || !!n.expects?.files?.length} id={n.id} value={n.expects} readOnly={readOnly} issues={p.issues.filter((i) => i.pointer.startsWith(`/nodes/${def.nodes.indexOf(n)}/expects`))} onChange={(v) => p.onExpects(n.id, v)} />
        </section>
      )}
      {!n.type.startsWith('trigger.') && n.type !== 'flow.end' && (
        <section aria-label="When it fails" className="border-t border-rule pt-4">
          <StepFailure id={n.id} value={n.onError} readOnly={readOnly} onChange={(v) => p.onError(n.id, v)} />
        </section>
      )}
      <section aria-label="Connections" className="space-y-2 border-t border-rule pt-4">
        <h3 className="text-label font-medium text-faint">Where it goes next</h3>
        {ports.out.length === 0 && <p className="text-note text-muted">This step ends the run.</p>}
        {ports.out.map((port) => {
          const edges = def.edges.map((e, i) => ({ e, i })).filter((x) => x.e.from === n.id && x.e.fromPort === port);
          return (
            <div key={port} className="space-y-1">
              <div className="text-note font-medium text-muted">{port === 'next' ? 'Then' : port}</div>
              {edges.map(({ e, i }) => (
                <div key={i} className="flex items-center justify-between gap-2 text-body">
                  <span className="min-w-0 truncate">to {e.to}</span>
                  {!readOnly && <Button tone="quiet" icon={Unlink} aria-label={`Remove connection from ${n.id} ${port} to ${e.to}`} onClick={() => p.onRemoveEdge(i)}>Remove</Button>}
                </div>
              ))}
              {!readOnly && (
                <select aria-label={`Connect ${port} of ${n.id} to`} className={SELECT} value=""
                  onChange={(e) => { const t = def.nodes.find((x) => x.id === e.target.value); if (t) setNote(p.onConnect(n.id, port, t.id, portsOf(t, infos.get(t.type)).in[0])); }}>
                  <option value="">Connect to…</option>
                  {targets.map((t) => <option key={t.id} value={t.id}>{t.id}</option>)}
                </select>
              )}
            </div>
          );
        })}
      </section>
      {!readOnly && (
        <div className="border-t border-rule pt-4"><Button tone="danger" icon={Trash2} onClick={() => p.onRemoveNode(n.id)}>Delete this step</Button></div>
      )}
    </div>
  );
}
