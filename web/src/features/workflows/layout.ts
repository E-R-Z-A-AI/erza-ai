import dagre from '@dagrejs/dagre';
import type { CanvasLayout, NodeInfo, WorkflowDefinition } from '../../../../contracts/workflows.ts';
import { portsOf, type Position } from './model.ts';

export interface Spacing { nodeGap: number; rankGap: number; width: number; agentWidth?: number; labelWidth: number; grid: number }

const HEAD_PX = 64;
const PORT_ROW_PX = 24;
const LABEL_HEIGHT_PX = 22;
const AGENT_CHIPS_PX = 150;

// Steps with no position, or all piled on one spot (a layout written by hand), have none worth keeping.
export const hasMissing = (def: WorkflowDefinition, saved: CanvasLayout['nodes']): boolean => def.nodes.some((n) => !saved[n.id]) || (def.nodes.length > 1 && new Set(def.nodes.map((n) => `${saved[n.id]?.x},${saved[n.id]?.y}`)).size === 1);

export const nodeHeight = (rows: number, agent = false): number => HEAD_PX + (rows > 0 ? rows * PORT_ROW_PX + 8 : 0) + (agent ? AGENT_CHIPS_PX : 0);

// Left to right, branches spread vertically, room left on each connection for its condition label.
export function tidy(def: WorkflowDefinition, space: Spacing, infos?: Map<string, NodeInfo>): Record<string, Position> {
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: 'LR', nodesep: space.nodeGap, ranksep: space.rankGap, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of def.nodes) {
    const ports = portsOf(n, infos?.get(n.type));
    const agent = n.type === 'agent.loop';
    g.setNode(n.id, { width: agent ? (space.agentWidth ?? space.width) : space.width, height: nodeHeight(Math.max(ports.in.length, ports.out.length), agent) });
  }
  const known = new Set(def.nodes.map((n) => n.id));
  def.edges.forEach((e, i) => { if (known.has(e.from) && known.has(e.to)) g.setEdge(e.from, e.to, e.when ? { width: space.labelWidth, height: LABEL_HEIGHT_PX } : {}, String(i)); });
  dagre.layout(g);
  const grid = space.grid;
  const snap = (v: number) => Math.round(v / grid) * grid;
  const at = def.nodes.map((n) => { const p = g.node(n.id); return { id: n.id, x: p.x - p.width / 2, y: p.y - p.height / 2 }; });
  const left = Math.min(...at.map((p) => p.x));
  const top = Math.min(...at.map((p) => p.y));
  return Object.fromEntries(at.map((p) => [p.id, { x: snap(p.x - left), y: snap(p.y - top) }]));
}
