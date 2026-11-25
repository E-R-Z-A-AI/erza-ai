import type { ReactNode } from 'react';
import { CopyButton } from './CopyButton.tsx';
import { headingSlug } from './slug.ts';
import { cx } from './ui.tsx';

// Opt-in for trusted documents (the guide): links, images and headings with ids. Text from a model never gets it.
// A resolver returns null to leave a link as plain text; only '#…' and http(s) addresses are ever rendered.
export interface MarkdownLinks {
  href: (target: string) => string | null;
  image: (src: string) => string | null;
}


const safe = (href: string | null): string | null => (href && /^(#|https?:\/\/)/.test(href) ? href : null);
// An image may also be served by this app itself.
const safeImage = (src: string | null): string | null => (src && /^\/(?!\/)/.test(src) ? src : safe(src));

const CODE_OR_BOLD = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
const WITH_LINKS = /(`[^`\n]+`|\*\*[^*\n]+\*\*|!?\[[^\]\n]*\]\([^)\s]+\))/g;

// Nothing is parsed as HTML, so text from a model can never become markup in this page.
function inline(text: string, links?: MarkdownLinks): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(links ? WITH_LINKS : CODE_OR_BOLD)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith('`')) out.push(<code key={m.index} dir="auto" className="rounded-cell bg-sunk px-1 py-0.5">{token.slice(1, -1)}</code>);
    else if (token.startsWith('**')) out.push(<strong key={m.index} className="font-semibold">{token.slice(2, -2)}</strong>);
    else {
      const [, bang, label, target] = /^(!?)\[([^\]]*)\]\(([^)]+)\)$/.exec(token)!;
      if (bang) {
        const src = safeImage(links!.image(target));
        out.push(src ? <img key={m.index} src={src} alt={label} loading="lazy" className="inline-block max-w-full rounded-box border border-rule" /> : label);
      } else {
        const href = safe(links!.href(target));
        const external = href?.startsWith('http');
        out.push(href
          ? <a key={m.index} href={href} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})} className="underline decoration-live/40 hover:decoration-live">{inline(label, links)}</a>
          : <span key={m.index}>{inline(label, links)}</span>);
      }
    }
    last = m.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));
const isTableStart = (lines: string[], i: number) => lines[i].trimStart().startsWith('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? '');

const HEADING_STYLE = ['display text-page leading-[1.15] font-light text-ink', 'display mt-10 text-title-lg font-semibold text-ink', 'mt-7 text-title font-semibold text-ink', 'mt-5 text-heading font-semibold text-ink'];

export function Markdown({ text, className, links }: { text: string; className?: string; links?: MarkdownLinks }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const ids = new Map<string, number>();
  const anchor = (title: string) => {
    const base = headingSlug(title);
    const n = ids.get(base) ?? 0;
    ids.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
  const blockStart = /^(```|#{1,4}\s|\s*([-*]|\d+\.)\s+|\s*\|)/;
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      i++;
      blocks.push(
        <div key={i} className="overflow-hidden rounded-box border border-rule bg-sunk">
          <div className="flex h-8 items-center justify-between gap-2 border-b border-rule ps-3 pe-1">
            <span className="truncate text-label text-faint">{lang}</span>
            <CopyButton text={code.join('\n')} label="Copy code" />
          </div>
          <pre tabIndex={0} dir="auto" className="bidi overflow-auto px-3 py-2 text-meta leading-relaxed whitespace-pre focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">{code.join('\n')}</pre>
        </div>,
      );
      continue;
    }
    if (isTableStart(lines, i)) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].trimStart().startsWith('|'); i++) rows.push(cells(lines[i]));
      blocks.push(
        <div key={i} tabIndex={0} role="region" aria-label="Table" className="overflow-x-auto rounded-box border border-rule focus-visible:outline-2 focus-visible:outline-live">
          <table className="w-full border-collapse text-start text-body whitespace-normal">
            <thead className="bg-sunk"><tr>{head.map((h, n) => <th key={n} scope="col" className="border-b border-rule px-3 py-2 text-start text-caption font-semibold text-muted">{inline(h, links)}</th>)}</tr></thead>
            <tbody>{rows.map((r, n) => <tr key={n} className="border-b border-rule last:border-0">{head.map((_, k) => <td key={k} className="px-3 py-2 align-top">{inline(r[k] ?? '', links)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]); i++) items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ''));
      const List = ordered ? 'ol' : 'ul';
      const start = ordered ? Number(/^\s*(\d+)/.exec(line)![1]) : undefined;
      blocks.push(<List key={i} dir="auto" start={start !== 1 ? start : undefined} className={cx('space-y-0.5 ps-5', ordered ? 'list-decimal' : 'list-disc')}>{items.map((t, n) => <li key={n} dir="auto">{inline(t, links)}</li>)}</List>);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading && links) {
      const level = heading[1].length;
      const H = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4';
      blocks.push(<H key={i} id={anchor(heading[2])} dir="auto" className={cx('scroll-mt-20', HEADING_STYLE[level - 1])}>{inline(heading[2], links)}</H>);
      i++;
      continue;
    }
    if (heading) { blocks.push(<div key={i} dir="auto" className="font-semibold text-ink">{inline(heading[2])}</div>); i++; continue; }
    if (!line.trim()) { i++; continue; }
    const para: string[] = [];
    for (para.push(lines[i++]); i < lines.length && lines[i].trim() && !blockStart.test(lines[i]); i++) para.push(lines[i]);
    // A soft line break in a document is a space, as on GitHub; text from a model keeps its lines.
    const joined = para.map((l) => (links ? l.replace(/^>\s?/, '') : l)).join(links ? ' ' : '\n');
    blocks.push(links && line.startsWith('>')
      ? <p key={i} dir="auto" className="border-s border-rule-strong ps-3 text-muted">{inline(joined, links)}</p>
      : <p key={i} dir="auto">{inline(joined, links)}</p>);
  }
  // Each block takes its own direction, so one Arabic line does not turn the English paragraphs around it.
  return <div className={cx('space-y-2 text-start break-words whitespace-pre-line', className)}>{blocks}</div>;
}
