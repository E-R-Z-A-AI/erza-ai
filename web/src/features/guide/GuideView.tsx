import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { GuidePageResponse, GuidePagesResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Markdown } from '../../shared/Markdown.tsx';
import { settings } from '../../shared/settings.ts';
import { Bidi, Filter, Notice, PageHeader, SearchInput, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { addressOf, guideLinks, readAddress } from './links.ts';
import { outlineOf } from './outline.ts';
import { searchGuide } from './search.ts';

export const GUIDE_START = 'getting-started';

function useAddress() {
  const [address, setAddress] = useState(() => readAddress(window.location.hash));
  useEffect(() => {
    const onHash = () => setAddress(readAddress(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return address;
}

export function GuideView() {
  const { slug: asked, anchor } = useAddress();
  const slug = asked ?? GUIDE_START;
  const list = useResource<GuidePagesResponse>('/api/guide');
  const doc = useResource<GuidePageResponse>(`/api/guide/${encodeURIComponent(slug)}`);
  const pages = useMemo(() => list.data?.pages ?? [], [list.data]);
  const [query, setQuery] = useState('');
  const [texts, setTexts] = useState<Record<string, string> | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    if (!query.trim() || texts || !pages.length) return;
    let gone = false;
    Promise.all(pages.map((p) => api<GuidePageResponse>(`/api/guide/${p.slug}`).then((r) => [p.slug, r.text] as const, () => [p.slug, ''] as const)))
      .then((all) => { if (!gone) setTexts(Object.fromEntries(all)); }, (e: Error) => { if (!gone) setSearchError(e.message); });
    return () => { gone = true; };
  }, [query, texts, pages]);

  const loaded = doc.data?.page.slug === slug ? doc.data : null;
  useEffect(() => {
    if (!loaded) return;
    const target = anchor ? document.getElementById(anchor) : null;
    if (target) target.scrollIntoView({ block: 'start' });
    else window.scrollTo({ top: 0 });
  }, [loaded, anchor]);

  const hits = useMemo(() => (texts ? searchGuide(query, pages, texts, settings.guideSearchResults) : []), [query, pages, texts]);
  const groups = useMemo(() => [...new Set(pages.map((p) => p.group))].map((g) => ({ group: g, pages: pages.filter((p) => p.group === g) })), [pages]);
  const at = pages.findIndex((p) => p.slug === slug);
  const [prev, next] = [pages[at - 1], at >= 0 ? pages[at + 1] : undefined];

  const [first, ...rest] = (loaded?.text ?? '').replace(/\r\n/g, '\n').split('\n');
  const title = first?.startsWith('# ') ? first.slice(2) : loaded?.page.title;
  const body = first?.startsWith('# ') ? rest.join('\n') : loaded?.text ?? '';
  const links = useMemo(() => (loaded ? guideLinks(loaded.page, pages) : undefined), [loaded, pages]);
  const outline = useMemo(() => outlineOf(body), [body]);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[17rem_minmax(0,1fr)] xl:grid-cols-[17rem_minmax(0,1fr)_11rem] xl:gap-8">
      <aside aria-label="Guide topics" className="min-w-0 space-y-4 lg:sticky lg:top-8 lg:max-h-[calc(100dvh-4rem)] lg:self-start lg:overflow-y-auto lg:p-1">
        <div className="flex"><SearchInput value={query} onChange={setQuery} placeholder="Search the guide" label="Search the guide" /></div>
        {list.error && <Notice tone="bad" title="The guide did not load">{list.error}</Notice>}
        {query.trim() ? (
          <div role="region" aria-live="polite" aria-label="Search results" className="space-y-1">
            {searchError && <Notice tone="bad" title="Search did not work">{searchError}</Notice>}
            {!texts && !searchError && <p role="status" className="px-1 text-meta text-muted">Reading the guide…</p>}
            {texts && !hits.length && <p className="px-1 text-meta text-muted">Nothing in the guide matches every word.</p>}
            {hits.length > 0 && <p className="px-1 text-caption font-semibold text-faint">{hits.length === settings.guideSearchResults ? `First ${hits.length} matches` : `${hits.length} match${hits.length === 1 ? '' : 'es'}`}</p>}
            <ul className="space-y-0.5">
              {hits.map((h) => (
                <li key={`${h.page.slug}#${h.anchor}`}>
                  <a href={addressOf(h.page.slug, h.anchor)} className="block rounded-box px-2.5 py-2 no-underline transition-colors hover:bg-raised">
                    <span className="block text-body font-medium text-ink">{h.page.title}{h.heading !== h.page.title && <span className="font-normal text-muted"> · <Bidi>{h.heading}</Bidi></span>}</span>
                    {h.snippet && <Bidi as="span" className="mt-0.5 line-clamp-2 text-meta text-muted">{h.snippet}</Bidi>}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <Filter label="Topic" className="lg:hidden" all={null} value={slug} onChange={(s) => { window.location.hash = addressOf(s); }}
              options={groups.map((g) => ({ group: g.group, options: g.pages.map((p) => ({ value: p.slug, label: p.title })) }))} />
            <nav aria-label="Guide pages" className="hidden space-y-5 lg:block">
              {groups.map((g) => (
                <div key={g.group}>
                  <h2 className="px-2.5 pb-1.5 text-caption font-semibold text-faint">{g.group}</h2>
                  <ul className="space-y-px">
                    {g.pages.map((p) => {
                      const here = p.slug === slug;
                      return (
                        <li key={p.slug}>
                          <a href={addressOf(p.slug)} aria-current={here ? 'page' : undefined}
                            className={cx('relative block rounded-box px-2.5 py-1.5 text-body no-underline transition-colors', here ? 'bg-live-soft font-medium text-ink' : 'text-muted hover:bg-raised hover:text-ink')}>
                            {here && <span aria-hidden className="absolute inset-y-1.5 start-0 w-px bg-live" />}
                            {p.title}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>
          </>
        )}
      </aside>

      <article className="min-w-0 max-w-[76ch]">
        {doc.error && doc.data?.page.slug !== slug && (
          <Notice tone="bad" title="This guide page did not load">{doc.error} <a href={addressOf(GUIDE_START)}>Open Getting started</a></Notice>
        )}
        {!loaded && !doc.error && <p role="status" className="text-body text-muted">Loading the guide…</p>}
        {loaded && (
          <>
            <PageHeader title={<Bidi>{title}</Bidi>} sub={loaded.page.group} />
            <Markdown text={body} links={links} className="mt-6 text-read leading-relaxed text-ink" />
            <nav aria-label="More of the guide" className="mt-12 grid grid-cols-1 gap-3 border-t border-rule pt-5 sm:grid-cols-2">
              {prev ? <a href={addressOf(prev.slug)} className="surface group flex items-center gap-3 rounded-panel px-4 py-3 no-underline"><ArrowLeft aria-hidden className="size-4 text-faint group-hover:text-live" /><span><span className="block text-caption text-faint">Previous</span><span className="text-body font-medium text-ink">{prev.title}</span></span></a> : <span />}
              {next && <a href={addressOf(next.slug)} className="surface group flex items-center justify-end gap-3 rounded-panel px-4 py-3 text-end no-underline"><span><span className="block text-caption text-faint">Next</span><span className="text-body font-medium text-ink">{next.title}</span></span><ArrowRight aria-hidden className="size-4 text-faint group-hover:text-live" /></a>}
            </nav>
          </>
        )}
      </article>

      {loaded && outline.length > 1 && (
        <nav aria-label="On this page" className="hidden min-w-0 xl:sticky xl:top-8 xl:block xl:max-h-[calc(100dvh-4rem)] xl:self-start xl:overflow-y-auto">
          <h2 className="pb-1.5 text-caption font-semibold text-faint">On this page</h2>
          <ul className="space-y-px border-s border-rule">
            {outline.map((o) => (
              <li key={o.anchor}>
                <a href={addressOf(slug, o.anchor)} aria-current={anchor === o.anchor ? 'location' : undefined}
                  className={cx('-ms-px block border-s py-1 text-meta no-underline transition-colors', o.level === 3 ? 'ps-6' : 'ps-3',
                    anchor === o.anchor ? 'border-live text-ink' : 'border-transparent text-muted hover:text-ink')}>
                  <Bidi>{o.title}</Bidi>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
