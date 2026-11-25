import { useMemo, type ReactNode } from 'react';
import type { ImpactFile, KnowledgeEdgeKind, KnowledgeMapNode } from '../../../../../contracts/api.ts';
import { kindOf } from '../../../shared/fileKind.ts';
import { bytes, plural } from '../../../shared/format.ts';
import { middle } from './labels.ts';
import { colourOf, folderOf, LINK, nameOf } from './look.ts';
import { measurer, monoFont } from './measure.ts';
import { allot, type Group, type Neighbour, type Shown, sides } from './neighbourhood.ts';
import type { Size, View } from './useViewport.ts';

const ROW = 30;
const PILL = 24;
const PAD = 16;
// Narrower than this the picture is drawn at this width and scaled down: the list beside it is the reading view there.
const MIN_W = 640;

interface Row { y: number; path?: string; heading?: string; kind?: KnowledgeEdgeKind; more?: number}
interface Column { x: number; rows: Row[] }

function stack(groups: Shown[], x: number, height: number): Column {
  const rows: Row[] = [];
  for (const g of groups) {
    rows.push({ y: 0, heading: `${g.label} · ${g.items.length + g.more}`, kind: kindOfRelation(g.items[0]) ?? undefined });
    for (const n of g.items) rows.push({ y: 0, path: n.path, kind: n.kind });
    if (g.more) rows.push({ y: 0, more: g.more });
  }
  const top = (height - rows.length * ROW) / 2;
  rows.forEach((r, i) => { r.y = Math.max(top, PAD) + i * ROW; });
  return { x, rows };
}

const kindOfRelation = (n: Neighbour | undefined) => n?.kind ?? null;

function Pill({ row, width, onPick, measure }: { row: Row; width: number; onPick: (path: string) => void; measure: { name: (t: string) => number } }) {
  if (row.heading) {
    return (
      <div className="absolute flex items-center gap-2 text-caption text-muted" style={{ left: 0, top: row.y, width, height: PILL }}>
        {row.kind && <svg aria-hidden width={22} height={6}><line x1={1} y1={3} x2={21} y2={3} stroke={LINK[row.kind].colour} strokeWidth={2} strokeDasharray={LINK[row.kind].dash} strokeLinecap="round" /></svg>}
        <span className="truncate">{row.heading}</span>
      </div>
    );
  }
  if (row.more) return <div className="absolute flex items-center ps-2 text-meta text-faint" style={{ left: 0, top: row.y, width, height: PILL }}>and {plural(row.more, 'more file')}, in the list</div>;
  const path = row.path!;
  const Icon = kindOf(path.slice(path.lastIndexOf('.') + 1)).icon;
  return (
    <div title={path} onClick={() => onPick(path)} className="absolute flex cursor-pointer items-center gap-1.5 rounded-cell border border-rule-strong bg-paper px-2 transition-colors hover:border-muted hover:bg-raised"
      style={{ left: 0, top: row.y, width, height: PILL }}>
      <Icon aria-hidden className="size-3.5 shrink-0" style={{ color: colourOf(path.slice(path.lastIndexOf('.') + 1)) }} />
      <span dir="auto" className="bidi min-w-0 font-mono text-note text-ink">{middle(nameOf(path), width - 40, measure.name)}</span>
    </div>
  );
}

