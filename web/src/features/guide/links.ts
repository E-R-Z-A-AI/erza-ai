import type { GuidePage } from '../../../../contracts/api.ts';
import type { MarkdownLinks } from '../../shared/Markdown.tsx';

export const GUIDE_ASSETS = '/guide-assets/';

export interface GuideAddress { slug: string | null; anchor: string | null }

// #/guide/<page>#<heading>: the second '#' is the heading inside the page.
export function readAddress(hash: string): GuideAddress {
  const rest = hash.replace(/^#\/?guide\/?/, '');
  if (rest === hash) return { slug: null, anchor: null };
  const [slug, anchor] = rest.split('#');
  return { slug: slug ? decodeURIComponent(slug) : null, anchor: anchor ? decodeURIComponent(anchor) : null };
}

export const addressOf = (slug: string, anchor?: string | null) => `#/guide/${slug}${anchor ? `#${anchor}` : ''}`;

// Links between docs pages become guide addresses; a link to a repository file outside docs/ stays plain text.
export function guideLinks(page: GuidePage, pages: GuidePage[]): MarkdownLinks {
  const resolve = (target: string) => {
    const url = new URL(target, `https://docs.invalid/${page.file}`);
    return { file: decodeURIComponent(url.pathname.slice(1)), anchor: url.hash.slice(1) || null, outside: url.host !== 'docs.invalid' };
  };
  return {
    href: (target) => {
      if (/^https?:\/\//.test(target)) return target;
      if (target.startsWith('#')) return addressOf(page.slug, target.slice(1));
      const { file, anchor, outside } = resolve(target);
      const found = outside ? undefined : pages.find((p) => p.file === file);
      return found ? addressOf(found.slug, anchor) : null;
    },
    image: (src) => {
      const { file, outside } = resolve(src);
      return !outside && /^assets\/[a-z0-9][a-z0-9.-]*$/i.test(file) ? GUIDE_ASSETS + file.slice('assets/'.length) : null;
    },
  };
}
