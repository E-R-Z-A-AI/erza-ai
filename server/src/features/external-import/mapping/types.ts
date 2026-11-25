import type { Expression, JsonSchema, WorkflowNode } from '../../../../../contracts/workflows.ts';
import type { Translated } from '../expression/translate.ts';
import type { AiConnection } from '../source/graph.ts';
import type { ExternalNode } from '../source/schema.ts';

// 'many': the step leaves a list in state, where the other tool would hand on several items.
export type Produces = 'one' | 'many' | 'none';

// How a later step reads what this one produced: under inputs or the step's own state key, with an optional sub-path and renamed first fields.
export interface DataShape { root: 'inputs' | 'state'; result?: string; alias?: Readonly<Record<string, string>> }

export interface Port { port: string; when?: string }

export interface Translation {
  // null: the step only passes its item on, so it becomes no ERZA step and its links join up.
  node: Omit<WorkflowNode, 'id'> | null;
  // External output index -> ERZA out port; every index not listed leaves by the step's first port.
  ports?: Readonly<Record<number, Port>>;
  changed?: boolean;
  notes?: string[];
  checklist?: string[];
  // Sub-steps this step took in as slots, such as its model and tools.
  uses?: string[];
  // Fields a form trigger adds to the workflow's inputs.
  inputs?: JsonSchema;
}

export type Credential = { kind: 'connection'; service: string } | { kind: 'profile' } | { kind: 'secret'; name: string } | { kind: 'unknown'; type: string };

export interface TranslateContext {
  id: string;
  key: string;
  name: string;
  // A CEL expression for an external value; what cannot be translated becomes a marked place with a note.
  cel(raw: unknown, at: string): string;
  expression(raw: unknown, at: string): Expression;
  // Text for a field that renders {{ }}.
  text(raw: unknown, at: string): string;
  value(raw: unknown): Translated;
  // A marked place the person must fill, with the reason in the report.
  todo(reason: string): string;
  // The CEL path of the item this step received; throws NotMapped when it is unclear.
  input(): string;
  credential(type: string): Credential;
  sub(kind: AiConnection): ExternalNode[];
  has(erzaType: string): boolean;
  actions(service: string): readonly string[] | null;
  codeLevel: number;
  // Where a code step finds the item it received and each step's item, as keys under its inputs object; null when unclear.
  inputPath: readonly string[] | null;
  paths: ReadonlyMap<string, readonly string[]>;
  // The state key of the last step that answers, for a chat trigger's reply.
  answerKey: string | null;
}

export interface NodeMapping {
  // 'base.httpRequest' or 'ai.agent': the family and the type without its package.
  sourceType: string;
  // The main ERZA type, or null when the step is always a marked place; limits[0] then says why.
  erza: string | null;
  // Every ERZA type the translation may emit; when one is missing in this build the step becomes a marked place.
  requires: readonly string[];
  produces: Produces;
  // 'passes': the step hands on the item it received, as a condition does.
  data: DataShape | 'passes';
  // The step reads a whole list itself, so it needs no note after a list.
  lists?: true;
  translate?(node: ExternalNode, cx: TranslateContext): Translation;
  limits: readonly string[];
}

// Thrown by a translator when this node, as configured, has no counterpart; the node becomes a marked place with the reason.
export class NotMapped extends Error {}

export const param = (p: Record<string, unknown>, path: string): unknown => {
  for (const one of path.split('|')) {
    let v: unknown = p;
    for (const k of one.split('.')) v = v && typeof v === 'object' && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined;
    // A resource picker stores { __rl, value, mode }; only the value is meant.
    if (v && typeof v === 'object' && Object.hasOwn(v, '__rl')) v = (v as { value?: unknown }).value;
    if (v !== undefined && v !== '') return v;
  }
  return undefined;
};

export const listOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)) : []);