function curve(x1: number, y1: number, x2: number, y2: number) {
  const dx = (x2 - x1) / 2;
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

// One file in the middle, what points at it on the start side and what it points at on the end side, every row named.
export function FocusPicture({ file, path, groups, impact, size, view, onPick }: {
  file: KnowledgeMapNode | null; path: string; groups: Group[]; impact: { direct: ImpactFile[]; further: (ImpactFile & { through: string })[] } | null;
  size: Size; view: View; onPick: (path: string) => void;
}) {
  const w = Math.max(size.w, MIN_W);
  const scale = size.w / w;
  const h = size.h / scale;
  const measure = useMemo(() => ({ name: measurer(monoFont(400, 13)) }), []);
  const colW = Math.min(300, Math.max(170, w * 0.27));
  const cardW = Math.min(260, Math.max(180, w * 0.24));
  const rows = Math.max(3, Math.floor((h - PAD * 2) / ROW));
  const cardH = 78;

  let columns: Column[];
  let card: { x: number; y: number };
  const links: { from: { x: number; y: number }; to: { x: number; y: number }; kind: KnowledgeEdgeKind }[] = [];
  if (impact) {
    const asGroup = (label: string, list: ImpactFile[]): Shown[] => {
      if (!list.length) return [];
      const [{ shown, more }] = allot([list.length], rows);
      return [{ relation: 'usedBy', label, items: list.slice(0, shown).map((f) => ({ path: f.path, relation: 'usedBy', kind: f.kind, weight: 1, via: [] })), more }];
    };
    const further = stack(asGroup('Use those', impact.further), PAD, h);
    const direct = stack(asGroup('Use it directly', impact.direct), PAD + colW + 56, h);
    card = { x: Math.min(w - PAD - cardW, direct.x + colW + 72), y: h / 2 - cardH / 2 };
    columns = [further, direct];
    for (const r of direct.rows) if (r.path) links.push({ from: { x: direct.x + colW, y: r.y + PILL / 2 }, to: { x: card.x, y: h / 2 }, kind: r.kind! });
    const through = new Map(impact.further.map((f) => [f.path, f.through]));
    for (const r of further.rows) {
      if (!r.path) continue;
      const target = direct.rows.find((d) => d.path === through.get(r.path!)) ?? direct.rows.find((d) => d.more);
      if (target) links.push({ from: { x: further.x + colW, y: r.y + PILL / 2 }, to: { x: direct.x, y: target.y + PILL / 2 }, kind: r.kind! });
    }
  } else {
    const { start, end } = sides(groups, rows);
    const left = stack(start, PAD, h);
    const right = stack(end, w - PAD - colW, h);
    card = { x: (w - cardW) / 2, y: h / 2 - cardH / 2 };
    columns = [left, right];
    for (const r of left.rows) if (r.path) links.push({ from: { x: left.x + colW, y: r.y + PILL / 2 }, to: { x: card.x, y: h / 2 }, kind: r.kind! });
    for (const r of right.rows) if (r.path) links.push({ from: { x: card.x + cardW, y: h / 2 }, to: { x: right.x, y: r.y + PILL / 2 }, kind: r.kind! });
  }
  const Icon = kindOf(file?.type ?? '').icon;
  const empty: ReactNode = !columns.some((c) => c.rows.length) && (
    <p className="absolute inset-x-0 text-center text-meta text-muted" style={{ top: card.y + cardH + 16 }}>
      {impact ? 'Nothing found that uses this file, so changing it touches no other file the map knows of.' : 'No connections of the kinds shown.'}
    </p>
  );

  return (
    <div aria-hidden className="absolute inset-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k * scale})`, width: w, height: h }}>
      <svg width={w} height={h} className="absolute inset-0 block" fill="none">
        {links.map((l, i) => (
          <path key={i} d={curve(l.from.x, l.from.y, l.to.x, l.to.y)} stroke={LINK[l.kind].colour} strokeWidth={1.5} strokeDasharray={LINK[l.kind].dash} strokeLinecap="round" opacity={0.85} />
        ))}
      </svg>
      {columns.map((c, i) => (
        <div key={i} className="absolute top-0" style={{ left: c.x, width: colW }}>
          {c.rows.map((r, j) => <Pill key={j} row={r} width={colW} onPick={onPick} measure={measure} />)}
        </div>
      ))}
      <div className="absolute flex flex-col justify-center gap-0.5 rounded-box border-[1.5px] border-live bg-paper px-3 shadow-glow" style={{ left: card.x, top: card.y, width: cardW, height: cardH }}>
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon aria-hidden className="size-4 shrink-0" style={{ color: colourOf(file?.type ?? '') }} />
          <span dir="auto" className="bidi truncate font-mono text-note font-semibold text-ink">{nameOf(path)}</span>
        </div>
        <span dir="auto" className="bidi truncate font-mono text-meta text-faint">{folderOf(path) === '.' ? 'top level' : folderOf(path)}</span>
        {file && <span className="text-meta text-muted">{kindOf(file.type).label} · {bytes(file.bytes)}</span>}
      </div>
      {empty}
    </div>
  );
}
