import { nodeCatalogue } from './catalogue.ts';

const SHAPE = `A definition is JSON: { "schemaVersion": 1, "inputs": {"type":"object","properties":{}}, "outputs": {"type":"object","properties":{}}, "state": { "<key>": {"schema": {}, "reducer": "last"} }, "entry": "<id of a trigger node>", "nodes": [ {"id","type","config"} ], "edges": [ {"from","fromPort","to","toPort"} ] }.`;

const RULES = [
  'The entry is a trigger node; every path ends at a flow.end node.',
  'Every state key a step writes is declared in "state", and every declared key is written by some step.',
  'Edges connect an out port of one node to an in port of another, using exactly the port names listed.',
  'A flow.router case needs an edge with a "when" condition and the router needs a "default" edge.',
  'Expressions are { "lang": "cel", "src": "..." } and read only state.<key> and inputs.<name>.',
  'Never invent ids or secrets. Where the person must choose a model profile, write the text {{profile}} as the profileId. Where a service connection is needed, write {{connection:<Service>}} as the connection. Name a secret as {{secret.NAME}} and never write its value.',
  'Do not write a layout. Use short lowercase node ids.',
  'Keep it as small as the request allows.',
];

export function draftSystem(depth: number): string {
  return [
    'You design workflows for ERZA. Reply with one JSON object { "explanation": "two or three plain sentences on what the workflow does and what the person must still choose", "definition": <the workflow definition> } and nothing else.',
    SHAPE, 'Rules:', ...RULES.map((r) => `- ${r}`), 'Step types:', nodeCatalogue(depth),
  ].join('\n');
}

export const draftUser = (request: string) => `Build this workflow:\n${request}`;
export const fixUser = (problems: string[]) => `The definition has these problems:\n${problems.map((p) => `- ${p}`).join('\n')}\nEach problem ends with the JSON pointer of the field to fix. A field that expects a string must hold plain text, never an object or an array.
Return the whole corrected JSON object, with the same shape.`;
