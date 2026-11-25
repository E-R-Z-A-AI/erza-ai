import { useState } from 'react';
import { readDraft, saveDraft, withSources, type Source } from '../../shared/draft.ts';

export interface Sources { list: Source[]; toggle: (path: string) => void; remove: (path: string) => void; clear: () => void; compose: (text: string) => string }

const parse = (raw: string): Source[] => { try { return raw ? JSON.parse(raw) as Source[] : []; } catch { return []; } };

// Files picked for the next message, kept beside its draft; they join the message only as it is sent.
export function useSources(scope: string): Sources {
  const key = `sources:${scope}`;
  const [list, setList] = useState(() => parse(readDraft(key)));
  const keep = (next: Source[]) => { setList(next); saveDraft(key, next.length ? JSON.stringify(next) : ''); };
  const remove = (path: string) => keep(list.filter((s) => s.path !== path));
  return {
    list, remove,
    toggle: (path) => (list.some((s) => s.path === path) ? remove(path) : keep([...list, { path }])),
    clear: () => keep([]),
    compose: (text) => withSources(text, list),
  };
}
