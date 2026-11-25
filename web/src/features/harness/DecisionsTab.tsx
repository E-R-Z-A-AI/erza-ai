import type { HarnessDecision, HarnessWorkspace } from '../../../../contracts/api.ts';
import { Bay, Bidi, StateCell, Strip, When } from '../../shared/ui.tsx';
import { column, decisionLook } from './looks.ts';
import { DocLink, emptyOnly, Links, Plain, RecordPanel, SessionButton, Split, Technical, TaskLink, type Desk } from './parts.tsx';

const statusOf = (d: HarnessDecision) => d.facts.Status ?? column(d.listed, 'Status');

export function DecisionsTab({ ws, desk, selected, onSelect }: { ws: HarnessWorkspace; desk: Desk; selected: string | null; onSelect: (path: string | null) => void }) {
  const open = ws.decisions.find((d) => d.path === selected) ?? null;
  const specTitle = (path: string) => { const s = ws.specs.find((x) => x.path === path); return s ? `${s.number} — ${s.title}` : path; };
  return (
    <Split
      list={(
        <Bay title="Newest first" count={emptyOnly(ws.decisions.length)} empty="No decision record yet. A settled ruling gets one, with the condition that would reopen it.">
          {ws.decisions.map((d) => (
            <Strip key={d.path} selected={d.path === selected} onSelect={() => onSelect(d.path === selected ? null : d.path)} label={d.title} state={<StateCell look={decisionLook(statusOf(d))} size="sm" />}>
              <div className="min-w-0 flex-1 px-3 py-1.5">
                <Bidi as="div" line className="text-item break-words">{d.title}</Bidi>
                <div className="mt-0.5 text-meta text-faint tabular-nums">Decided {d.facts.Decided ? <When at={d.facts.Decided} /> : 'on no stated date'}</div>
                {d.standing && !open && <Bidi className="mt-0.5 line-clamp-2 text-note break-words text-muted">{d.standing}</Bidi>}
              </div>
            </Strip>
          ))}
        </Bay>
      )}
      detail={open && <DecisionRecord decision={open} desk={desk} specTitle={specTitle} onClose={() => onSelect(null)} />}
    />
  );
}

function DecisionRecord({ decision: d, desk, specTitle, onClose }: { decision: HarnessDecision; desk: Desk; specTitle: (path: string) => string; onClose: () => void }) {
  return (
    <RecordPanel label="Decision" path={d.path} title={d.title} projectId={desk.projectId} onClose={onClose} stamps={<StateCell look={decisionLook(statusOf(d))} size="sm" />}>
      <Plain title="What was decided">{d.standing ? <Bidi as="p" className="whitespace-pre-line">{d.standing}</Bidi> : <p className="text-faint">The record states no short ruling; its text is below.</p>}</Plain>
      <Plain title="Where it stands"><p>{/^settled/i.test(statusOf(d)) ? 'Settled: agents follow it until the condition under "What would change this" happens.' : /^open/i.test(statusOf(d)) ? 'Still open: nobody has made the final call.' : `Status: ${statusOf(d) || 'not stated'}.`}</p></Plain>
      <div><SessionButton desk={desk} draft={`Review the decision "${d.title}" (${d.path}): has the trigger under "What would change this" fired? Answer with evidence from the repository; do not edit the record.`}>Review in a chat</SessionButton></div>
      <Technical>
        <Links title="Specs it governs" empty="Its Spec field names no spec in this repository.">
          {d.specs.map((p) => <DocLink key={p} path={p} label={specTitle(p)} onOpen={() => desk.jump('specs', p)} />)}
        </Links>
        <Links title="Tasks that read it" empty="No task contract names this decision.">
          {d.tasks.map((id) => <TaskLink key={id} id={id} desk={desk} />)}
        </Links>
      </Technical>
    </RecordPanel>
  );
}
