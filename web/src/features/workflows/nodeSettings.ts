import type { WorkflowNode } from '../../../../contracts/workflows.ts';
import type { Doc } from './model.ts';

export function setOnError(doc: Doc, id: string, onError: WorkflowNode['onError']): Doc {
  return { ...doc, def: { ...doc.def, nodes: doc.def.nodes.map((n) => {
    if (n.id !== id) return n;
    const { onError: _was, ...rest } = n;
    return onError === undefined || onError === 'fail' ? rest : { ...rest, onError };
  }) } };
}

export function setExpects(doc: Doc, id: string, expects: WorkflowNode['expects']): Doc {
  return { ...doc, def: { ...doc.def, nodes: doc.def.nodes.map((n) => {
    if (n.id !== id) return n;
    const { expects: _was, ...rest } = n;
    return expects ? { ...rest, expects } : rest;
  }) } };
}

export function setDoneWhen(doc: Doc, id: string, doneWhen: string | undefined): Doc {
  return { ...doc, def: { ...doc.def, nodes: doc.def.nodes.map((n) => {
    if (n.id !== id) return n;
    const { doneWhen: _was, ...rest } = n;
    return doneWhen?.trim() ? { ...rest, doneWhen: doneWhen.trim() } : rest;
  }) } };
}

export type WorkflowSettingsPatch = { errorWorkflowId?: string | undefined; projectId?: string | undefined };

export function setWorkflowSettings(doc: Doc, patch: WorkflowSettingsPatch): Doc {
  const { settings: was, ...rest } = doc.def;
  const settings = Object.fromEntries(Object.entries({ ...was, ...patch }).filter(([, v]) => v !== undefined));
  return { ...doc, def: Object.keys(settings).length ? { ...rest, settings } : rest };
}
