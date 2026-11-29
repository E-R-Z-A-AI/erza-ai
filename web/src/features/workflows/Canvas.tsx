import '@xyflow/react/dist/base.css';
import { applyNodeChanges, Background, BackgroundVariant, getNodesBounds, getViewportForBounds, MiniMap, ReactFlow, ReactFlowProvider, useKeyPress, useNodesInitialized, useReactFlow, useStore, type Connection, type EdgeChange, type NodeChange } from '@xyflow/react';
import { Copy, CopyPlus, Pencil, Play, Plus, Power, Settings2, Trash2, Network, MousePointer2, ClipboardPaste } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject, type UIEvent } from 'react';
import type { CanvasNote, NodeInfo, ValidationIssue, WorkflowDefinition } from '../../../../contracts/workflows.ts';
import { settings } from '../../shared/settings.ts';
import { toast } from '../../shared/toast.tsx';
import { cx } from '../../shared/ui.tsx';
import { CanvasControls } from './CanvasControls.tsx';
import { agentChips } from './details/agent/agentChips.ts';
import type { AgentTab } from './details/agent/agentModel.ts';
import { edgeLabel } from './edgeLabel.ts';
import { FlowEdgeLine, type FlowEdgeType } from './FlowEdge.tsx';
import { ContextMenu, type MenuItem } from './menu/ContextMenu.tsx';
import { canSwitchOff, portsOf, type Position } from './model.ts';
import { NoteBox, type NoteNodeType } from './notes/NoteNode.tsx';
import { addNote, dropNotes, isNoteId, NOTE_PREFIX, patchNote } from './notes/notes.ts';
import type { NodeRun } from './runView.ts';
import { needsModel } from './templates/placeholders.ts';
import { Actions, StepNodeBox, type CanvasActions, type StepNodeType } from './StepNode.tsx';

const NODE_TYPES = { step: StepNodeBox, note: NoteBox };
type AppNode = StepNodeType | NoteNodeType;
const EDGE_TYPES = { flow: FlowEdgeLine };
const FIT = { padding: `${settings.builderFitPadPx}px`, maxZoom: 1, minZoom: settings.builderZoomMin } as const;
const GRID: [number, number] = [settings.builderGridPx, settings.builderGridPx];

export interface CanvasProps {
  def: WorkflowDefinition;
  positions: Record<string, Position>;
  infos: Map<string, NodeInfo>;
  issues: ValidationIssue[];
  node: string | null;
  edge: number | null;
  runs: Record<string, NodeRun> | null;
  notes: CanvasNote[];
  readOnly: boolean;
  onNode: (id: string | null) => void;
  onEdge: (index: number | null) => void;
  onMove: (moved: Record<string, Position>) => void;
  onConnect: (from: string, fromPort: string, to: string, toPort: string) => string | null;
  onRemoveEdge: (index: number) => void;
  onRemoveNodes: (ids: string[]) => void;
  onDuplicate: (ids: string[], times: number) => string[];
  onTidy: () => void;
  onAddAfter: (node: string, port: string) => void;
  onNotes: (next: CanvasNote[], tag?: string) => void;
  onOpenNode: (id: string) => void;
  onChip: (id: string, tab: AgentTab) => void;
  onToggle: (ids: string[]) => void;
  onRunTo: ((id: string) => void) | null;
  onRename: (id: string) => void;
  onAddAt: (at: Position) => void;
  onInsert: (index: number) => void;
  profileLabel: (id: string) => string | null;
  onUndo: () => void;
  onRedo: () => void;
  // The details sheet covers the lower half on a phone; the zoom bar then hides rather than sit over a port.
  sheetOpen?: boolean;
  children?: ReactNode;
}

// Ports size themselves from this, so they keep a touchable size on screen at any zoom.
function ZoomVar({ box }: { box: RefObject<HTMLDivElement | null> }) {
  const zoom = useStore((s) => s.transform[2]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const t = setTimeout(() => el.style.setProperty('--wf-zoom', String(zoom)), el.style.getPropertyValue('--wf-zoom') ? settings.builderPortSettleMs : 0);
    return () => clearTimeout(t);
  }, [zoom, box]);
  return null;
}

