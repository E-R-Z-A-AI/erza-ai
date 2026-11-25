import type { ReactNode } from 'react';
import type { FileResponse } from '../../../../contracts/api.ts';
import { Markdown } from '../../shared/Markdown.tsx';
import { Bidi, Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

type Block = { kind: 'heading'; level: number; text: string } | { kind: 'table'; rows: string[][] } | { kind: 'quote'; text: string } | { kind: 'text'; text: string };

const tableLine = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

// Headings, tables and quotes are drawn here (the panel already shows the title, so a leading # is dropped there); everything else, code fences included, goes to the shared Markdown.
export function blocksOf(source: string): Block[] {
  const lines = source.replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1').replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let text: string[] = [];
  const flush = () => { if (text.join('').trim()) blocks.push({ kind: 'text', text: text.join('\n') }); text = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      text.push(line);
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) text.push(lines[i]);
      if (i < lines.length) text.push(lines[i]);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) { flush(); blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] }); continue; }
    if (tableLine(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      flush();
      const rows = [cells(line)];
      for (i += 2; i < lines.length && tableLine(lines[i]); i++) rows.push(cells(lines[i]));
      i--;
      blocks.push({ kind: 'table', rows });
      continue;
    }
    if (line.startsWith('>')) {
      flush();
      const quote: string[] = [];
      for (; i < lines.length && lines[i].startsWith('>'); i++) quote.push(lines[i].replace(/^>\s?/, ''));
      i--;
      blocks.push({ kind: 'quote', text: quote.join('\n') });
      continue;
    }
    text.push(line);
  }
  flush();
  return blocks;
}

const HEADING = ['', 'display text-title-lg font-light', 'text-title font-semibold', 'text-heading font-semibold', 'text-body font-semibold'];

function render(block: Block, key: number): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Tag = (['h2', 'h3', 'h4', 'h5'] as const)[block.level - 1];
      return <Tag key={key} dir="auto" className={`bidi ${HEADING[block.level]} pt-2 text-ink first:pt-0`}>{block.text.replace(/`/g, '')}</Tag>;
    }
    case 'quote': return <div key={key} className="border-s border-live/60 ps-4 text-muted"><Markdown text={block.text} /></div>;
    case 'text': return <Markdown key={key} text={block.text} />;
    case 'table': {
      const [head, ...rows] = block.rows;
      return (
        <div key={key} tabIndex={0} className="overflow-x-auto rounded-box border border-rule focus-visible:outline-2 focus-visible:outline-live">
          <table className="w-full text-start text-note">
            <thead className="bg-sunk text-faint"><tr>{head.map((h, n) => <th key={n} scope="col" className="px-3 py-1.5 text-start font-semibold"><Bidi>{h.replace(/`/g, '')}</Bidi></th>)}</tr></thead>
            <tbody className="divide-y divide-rule">{rows.map((r, n) => <tr key={n}>{head.map((_, c) => <td key={c} className="px-3 py-1.5 align-top"><Markdown text={r[c] ?? ''} /></td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
  }
}

export function HarnessDoc({ projectId, path }: { projectId: string; path: string }) {
  const { data, error } = useResource<FileResponse>(`/api/projects/${projectId}/file?path=${encodeURIComponent(path)}`);
  if (error) return <Notice tone="bad" title="Could not open the file">{error}</Notice>;
  if (!data) return <div className="text-body text-muted" role="status">Opening {path}…</div>;
  return (
    <article className="max-w-[78ch] space-y-3 text-read leading-relaxed">
      {data.redacted ? <Notice tone="warn" title={`${data.redacted} value${data.redacted === 1 ? '' : 's'} that look like credentials hidden`} /> : null}
      {blocksOf(data.text).filter((b, n) => !(n === 0 && b.kind === 'heading' && b.level === 1)).map(render)}
    </article>
  );
}
