import type { Ref } from 'react';
import { Markdown, type MarkdownLinks } from '../../../shared/Markdown.tsx';

// File text is untrusted: links stay words and no image is fetched, from the web or anywhere else.
const NO_LINKS: MarkdownLinks = { href: () => null, image: () => null };

export function MarkdownPreview({ text, ref }: { text: string; ref?: Ref<HTMLDivElement> }) {
  const images = (text.match(/!\[[^\]\n]*\]\([^)\s]+\)/g) ?? []).length;
  return (
    <div className="space-y-3 px-5 py-4 sm:px-7">
      <div ref={ref} className="max-w-(--read-w)">
        <Markdown text={text} links={NO_LINKS} className="text-read leading-relaxed text-ink" />
      </div>
      {images > 0 && <p className="max-w-(--read-w) border-t border-rule pt-2 text-meta text-muted">{images === 1 ? 'One image is' : `${images} images are`} named here and not loaded: a preview never fetches anything a file points to. Its caption stands in its place.</p>}
    </div>
  );
}
