import type { HarnessSpec, HarnessWorkspace } from '../../../../contracts/api.ts';
import { Bay, Bidi, Facts, Field, StateCell, Strip } from '../../shared/ui.tsx';
import { builtWords } from './built.ts';
import { specLook, specStatusDetail } from './looks.ts';
import { DocLink, emptyOnly, Links, RecordPanel, SessionButton, Split, Technical, TaskLink, type Desk } from './parts.tsx';
import { missingIndexRows, SpecIndexFix } from './SpecIndexFix.tsx';
import { SpecLinks, SpecTrace } from './SpecTrace.tsx';

// The number, file and status already head the record.
const OWN_KEYS = new Set(['#', 'file', 'spec', 'status']);
const rowFacts = (rows: (Record<string, string> | null)[]): [string, string][] => {
  const seen = new Map<string, string>();
  for (const row of rows) for (const [k, v] of Object.entries(row ?? {})) if (!OWN_KEYS.has(k.toLowerCase()) && v && !seen.has(k)) seen.set(k, v);
  return [...seen];
};

const SPEC_COLUMNS = [{ label: 'Spec', className: 'flex-1' }, { label: 'Built', className: 'sm:w-48' }, { label: 'Tasks', className: 'sm:w-20' }];

export function SpecsTab({ ws, desk, selected, onSelect, onChanged }: { ws: HarnessWorkspace; desk: Desk; selected: string | null; onSelect: (path: string | null) => void; onChanged: () => void | Promise<void> }) {
  const open = ws.specs.find((s) => s.path === selected) ?? null;
  const titleOf = (path: string) => ws.decisions.find((d) => d.path === path)?.title ?? path;
  return (
    <div className="space-y-3">
    <SpecIndexFix projectId={desk.projectId} missing={missingIndexRows(ws.specs)} onDone={onChanged} />
    <Split
      list={(
        <Bay title="By number" count={emptyOnly(ws.specs.length)} columns={open ? undefined : SPEC_COLUMNS} empty="No numbered spec yet. A spec turns a capability's what and why into an exact contract and acceptance criteria.">
          {ws.specs.map((s) => (
            <Strip key={s.path} selected={s.path === selected} onSelect={() => onSelect(s.path === selected ? null : s.path)} label={`Spec ${s.number} ${s.title}`} state={<StateCell look={specLook(s.listed, s.ownStatus)} size="sm" />}>
              <div className="flex min-w-0 flex-1 items-baseline gap-3 px-3 py-1.5">
                <span className="shrink-0 font-mono text-note font-semibold text-faint">{s.number || '—'}</span>
                <Bidi className="line-clamp-2 min-w-0 text-item break-words">{s.title}</Bidi>
              </div>
              {!open && <Field label="Built" wrap className="sm:w-48 sm:shrink-0" title={builtWords(s)?.text}><Bidi>{builtWords(s)?.text ?? specStatusDetail(s.listed, s.ownStatus) ?? '—'}</Bidi></Field>}
              {!open && <Field label="Tasks" className="sm:w-20 sm:shrink-0">{s.tasks.length}</Field>}
            </Strip>
          ))}
        </Bay>
      )}
      detail={open && <SpecRecord spec={open} ws={ws} desk={desk} decisionTitle={titleOf} onClose={() => onSelect(null)} />}
    />
    </div>
  );
}

function SpecRecord({ spec, ws, desk, decisionTitle, onClose }: { spec: HarnessSpec; ws: HarnessWorkspace; desk: Desk; decisionTitle: (path: string) => string; onClose: () => void }) {
  const facts = rowFacts([spec.listed, spec.indexed]);
  return (
    <RecordPanel label={`Spec ${spec.number}`} path={spec.path} title={spec.title} projectId={desk.projectId} onClose={onClose} stamps={<StateCell look={specLook(spec.listed, spec.ownStatus)} size="sm" />}>
      <SpecTrace spec={spec} ws={ws} desk={desk} />
      <div className="flex flex-wrap gap-2">
        <SessionButton desk={desk} draft={`Break spec ${spec.number} (${spec.path}) into kit tasks. Follow .agents/tasks/README.md: one scope for this spec, one task per buildable unit, each with its CONTRACT.md (goal, out of scope, acceptance) and contract.json (writes, accept commands), \`reads_first\` naming this spec, and \`needs\` between tasks where one depends on another. Run the kit's tasks check, then stop for my review before building anything.`}>Break into tasks</SessionButton>
        <SessionButton desk={desk} draft={`Review spec ${spec.number} (${spec.path}) against the code: list where the implementation departs from its contract or acceptance criteria, and what is missing.`}>Review in a chat</SessionButton>
      </div>
      <Technical>
        <SpecLinks spec={spec} ws={ws} desk={desk} />
        {facts.length > 0 && <Facts rows={facts.map(([k, v]) => [k, <Bidi key={k}>{v}</Bidi>])} />}
        <Links title="Tasks that read it" empty="No task contract names this spec in reads_first, needs or its text.">
          {spec.tasks.map((id) => <TaskLink key={id} id={id} desk={desk} />)}
        </Links>
        <Links title="Decisions on it" empty="No decision record lists this spec's number.">
          {spec.decisions.map((p) => <DocLink key={p} path={p} label={decisionTitle(p)} onOpen={() => desk.jump('decisions', p)} />)}
        </Links>
      </Technical>
    </RecordPanel>
  );
}
