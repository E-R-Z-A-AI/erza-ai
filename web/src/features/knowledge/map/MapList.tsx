import { ChevronRight, Folder, FolderOpen } from 'lucide-react';
import type { RefObject } from 'react';
import type { KnowledgeEdgeKind, KnowledgeMapLevel, KnowledgeMapLink, KnowledgeMapNode, KnowledgeMapPart } from '../../../../../contracts/api.ts';
import { FILE_KINDS, type FileKindId, kindOf } from '../../../shared/fileKind.ts';
import { bytes, plural } from '../../../shared/format.ts';
import { cx } from '../../../shared/ui.tsx';
import { otherEnd, wordFrom } from './links.ts';
import { colourOf, LINK } from './look.ts';
import { labelOf, levelName, partDetail, partName } from './naming.ts';

const ROW = 'group flex w-full min-w-0 items-start gap-2 rounded-box px-2 py-1.5 text-start transition-colors hover:bg-raised';

const mixOf = (part: KnowledgeMapPart) => {
  const counts = new Map<FileKindId, number>();
  for (const [type, n] of Object.entries(part.types)) counts.set(kindOf(type).id, (counts.get(kindOf(type).id) ?? 0) + n);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${n} ${FILE_KINDS[id].label.toLowerCase()}`).join(' · ');
};

function Sentences({ level, links, end }: { level: KnowledgeMapLevel; links: KnowledgeMapLink[]; end: string }) {
  return (
    <ul className="space-y-0.5 py-1 ps-6">
      {links.map((l) => (
        <li key={`${l.kind}${l.from}${l.to}`} className="flex min-w-0 items-baseline gap-1.5 text-meta">
          <svg aria-hidden width={16} height={6} className="shrink-0 self-center"><line x1={1} y1={3} x2={15} y2={3} stroke={LINK[l.kind].colour} strokeWidth={2} strokeDasharray={LINK[l.kind].dash} strokeLinecap="round" /></svg>
          <span className="text-muted">{wordFrom(l, end)}</span>
          <span dir="auto" className="bidi min-w-0 font-mono break-all text-ink">{labelOf(level, otherEnd(l, end))}</span>
          <span className="ms-auto shrink-0 text-faint tabular-nums">{l.count}</span>
        </li>
      ))}
    </ul>
  );
}

// The same level as the picture, as text: its parts with what each holds and connects to, then its own files.
export function MapList({ level, kinds, found, onOpenPart, onFile, onHover, heading }: {
  level: KnowledgeMapLevel; kinds: ReadonlySet<KnowledgeEdgeKind>; found: Map<string, number>;
  onOpenPart: (part: KnowledgeMapPart) => void; onFile: (file: KnowledgeMapNode) => void; onHover: (key: string | null) => void; heading: RefObject<HTMLHeadingElement | null>;
}) {
  const links = level.links.filter((l) => kinds.has(l.kind));
  const of = (key: string) => links.filter((l) => l.from === key || l.to === key);
  const files = level.files;
  const outside = level.outside.filter((l) => kinds.has(l.kind));
  const capped = level.files.length < level.directFiles;
  return (
    <div className="min-w-0 space-y-4 p-4" onMouseLeave={() => onHover(null)}>
      <div className="space-y-1">
        <h3 ref={heading} tabIndex={-1} dir="auto" className="bidi font-mono text-item font-semibold break-all text-ink focus-visible:outline-offset-4">{levelName(level.path)}</h3>
        <p className="text-meta text-muted">
          {plural(level.totalFiles, 'file')}
          {level.parts.length > 0 && ` in ${plural(level.parts.length, 'part')}`}
          {level.parts.length > 0 && level.directFiles > 0 && ` and ${plural(level.directFiles, 'file')} of its own`}
        </p>
        {capped && <p className="text-meta text-muted">Showing the {level.files.length} most connected of its {level.directFiles} own files. Search finds any of the rest.</p>}
      </div>
      {level.parts.length > 0 && (
        <section aria-label="Parts" className="space-y-1">
          <h4 className="text-caption text-muted">Parts, largest first</h4>
          <ul className="space-y-0.5">
            {level.parts.map((p) => {
              const mine = of(p.key);
              return (
                <li key={p.key} onMouseEnter={() => onHover(p.key)}>
                  <button type="button" className={ROW} onClick={() => onOpenPart(p)} onFocus={() => onHover(p.key)} onBlur={() => onHover(null)}>
                    {p.own ? <FolderOpen aria-hidden className="mt-0.5 size-4 shrink-0 text-faint" /> : <Folder aria-hidden className="mt-0.5 size-4 shrink-0 text-faint" />}
                    <span className="min-w-0 flex-1">
                      <span dir="auto" className="bidi block w-fit max-w-full font-mono text-note font-semibold break-all text-ink">{partName(level.path, p)}</span>
                      <span className="block text-meta text-muted">{partDetail(p)}{mixOf(p) && ` — ${mixOf(p)}`}</span>
                    </span>
                    {found.has(p.key) && <span className="shrink-0 rounded-cell bg-live-soft px-1.5 text-meta font-semibold text-live">{found.get(p.key)} found</span>}
                    <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100" />
                  </button>
                  {mine.length > 0 && (
                    <details className="group/c ps-2">
                      <summary className="flex cursor-pointer list-none items-center gap-1 px-2 text-meta text-muted select-none hover:text-ink">
                        <ChevronRight aria-hidden className="size-3 transition-transform group-open/c:rotate-90 rtl:-scale-x-100" />
                        {plural(mine.length, 'connection')} with other parts here
                      </summary>
                      <Sentences level={level} links={mine} end={p.key} />
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {level.files.length > 0 && (
        <section aria-label="Files" className="space-y-1">
          <h4 className="text-caption text-muted">{level.parts.length ? 'Its own files' : 'Files'}, most connected first</h4>
          <ul className="space-y-0.5">
            {files.map((f) => {
              const Icon = kindOf(f.type).icon;
              return (
                <li key={f.path} onMouseEnter={() => onHover(f.path)}>
                  <button type="button" className={cx(ROW, found.has(f.path) && 'bg-live-soft')} onClick={() => onFile(f)} onFocus={() => onHover(f.path)} onBlur={() => onHover(null)}>
                    <Icon aria-hidden className="mt-0.5 size-4 shrink-0" style={{ color: colourOf(f.type) }} />
                    <span className="min-w-0 flex-1">
                      <span dir="auto" className="bidi block w-fit max-w-full font-mono text-note break-all text-ink">{labelOf(level, f.path)}</span>
                      <span className="block text-meta text-muted">{kindOf(f.type).label} · {bytes(f.bytes)} · {plural(f.degree, 'connection')}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {outside.length > 0 && (
        <section aria-label="Connections leaving this part" className="space-y-1">
          <h4 className="text-caption text-muted">Connections with the rest of the project</h4>
          <ul className="space-y-1 text-meta">
            {outside.slice(0, 12).map((l) => {
              const here = level.parts.some((p) => p.key === l.from) || level.files.some((f) => f.path === l.from) ? l.from : l.to;
              return (
                <li key={`${l.kind}${l.from}${l.to}`} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                  <span dir="auto" className="bidi font-mono break-all text-ink">{labelOf(level, here)}</span>
                  <span className="text-muted">{wordFrom(l, here)}</span>
                  <span dir="auto" className="bidi font-mono break-all text-ink">{labelOf(level, otherEnd(l, here))}</span>
                  <span className="ms-auto text-faint tabular-nums">{l.count}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
