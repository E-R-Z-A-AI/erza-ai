import { useEffect, useState } from 'react';
import type { SessionSearchResponse, SessionSpeaker } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';

interface Filters { projectId?: string | null; who?: SessionSpeaker | null; limit?: number }

// Messages of past conversations matching the query; asked again while the index is still being built.
// The last answer stays shown while a new one loads, so results do not flicker as the person types.
export function useMessageSearch(query: string, { projectId, who, limit }: Filters) {
  const q = query.trim();
  const params = q ? new URLSearchParams({ q, ...(projectId ? { projectId } : {}), ...(who ? { who } : {}), ...(limit ? { limit: String(limit) } : {}) }).toString() : '';
  const [state, setState] = useState<{ params: string; data: SessionSearchResponse | null; error: string | null }>({ params: '', data: null, error: null });
  useEffect(() => {
    if (!params) { setState({ params: '', data: null, error: null }); return; }
    const abort = new AbortController();
    const ask = () => api<SessionSearchResponse>(`/api/session-search?${params}`, { signal: abort.signal }).then((data) => {
      setState({ params, data, error: null });
      if (data.indexing) timer = setTimeout(ask, settings.messageSearchPollMs);
    }, (e: Error) => { if (e.name !== 'AbortError') setState({ params, data: null, error: e.message }); });
    let timer = setTimeout(ask, settings.searchDebounceMs);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [params]);
  return { data: params ? state.data : null, error: state.params === params ? state.error : null, loading: params !== '' && state.params !== params };
}
