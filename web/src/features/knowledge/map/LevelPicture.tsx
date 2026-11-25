import { useMemo, useState } from 'react';
import type { KnowledgeMapLevel, KnowledgeMapPart } from '../../../../../contracts/api.ts';
import { type FileKindId, kindOf } from '../../../shared/fileKind.ts';
import { bytes, plural } from '../../../shared/format.ts';
import { settings } from '../../../shared/settings.ts';
import { cx } from '../../../shared/ui.tsx';
import { type Cell, cellGroups, type Label } from './cells.ts';
import { labelShow, middle } from './labels.ts';
import type { Pair } from './links.ts';
import { colourOf, FILE_COLOUR } from './look.ts';
import { measurer, monoFont } from './measure.ts';
import { partName } from './naming.ts';
import { connectionsOf, foldSmall, SMALL } from './smallParts.ts';
import { nested, type Rect } from './treemap.ts';
import type { Size, View } from './useViewport.ts';

const PAD = 10;
const GAP = 6;
const HEADER = 22;
const INSET = 6;
const ICON = 18;
// Room for a part's name and its count.
const LEAST_PART = 130 * 64;
const RULE = { minWidth: 28, line: 18, pad: INSET };
const MIX = (colour: string, share: number) => `color-mix(in oklab, ${colour} ${share}%, var(--paper))`;