export function Canvas(p: CanvasProps) {
  return <ReactFlowProvider><Flow {...p} /></ReactFlowProvider>;
}

function Flow(p: CanvasProps) {
  const { def, positions, infos, readOnly } = p;
  const rf = useReactFlow();
  const box = useRef<HTMLDivElement>(null);
  const [nodes, setNodes] = useState<AppNode[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [pending, setPending] = useState<{ node: string; port: string } | null>(null);
  const [note, setNote] = useState('');
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; node: string | null; flow: Position } | null>(null);
  const space = useKeyPress('Space');
  const latest = useRef({ p, picked, clip: [] as string[], paste: 0, refit: false });
  latest.current.p = p;
  latest.current.picked = picked;

  const select = (ids: string[]) => {
    setPicked(ids);
    const { p: now } = latest.current;
    if (ids.length === 1 && !isNoteId(ids[0])) { if (now.node !== ids[0]) now.onNode(ids[0]); now.onEdge(null); } else if (ids.length >= 1) now.onNode(null);
  };

  useEffect(() => {
    if (p.node && !(picked.length === 1 && picked[0] === p.node)) setPicked([p.node]);
    else if (!p.node && picked.length === 1 && !isNoteId(picked[0])) setPicked([]);
  }, [p.node]);

  useEffect(() => {
    setNodes((was) => {
      const old = new Map(was.map((n) => [n.id, n]));
      const sticky = p.notes.map((n): NoteNodeType => {
        const id = `${NOTE_PREFIX}${n.id}`;
        const before = old.get(id) as NoteNodeType | undefined;
        return {
          ...before, id, type: 'note', selected: picked.includes(id), draggable: !readOnly && !space, deletable: false,
          position: before?.dragging ? before.position : { x: n.x, y: n.y }, width: n.w, height: n.h,
          data: {
            text: n.text, color: n.color, readOnly,
            set: (patch) => latest.current.p.onNotes(patchNote(latest.current.p.notes, n.id, patch), `note:${n.id}`),
            remove: () => latest.current.p.onNotes(dropNotes(latest.current.p.notes, [n.id])),
            resized: (box) => latest.current.p.onNotes(patchNote(latest.current.p.notes, n.id, box)),
          },
        };
      });
      const steps = def.nodes.map((n): StepNodeType => {
        const ports = portsOf(n, infos.get(n.type));
        const mine = def.edges.filter((e) => e.from === n.id);
        const issues = p.issues.filter((i) => i.nodeId === n.id && i.edgeIndex === undefined);
        const before = old.get(n.id) as StepNodeType | undefined;
        return {
          ...before, id: n.id, type: 'step', focusable: false, selected: picked.includes(n.id), draggable: !readOnly && !space,
          position: before?.dragging ? before.position : (positions[n.id] ?? { x: 0, y: 0 }),
          data: { type: n.type, category: infos.get(n.type)?.category ?? 'flow', inputs: ports.in, outputs: ports.out, free: ports.out.filter((o) => !mine.some((e) => e.fromPort === o)), flag: issues.some((i) => i.level === 'error') ? 'error' : issues.length ? 'warning' : null, needs: needsModel(n.config) ? 'Choose a model' : null, run: p.runs?.[n.id] ?? null, chips: n.type === 'agent.loop' ? agentChips(n.config, latest.current.p.profileLabel) : null, off: !!n.disabled, start: n.type.startsWith('trigger.') },
        };
      });
      return [...sticky, ...steps];
    });
  }, [def, positions, infos, p.issues, p.runs, p.notes, p.profileLabel, picked, readOnly, space]);

  const edges = useMemo((): FlowEdgeType[] => def.edges.map((e, i) => {
    const text = edgeLabel(e, def.nodes.find((n) => n.id === e.from)?.type ?? '', settings.builderEdgeLabelChars);
    return {
    id: `e${i}`, type: 'flow', source: e.from, target: e.to, sourceHandle: e.fromPort, targetHandle: e.toPort, selected: p.edge === i, deletable: false,
    ariaLabel: `Connection from ${e.from} (${e.fromPort}) to ${e.to}${text ? `, ${text.text}` : ''}${readOnly ? '' : '. Press Delete to remove it.'}`,
    domAttributes: { 'data-edge': i } as FlowEdgeType['domAttributes'],
    data: { label: text?.text ?? null, tip: text?.tip ?? '', bad: p.issues.some((s) => s.edgeIndex === i && s.level === 'error'), pick: () => { setPicked([]); latest.current.p.onNode(null); latest.current.p.onEdge(i); }, insert: readOnly ? null : () => latest.current.p.onInsert(i), drop: readOnly ? null : () => latest.current.p.onRemoveEdge(i) },
  }; }), [def.edges, def.nodes, p.edge, p.issues, readOnly]);

  const [moveNodes, moveEdges] = [
    (changes: NodeChange<AppNode>[]) => {
      setNodes((was) => applyNodeChanges(changes, was));
      const moved: Record<string, Position> = {};
      const slid: Record<string, Position> = {};
      let ids = latest.current.picked;
      let selected = false;
      for (const c of changes) {
        if (c.type === 'position' && c.position && c.dragging === false) (isNoteId(c.id) ? slid : moved)[c.id] = c.position;
        if (c.type === 'select') { selected = true; ids = c.selected ? [...ids.filter((x) => x !== c.id), c.id] : ids.filter((x) => x !== c.id); }
      }
      if (Object.keys(moved).length) latest.current.p.onMove(moved);
      if (Object.keys(slid).length) latest.current.p.onNotes(latest.current.p.notes.map((n) => { const at = slid[`${NOTE_PREFIX}${n.id}`]; return at ? { ...n, x: at.x, y: at.y } : n; }), `slide:${Object.keys(slid).join(',')}`);
      if (selected) select(ids);
    },
    (changes: EdgeChange<FlowEdgeType>[]) => {
      const hit = changes.find((c) => c.type === 'select' && c.selected);
      if (hit && 'id' in hit) { setPicked([]); latest.current.p.onNode(null); latest.current.p.onEdge(Number(hit.id.slice(1))); }
    },
  ];

  const cancel = () => { setPending(null); setNote(''); };
  const link = (from: string, fromPort: string, to: string, toPort: string) => {
    const reason = latest.current.p.onConnect(from, fromPort, to, toPort);
    if (reason) { toast({ tone: 'bad', title: reason }); return false; }
    setNote(`Connected ${from} to ${to}.`);
    return true;
  };
  const actedOn = (id: string) => (latest.current.picked.includes(id) ? latest.current.picked.filter((x) => !isNoteId(x)) : [id]);
  const copy = (ids: string[]) => { latest.current.clip = ids; latest.current.paste = 0; };
  const paste = () => { const now = latest.current; if (readOnly || !now.clip.length) return; now.paste += 1; select(p.onDuplicate(now.clip, now.paste)); };
  const actions: CanvasActions = {
    readOnly, pending,
    begin: (node, port) => { setNote(''); setPending(pending?.node === node && pending.port === port ? null : { node, port }); },
    finish: (node, port) => { if (pending && link(pending.node, pending.port, node, port)) setPending(null); },
    addAfter: (node, port) => p.onAddAfter(node, port),
    openTab: (node, tab) => p.onChip(node, tab),
    nudge: (node, dx, dy) => { const at = positions[node]; if (at) p.onMove({ [node]: { x: at.x + dx, y: at.y + dy } }); },
    runTo: p.onRunTo,
    toggle: (node) => p.onToggle(actedOn(node)),
    remove: (node) => p.onRemoveNodes(actedOn(node)),
    menu: (node, at) => setMenu({ at, node, flow: { x: 0, y: 0 } }),
  };

  const [partial, setPartial] = useState<'start' | 'fitted' | false>(false);
  const fit = () => {
    const el = box.current;
    if (!el) return;
    const b = getNodesBounds(rf.getNodes());
    const all = getViewportForBounds(b, el.clientWidth, el.clientHeight, settings.builderZoomMin, 1, FIT.padding);
    const floor = settings.builderFitMinZoom;
    setPartial(all.zoom >= floor ? false : 'fitted');
    void rf.setViewport(all.zoom >= floor ? all : { zoom: floor, x: settings.builderFitPadPx - b.x * floor, y: el.clientHeight / 2 - (b.y + b.height / 2) * floor }, { duration: 200 });
  };
  const opened = useRef(false);
  const revealed = useRef<string | null>(null);
  const ready = useNodesInitialized();
  useEffect(() => {
    const el = box.current;
    if (!ready || opened.current || !el) return;
    opened.current = true;
    const b = getNodesBounds(rf.getNodes());
    const all = getViewportForBounds(b, el.clientWidth, el.clientHeight, settings.builderZoomMin, 1, FIT.padding);
    const start = settings.builderStartZoom;
    const entry = (p.node && rf.getNode(p.node)) || rf.getNode(p.def.entry);
    const at = entry ? { x: entry.position.x, y: entry.position.y + (entry.measured?.height ?? 0) / 2 } : { x: b.x, y: b.y + b.height / 2 };
    setPartial(all.zoom < settings.builderReadableZoom ? 'start' : false);
    void rf.setViewport(all.zoom >= settings.builderReadableZoom ? all : { zoom: start, x: settings.builderFitPadPx - at.x * start, y: el.clientHeight / 2 - at.y * start });
  }, [ready]);

  useEffect(() => {
    if (latest.current.refit) { latest.current.refit = false; fit(); }
  }, [nodes]);

  useEffect(() => {
    const el = box.current;
    const n = p.node ? rf.getInternalNode(p.node) : null;
    if (!el || !n?.measured.width || revealed.current === p.node) return;
    revealed.current = p.node;
    const { x, y, zoom } = rf.getViewport();
    const w = n.measured.width ?? settings.builderNodeWidthPx;
    const h = n.measured.height ?? 0;
    const pad = settings.builderFitPadPx / 2;
    const left = n.internals.positionAbsolute.x * zoom + x;
    const top = n.internals.positionAbsolute.y * zoom + y;
    if (left < pad || top < pad || left + w * zoom > el.clientWidth - pad || top + h * zoom > el.clientHeight - pad) void rf.setCenter(n.internals.positionAbsolute.x + w / 2, n.internals.positionAbsolute.y + h / 2, { zoom, duration: 200 });
  }, [p.node, nodes]);
  useEffect(() => { if (!p.node) revealed.current = null; }, [p.node]);

  const mark = (v: { x: number; y: number; zoom: number }) => { const d = box.current?.dataset; if (d) { d.zoom = v.zoom.toFixed(3); d.pan = `${Math.round(v.x)},${Math.round(v.y)}`; } };
  useEffect(() => { mark(rf.getViewport()); }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable]')) return;
    const now = latest.current;
    if (e.key === 'Escape') { cancel(); return; }
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    const focused = t.closest('[data-node]')?.getAttribute('data-node') ?? null;
    const targets = (focused && !now.picked.includes(focused) ? [focused] : now.picked.length ? now.picked : focused ? [focused] : []).filter((id) => !isNoteId(id));
    const noted = now.picked.filter(isNoteId).map((id) => id.slice(NOTE_PREFIX.length));
    if (mod && (key === 'z' || key === 'y')) { e.preventDefault(); if (key === 'y' || e.shiftKey) p.onRedo(); else p.onUndo(); return; }
    if (mod && key === 'c') { copy(targets); return; }
    if (mod && key === 'v' && !readOnly && now.clip.length) { e.preventDefault(); paste(); return; }
    if (mod && key === 'a') { e.preventDefault(); select(p.def.nodes.map((n) => n.id)); return; }
    if (key === 'd' && !mod && !e.altKey && !readOnly && targets.length) { e.preventDefault(); p.onToggle(targets); return; }
    if ((key === 'delete' || key === 'backspace') && !readOnly) {
      e.preventDefault();
      const edgeId = t.closest('.react-flow__edge')?.getAttribute('data-id');
      if (edgeId) p.onRemoveEdge(Number(edgeId.slice(1)));
      else if (targets.length || noted.length) { if (targets.length) p.onRemoveNodes(targets); if (noted.length) p.onNotes(dropNotes(p.notes, noted)); }
      else if (p.edge !== null) p.onRemoveEdge(p.edge);
      return;
    }
    if (t !== e.currentTarget) return;
    const v = rf.getViewport();
    const move = e.shiftKey ? 160 : 48;
    const by: Record<string, [number, number]> = { arrowleft: [move, 0], arrowright: [-move, 0], arrowup: [0, move], arrowdown: [0, -move] };
    if (by[key]) { e.preventDefault(); void rf.setViewport({ ...v, x: v.x + by[key][0], y: v.y + by[key][1] }); }
    else if (key === '+' || key === '=') void rf.zoomTo(v.zoom * settings.builderZoomStep);
    else if (key === '-') void rf.zoomTo(v.zoom / settings.builderZoomStep);
    else if (key === '0') fit();
  };

  // A browser scrolls a clipped box to reveal a focused or targeted control; the view follows instead, so the viewport stays the one truth.
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!t.scrollLeft && !t.scrollTop) return;
    const v = rf.getViewport();
    void rf.setViewport({ ...v, x: v.x - t.scrollLeft, y: v.y - t.scrollTop });
    t.scrollLeft = 0; t.scrollTop = 0;
  };

  const items = (node: string | null, flow: Position): MenuItem[] => {
    if (!node) {
      return [
        ...(readOnly ? [] : [{ key: 'add', label: 'Add step here', icon: Plus, run: () => p.onAddAt(flow) }, { key: 'paste', label: 'Paste', icon: ClipboardPaste, hint: 'Ctrl+V', disabled: !latest.current.clip.length, run: paste }, { key: 'tidy', label: 'Tidy up', icon: Network, run: tidy }]),
        { key: 'all', label: 'Select all', icon: MousePointer2, hint: 'Ctrl+A', run: () => select(def.nodes.map((n) => n.id)) },
      ];
    }
    const mine = def.nodes.find((n) => n.id === node);
    if (!mine) return [];
    const ids = actedOn(node);
    const off = ids.every((id) => def.nodes.find((n) => n.id === id)?.disabled);
    return [
      { key: 'open', label: 'Open settings', icon: Settings2, run: () => p.onOpenNode(node) },
      ...(p.onRunTo ? [{ key: 'run', label: 'Run up to here', icon: Play, run: () => p.onRunTo!(node) }] : []),
      ...(readOnly ? [] : [{ key: 'rename', label: 'Rename', icon: Pencil, run: () => p.onRename(node) }]),
      ...(readOnly || !canSwitchOff(mine) ? [] : [{ key: 'toggle', label: off ? 'Activate' : 'Deactivate', icon: Power, hint: 'D', run: () => p.onToggle(ids) }]),
      ...(readOnly || mine.type.startsWith('trigger.') ? [] : [{ key: 'duplicate', label: 'Duplicate', icon: CopyPlus, run: () => select(p.onDuplicate(ids, 1)) }]),
      { key: 'copy', label: 'Copy', icon: Copy, hint: 'Ctrl+C', run: () => copy(ids.filter((id) => !def.nodes.find((n) => n.id === id)?.type.startsWith('trigger.') || false)) },
      ...(readOnly ? [] : [{ key: 'delete', label: 'Delete', icon: Trash2, hint: 'Del', danger: true, run: () => p.onRemoveNodes(ids) }]),
    ];
  };

  const connect = (c: Connection) => { link(c.source, c.sourceHandle ?? 'next', c.target, c.targetHandle ?? 'in'); };
  const tidy = () => { latest.current.refit = true; p.onTidy(); };
  const newNote = () => {
    const el = box.current;
    const r = el?.getBoundingClientRect();
    const at = el && r ? rf.screenToFlowPosition({ x: r.left + el.clientWidth / 2, y: r.top + el.clientHeight / 3 }) : { x: 0, y: 0 };
    const size = { w: settings.builderNoteWidthPx, h: settings.builderNoteHeightPx };
    const under = (y: number) => rf.getNodes().find((n) => n.type !== 'note' && n.position.x < at.x + size.w && n.position.x + (n.measured?.width ?? 0) > at.x && n.position.y < y + size.h && n.position.y + (n.measured?.height ?? 0) > y);
    for (let hit = under(at.y); hit; hit = under(at.y)) at.y = hit.position.y - size.h - settings.builderFitPadPx;
    p.onNotes(addNote(p.notes, at, size));
  };

  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      <div role="status" aria-live="polite" className={cx('pointer-events-none absolute start-3 top-3 z-10 max-w-[90%] rounded-box px-2.5 py-1 text-note', note || pending ? 'bg-paper shadow-card' : 'sr-only')}>
        {note || (pending ? `Connecting from ${pending.node}, ${pending.port}. Choose where it goes, or press Escape.` : '')}
      </div>
      {partial && (
        <div data-partial-hint role="status" className="absolute start-3 top-3 z-10 flex max-w-[92%] items-center gap-2 rounded-box border border-rule-strong bg-paper px-3 py-1.5 text-note shadow-card">
          <span>{partial === 'start' ? `Showing the start of ${def.nodes.length} steps.` : `Zoomed to a readable size: drag sideways to see all ${def.nodes.length} steps.`}</span>
          {partial === 'start' && <button type="button" onClick={fit} className="shrink-0 font-medium text-live hover:underline">Fit all</button>}
        </div>
      )}
      <div ref={box} role="group" aria-label="Workflow canvas. Arrow keys move the view; plus, minus and 0 zoom and fit." tabIndex={0} data-canvas onKeyDown={onKeyDown} onScrollCapture={onScroll} className="absolute inset-0 bg-sunk outline-offset-[-2px]">
        <Actions.Provider value={actions}>
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES} onNodesChange={moveNodes} onEdgesChange={moveEdges} onConnect={connect}
            onNodeDoubleClick={(_, n) => { if (n.type === 'step') p.onOpenNode(n.id); }}
            onNodeContextMenu={(e, n) => { if (n.type !== 'step') return; e.preventDefault(); if (!latest.current.picked.includes(n.id)) select([n.id]); setMenu({ at: { x: e.clientX, y: e.clientY }, node: n.id, flow: { x: 0, y: 0 } }); }}
            onPaneContextMenu={(e) => { e.preventDefault(); const ev = e as unknown as MouseEvent; setMenu({ at: { x: ev.clientX, y: ev.clientY }, node: null, flow: rf.screenToFlowPosition({ x: ev.clientX, y: ev.clientY }) }); }} onPaneClick={() => { setPicked([]); p.onNode(null); p.onEdge(null); cancel(); }} onViewportChange={mark} onMoveStart={(e) => { if (e) setPartial(false); }}
            minZoom={settings.builderZoomMin} maxZoom={settings.builderZoomMax} snapToGrid snapGrid={GRID} nodeDragThreshold={3}
            panOnDrag panOnScroll panOnScrollSpeed={1} panActivationKeyCode="Space" selectionKeyCode="Shift" multiSelectionKeyCode={['Shift', 'Meta', 'Control']} deleteKeyCode={null} zoomActivationKeyCode={['Control', 'Meta']}
            nodesDraggable={!readOnly && !space} nodesConnectable={!readOnly}
            connectionLineStyle={{ stroke: 'var(--live)', strokeWidth: 2, strokeDasharray: '5 4' }}>
            <MiniMap pannable zoomable className="max-md:hidden! bg-paper! border! border-rule-strong! shadow-card" nodeColor="var(--faint)" nodeStrokeWidth={0} maskColor="color-mix(in srgb, var(--ink) 8%, transparent)" maskStrokeColor="var(--live)" maskStrokeWidth={1.5} />
            <ZoomVar box={box} />
            <Background variant={BackgroundVariant.Dots} gap={settings.builderGridPx} size={1.5} color="var(--rule-strong)" />
          </ReactFlow>
        </Actions.Provider>
      </div>
      {menu && <ContextMenu at={menu.at} label={menu.node ? `Actions for ${menu.node}` : 'Canvas actions'} items={items(menu.node, menu.flow)} onClose={() => setMenu(null)} />}
      <CanvasControls hideOnPhone={p.sheetOpen} onFit={fit} onTidy={readOnly ? null : tidy} onNote={readOnly || p.notes.length >= settings.builderNotesMax ? null : newNote} />
      {p.children}
    </div>
  );
}
