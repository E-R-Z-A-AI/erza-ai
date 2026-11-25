import type { Ref } from 'react';

// The file as it is, one numbered line per row. Numbers are drawn by CSS, so the element's text is exactly the file's
// text and a selection maps to it character for character. Each line takes its own direction.
export function SourceView({ text, ref }: { text: string; ref?: Ref<HTMLPreElement> }) {
  const lines = text.split('\n');
  return (
    <pre ref={ref} tabIndex={0} aria-label="Source" className="source-lines overflow-x-auto py-3 pe-4 font-mono text-note leading-relaxed whitespace-pre-wrap text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">
      {lines.map((line, i) => <span key={i} data-n={i + 1} dir="auto" className="bidi">{line}{i < lines.length - 1 ? '\n' : ''}</span>)}
    </pre>
  );
}