const kindsOf = (part: KnowledgeMapPart) => {
  const counts = new Map<FileKindId, number>();
  for (const [type, n] of Object.entries(part.types)) counts.set(kindOf(type).id, (counts.get(kindOf(type).id) ?? 0) + n);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

function Mix({ part, r }: { part: KnowledgeMapPart; r: Rect }) {
  const kinds = kindsOf(part);
  const total = kinds.reduce((s, [, n]) => s + n, 0) || 1;
  const w = r.w - INSET * 2;
  if (w < 20 || r.h < 72) return null;
  let x = r.x + INSET;
  return (
    <g>
      {kinds.map(([kind, n]) => {
        const seg = (n / total) * w;
        const at = x;
        x += seg;
        return <rect key={kind} x={at} y={r.y + r.h - INSET - 3} width={Math.max(seg - 1.5, 0.5)} height={3} rx={1} fill={FILE_COLOUR[kind]} />;
      })}
    </g>
  );
}

// The name from the last folder on tells parts apart; "Modules/Chat/Modules.Chat" reads "Chat", "…/Modules.Chat.Contracts" "Chat.Contracts", the full path shows when pointed at.
const titleOf = ({ prefix, name }: Label) => {
  const parent = prefix.split('/').filter(Boolean).at(-1);
  const parts = name.split('.');
  const at = parent ? parts.indexOf(parent) : -1;
  return at > 0 ? parts.slice(at).join('.') : name;
};
const broken = (text: string) => text.split(/(?<=[/.])/).flatMap((t, i) => (i ? [<wbr key={i} />, t] : [t]));

function CellLabel({ cell, label, r, hits, fonts }: { cell: Cell; label: Label; r: Rect; hits?: number; fonts: { part: (t: string) => number; file: (t: string) => number } }) {
  const show = labelShow(r, RULE);
  if (show === 'none' && hits === undefined) return null;
  const style = { left: r.x, top: r.y, width: r.w, height: r.h, padding: INSET };
  if (cell.part) {
    return (
      <div className="absolute overflow-hidden" style={style}>
        {show !== 'none' && <div dir="auto" className={cx('bidi text-note leading-[18px] font-medium break-words text-ink', show === 'name' ? 'line-clamp-1' : 'line-clamp-2')}>{broken(titleOf(label))}</div>}
        {show === 'name+detail' && <div className={'truncate text-note leading-[18px] text-muted'}>{plural(cell.part.files, 'file')}</div>}
        {hits !== undefined && r.w > 64 && r.h > 50 && <span className="absolute end-2 bottom-4 rounded-cell bg-live-soft px-1.5 text-meta font-semibold text-live ring-1 ring-live/50 ring-inset">{hits} found</span>}
      </div>
    );
  }
  const file = cell.file;
  const Icon = kindOf(file.type).icon;
  return (
    <div className="absolute overflow-hidden" style={style}>
      {show !== 'none' && (
        <div className={'flex items-center gap-1 whitespace-nowrap'}>
          <Icon aria-hidden className="size-3.5 shrink-0" style={{ color: colourOf(file.type) }} />
          <span dir="auto" className="bidi font-mono text-note leading-[18px] text-ink">{middle(label.name, r.w - INSET * 2 - ICON, fonts.file)}</span>
        </div>
      )}
      {show === 'name+detail' && <div className={'truncate text-note leading-[18px] text-muted'}>{bytes(file.bytes)} · {plural(file.degree, 'connection')}</div>}
    </div>
  );
}

// A level as a treemap of its parts and files; pointing at one marks each other with how many connections they share.
export function LevelPicture({ level: full, size, view, pairs, around, found, onHover, onOpen, dragged }: {
  level: KnowledgeMapLevel; size: Size; view: View; pairs: Pair[]; around: string | null; found: Map<string, number>;
  onHover: (key: string | null) => void; onOpen: (cell: Cell) => void; dragged: { current: boolean };
}) {
  const [listing, setListing] = useState(false);
  const { level, small } = useMemo(() => foldSmall(full, settings.mapSmallPartShare), [full]);
  const folded = useMemo(() => new Set(small.map((p) => p.key)), [small]);
  const layout = useMemo(() => {
    const groups = cellGroups(level, LEAST_PART / Math.max(size.w * size.h, 1));
    const labels = new Map(groups.flatMap((g) => g.items.map((i) => [i.item.key, i.label] as const)));
    if (labels.has(SMALL)) labels.set(SMALL, { prefix: '', name: `${small.length} small parts` });
    return { labels, ...nested(groups, { x: PAD, y: PAD, w: size.w - PAD * 2, h: size.h - PAD * 2 }, GAP, HEADER) };
  }, [level, small, size.w, size.h]);
  const fonts = useMemo(() => ({ part: measurer(monoFont(600, 13)), file: measurer(monoFont(400, 13)), frame: measurer(monoFont(600, 13)) }), []);
  const shared = useMemo(() => (around ? connectionsOf(pairs, around, folded) : new Map<string, number>()), [pairs, around, folded]);
  const screen = (r: Rect): Rect => ({ x: r.x * view.k + view.x, y: r.y * view.k + view.y, w: r.w * view.k, h: r.h * view.k });
  const visible = (r: Rect) => r.x < size.w && r.y < size.h && r.x + r.w > 0 && r.y + r.h > 0;
  const cells = layout.cells.map((p) => ({ ...p, r: screen(p.rect) })).filter(({ r }) => visible(r));
  const frames = layout.frames.map((f) => ({ ...f, r: screen(f.rect) })).filter(({ r }) => visible(r));
  const pointed = cells.find((c) => c.item.key === around && c.item.key !== SMALL);
  const open = (cell: Cell) => (cell.key === SMALL ? setListing((v) => !v) : onOpen(cell));

  return (
    <>
      <svg aria-hidden width={size.w} height={size.h} className="absolute inset-0 block">
        {frames.map((f) => <rect key={f.name} x={f.r.x} y={f.r.y} width={f.r.w} height={f.r.h} rx={7} fill="var(--ground)" stroke="var(--rule)" />)}
        {cells.map(({ item: cell, r }) => {
          const lit = cell.key === around || shared.has(cell.key);
          const colour = cell.file ? colourOf(cell.file.type) : null;
          return (
            <g key={cell.key} data-map-cell={cell.key} className="cursor-pointer"
              onPointerEnter={() => onHover(cell.key)} onPointerLeave={() => onHover(null)}
              onClick={() => { if (!dragged.current) open(cell); }}>
              <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={4}
                fill={colour ? MIX(colour, cell.key === around ? 26 : 13) : cell.key === around ? 'var(--raised)' : 'var(--paper)'}
                stroke={found.has(cell.key) ? 'var(--live)' : lit ? 'var(--ink)' : colour ? MIX(colour, 40) : 'var(--rule-strong)'}
                strokeWidth={found.has(cell.key) || lit ? 1.5 : 1} strokeDasharray={cell.part?.own ? '4 3' : undefined} />
              {cell.part && <Mix part={cell.part} r={r} />}
            </g>
          );
        })}
      </svg>
      <div aria-hidden className="pointer-events-none absolute inset-0">
        {frames.map((f) => (
          <div key={f.name} dir="auto" className="bidi absolute truncate px-2 font-mono text-note leading-[22px] font-semibold text-muted" style={{ left: f.r.x, top: f.r.y, width: f.r.w }}>
            {middle(f.name, f.r.w - 16, fonts.frame)}
          </div>
        ))}
        {cells.map(({ item: cell, r }) => <CellLabel key={cell.key} cell={cell} label={layout.labels.get(cell.key)!} r={r} hits={found.get(cell.key)} fonts={fonts} />)}
        {cells.filter(({ item }) => shared.has(item.key)).map(({ item, r }) => (
          <span key={item.key} className="absolute rounded-full bg-ink px-1.5 text-meta leading-[18px] font-semibold text-paper tabular-nums"
            style={{ left: r.x + r.w - 6, top: r.y + r.h - 24, transform: 'translateX(-100%)' }}>{shared.get(item.key)}</span>
        ))}
        {pointed && (
          <div dir="auto" className="bidi absolute max-w-72 -translate-x-1/2 -translate-y-full rounded-box border border-rule-strong bg-raised px-2 py-1 font-mono text-note break-all text-ink shadow-pop"
            style={{ left: Math.min(Math.max(pointed.r.x + pointed.r.w / 2, 150), size.w - 150), top: Math.max(pointed.r.y - 4, 36) }}>
            {pointed.item.part ? partName(level.path, pointed.item.part) : pointed.item.file.path}
          </div>
        )}
      </div>
      {listing && (
        <div className="absolute end-3 top-3 bottom-3 w-72 max-w-[85%] overflow-auto rounded-box border border-rule-strong bg-raised p-2 shadow-pop" onPointerDown={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-caption text-muted">{small.length} small parts</span>
            <button type="button" className="rounded-cell px-1.5 text-meta text-muted hover:text-ink" onClick={() => setListing(false)}>Close</button>
          </div>
          <ul>
            {small.map((p) => (
              <li key={p.key}>
                <button type="button" onClick={() => { setListing(false); onOpen({ key: p.key, part: p }); }} className="flex w-full min-w-0 items-baseline gap-2 rounded-box px-2 py-1 text-start hover:bg-paper">
                  <span dir="auto" className="bidi min-w-0 flex-1 font-mono text-note break-all text-ink">{partName(level.path, p)}</span>
                  <span className="shrink-0 text-meta text-faint tabular-nums">{plural(p.files, 'file')}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
