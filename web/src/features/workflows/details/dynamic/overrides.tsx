import type { ReactNode } from 'react';
import type { JsonSchema } from '../../../../../../contracts/workflows.ts';
import type { FormContext } from '../../SchemaForm.tsx';
import { ValueField } from '../ValueField.tsx';
import type { PickValue } from '../valuePicker.ts';
import { FormatField, SourcesField } from './answerFields.tsx';
import { CasesField, DurationField, KindsField, MappingField, ProjectSelect, SetsField, WorkflowSelect } from './fields.tsx';
import { serviceField } from './serviceFields.tsx';
import { MembersField } from './MembersField.tsx';
import { EXPRESSION_ONLY, labelFor } from './wording.ts';

export interface OverrideProps { id: string; k: string; type: string; schema: JsonSchema; value: unknown; set: (v: unknown) => void; ctx: FormContext; config: Record<string, unknown>; patch: (p: Record<string, unknown>) => void }

const MAP_PICKS: PickValue[] = [
  { ref: 'item', name: 'item', kind: 'state', type: 'json', from: 'the list', sample: undefined },
  { ref: 'index', name: 'index', kind: 'state', type: 'number', from: 'the list', sample: undefined },
];

// The fields of the dynamic steps that need more than the generic control; null means the generic one is right.
export function override(props: OverrideProps): ReactNode | null {
  const service = serviceField(props);
  if (service !== null) return service;
  const { id, k, type, schema, value, set, ctx } = props;
  const either = Array.isArray(schema.anyOf);
  const label = labelFor(type, k);
  if (type === 'data.set' && k === 'sets') {
    return <SetsField id={id} config={props.config} max={typeof schema.maxItems === 'number' ? schema.maxItems : Infinity} picks={ctx.picks} run={ctx.run} readOnly={ctx.readOnly}
      onChange={(sets) => props.patch({ sets, key: undefined, value: undefined })} />;
  }
  if ((type === 'flow.ai_router' || type === 'agent.persona' || type === 'agent.dispatch') && k === 'cases') return <CasesField id={id} value={value} onChange={set} readOnly={ctx.readOnly} optional={type !== 'flow.ai_router'} />;
  if (type === 'agent.dispatch' && k === 'members') return <MembersField id={id} value={value} onChange={set} ctx={ctx} />;
  if ((type === 'flow.map' && k === 'input') || (type === 'flow.subworkflow' && k === 'inputs')) {
    return <MappingField id={id} label={label} value={value} onChange={set} picks={ctx.picks} run={ctx.run} readOnly={ctx.readOnly} extra={type === 'flow.map' ? MAP_PICKS : []} />;
  }
  if (type === 'knowledge.answer' && k === 'sources') return <SourcesField {...props} />;
  if (type === 'knowledge.answer' && k === 'format') return <FormatField {...props} />;
  if (k === 'workflowId') {
    const pick = (v: string, change: (x: string) => void) => <WorkflowSelect id={id} value={v} onChange={change} readOnly={ctx.readOnly} />;
    return either
      ? <ValueField id={id} field={k} label={label} stored="either" value={value} onChange={set} picks={ctx.picks} run={ctx.run} readOnly={ctx.readOnly} fixed={pick} />
      : pick(typeof value === 'string' ? value : '', set);
  }
  if (k === 'duration' || k === 'timeout') return <DurationField id={id} value={value} onChange={set} readOnly={ctx.readOnly} optional={k === 'timeout'} />;
  if (type === 'trigger.inbox' && k === 'kinds') return <KindsField id={id} value={value} onChange={set} readOnly={ctx.readOnly} />;
  if (type === 'trigger.file' && k === 'projectId') return <ProjectSelect id={id} value={value} onChange={set} readOnly={ctx.readOnly} />;
  if (EXPRESSION_ONLY.has(`${type}.${k}`)) {
    return <ValueField id={id} field={k} label={label} stored="expression" expressionOnly value={value} onChange={set} picks={ctx.picks} run={ctx.run} readOnly={ctx.readOnly} />;
  }
  return null;
}
