import { withNodes, type Doc, type Position } from './model.ts';

const STEM = /\d+$/;

// Copies of the given steps with fresh names, offset on the canvas, keeping the connections between them. A start step is never copied.
export function duplicateNodes(doc: Doc, ids: string[], offset: Position): { doc: Doc; ids: string[] } {
  const nodes = [...doc.def.nodes];
  const made = new Map<string, string>();
  let positions = doc.layout.nodes;
  for (const id of ids) {
    const from = doc.def.nodes.find((n) => n.id === id);
    if (!from || from.type.startsWith('trigger.')) continue;
    const stem = from.id.replace(STEM, '');
    let i = 2;
    while (nodes.some((n) => n.id === `${stem}${i}`)) i++;
    const next = `${stem}${i}`;
    nodes.push({ ...structuredClone(from), id: next });
    made.set(id, next);
    const at = positions[id];
    if (at) positions = { ...positions, [next]: { x: at.x + offset.x, y: at.y + offset.y } };
  }
  const copied = doc.def.edges.filter((e) => made.has(e.from) && made.has(e.to)).map((e) => ({ ...structuredClone(e), from: made.get(e.from)!, to: made.get(e.to)! }));
  const out = withNodes(doc, nodes, [...doc.def.edges, ...copied]);
  return { doc: { ...out, layout: { ...doc.layout, nodes: positions } }, ids: [...made.values()] };
}
