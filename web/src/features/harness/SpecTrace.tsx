import type { HarnessSpec, HarnessWorkspace } from '../../../../contracts/api.ts';
import { Bidi, When } from '../../shared/ui.tsx';
import { builtWords, indexWords } from './built.ts';
import { column } from './looks.ts';
import { DocLink, Links, TaskLink, type Desk } from './parts.tsx';

const specTitle = (ws: HarnessWorkspace) => (path: string) => { const s = ws.specs.find((x) => x.path === path); return s ? `${s.number} ${s.title}` : path; };

// What the tasks say about a spec, beside what its index row says.
export function SpecTrace({ spec, ws, desk }: { spec: HarnessSpec; ws: HarnessWorkspace; desk: Desk }) {
  const indexCell = column(spec.indexed, 'Built');
  const built = builtWords(spec);
  const differs = built?.from === 'tasks' && indexCell !== '' && !indexWords(indexCell).toLowerCase().startsWith(built.text.toLowerCase().split(' ')[0]);
  const uncovered = spec.criteria.filter((c) => !c.tasks.length);
  const cycle = ws.cycles.find((c) => c.includes(spec.path));
  const titleOf = specTitle(ws);
  return (
    <>
      <div className="text-body">
        <span className="text-muted">Built: </span>
        <span className="font-medium text-ink"><Bidi>{built?.text ?? 'No task reads it, and the index row has no Built entry'}</Bidi></span>
        {built && <span className="text-muted"> · from {built.from === 'tasks' ? 'its tasks' : 'SPEC-INDEX.md'}</span>}
        {built?.from === 'tasks' && indexCell && <span className="text-muted"> · in the index: <Bidi>{indexCell}</Bidi></span>}
        {differs && <p className="text-warn">The index and the tasks disagree; one of them needs updating.</p>}
      </div>
      {cycle && <p className="text-body text-warn">Its dependencies go round in a circle: {cycle.map(titleOf).join(' → ')}.</p>}
      <div>
        <h3 className="mb-1.5 text-meta font-semibold text-muted">What done means · acceptance criteria{uncovered.length ? ` · ${uncovered.length} with no task` : ''}</h3>
        {spec.criteria.length ? (
          <ul className="space-y-2">
            {spec.criteria.map((c) => (
              <li key={c.id} aria-label={`Criterion ${c.id}`}>
                <div><span className="font-mono text-note font-semibold">{c.id}</span> <Bidi className="text-body">{c.text}</Bidi></div>
                {c.tasks.length ? <ul className="mt-1 space-y-1 ps-4">{c.tasks.map((id) => <TaskLink key={id} id={id} desk={desk} />)}</ul> : <p className="ps-4 text-meta text-faint">No task covers it. A task covers it by naming specs/{spec.path.split('/').pop()}#{c.id}.</p>}
              </li>
            ))}
          </ul>
        ) : <p className="text-body text-faint">No criteria with an id (- **AC-1** …) under its Acceptance criteria heading.</p>}
      </div>
      {spec.drift.length > 0 && (
        <div>
          <h3 className="mb-1.5 text-meta font-semibold text-muted">Changed after its tasks were done</h3>
          <ul className="space-y-1">
            {spec.drift.flatMap((d) => [
              <TaskLink key={d.task} id={d.task} desk={desk} />,
              <li key={`${d.task}-when`} className="ps-4 text-meta text-muted">Done <When at={d.doneAt} />; the spec changed <When at={d.specModified} />.</li>,
            ])}
          </ul>
        </div>
      )}
    </>
  );
}

export function SpecLinks({ spec, ws, desk }: { spec: HarnessSpec; ws: HarnessWorkspace; desk: Desk }) {
  const titleOf = specTitle(ws);
  return (
    <>
      <Links title="Depends on" empty="Its Depends on line names no spec.">
        {spec.dependsOn.map((p) => <DocLink key={p} path={p} label={titleOf(p)} onOpen={() => desk.jump('specs', p)} />)}
      </Links>
      <Links title="Needed by" empty="No spec names this one in its Depends on line.">
        {spec.dependedBy.map((p) => <DocLink key={p} path={p} label={titleOf(p)} onOpen={() => desk.jump('specs', p)} />)}
      </Links>
    </>
  );
}
