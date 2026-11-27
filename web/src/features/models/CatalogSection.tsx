import { useState } from 'react';
import type { CatalogEntry, CatalogResponse, CatalogRuntime } from '../../../../contracts/api.ts';
import { hasWords } from '../../shared/searchWords.ts';
import { settings } from '../../shared/settings.ts';
import { Button, Notice, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const unknown = 'unknown';
const RUNTIME_NAME: Record<CatalogRuntime, string> = { api: 'a model service', claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', agy: 'Antigravity CLI', grok: 'Grok Build', acp: 'ACP agents' };
const PROVIDER_NAME: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', gemini: 'Google Gemini', xai: 'xAI', ollama: 'Ollama' };
const yesNo = (v: boolean | null) => (v === null ? unknown : v ? 'yes' : 'no');
const money = (e: CatalogEntry) => (e.price ? `${e.price.inPerM ?? unknown} in / ${e.price.outPerM ?? unknown} out per 1M` : unknown);

export function CatalogSection({ words }: { words: string }) {
  const { data, error } = useResource<CatalogResponse>('/api/models/catalog');
  const [all, setAll] = useState(false);
  if (error) return <Notice tone="bad" title="The model catalog did not load">{error}</Notice>;
  if (!data) return null;
  const entries = data.entries.filter((e) => hasWords(`${e.id} ${(e.aliases ?? []).join(' ')} ${e.provider} ${PROVIDER_NAME[e.provider] ?? ''} ${e.runtimes.map((r) => RUNTIME_NAME[r]).join(' ')} ${e.tier ?? ''}`, words));
  return (
    <Panel label="Model catalog" title="Model catalog">
      <p className="border-b border-rule px-4 py-2.5 text-body text-muted">
        What each known model can do. A blank is unknown, not zero. Add or change entries in your catalog file in the data folder.
      </p>
      {data.problem && <Notice tone="bad" title="Catalog file not used">{data.problem}</Notice>}
      <ul className="divide-y divide-rule">
        {(all || words ? entries : entries.slice(0, settings.catalogRowsShown)).map((e) => (
          <li key={`${e.provider}/${e.id}`} className="px-4 py-2.5 text-body">
            <p className="font-medium text-ink">{e.id} <span className="font-normal text-muted">{PROVIDER_NAME[e.provider] ?? e.provider}{e.local ? ', on this computer' : ''}</span></p>
            <p className="text-meta text-muted">
              Runs in {e.runtimes.map((r) => RUNTIME_NAME[r]).join(', ') || unknown}. Context {e.contextTokens?.toLocaleString() ?? unknown}. Tools {yesNo(e.toolCalling)}. Images {yesNo(e.vision)}. Caching {yesNo(e.caching)}.
              {' '}Effort {e.effort?.join(', ') ?? unknown}. Price {money(e)}.
            </p>
            <p className="text-meta text-faint">
              {e.source.startsWith('http') ? <a href={e.source} target="_blank" rel="noreferrer" className="underline">Source</a> : `Source: ${e.source || unknown}`}
              {e.checkedAt ? `, checked ${e.checkedAt}` : ', not re-checked'}
            </p>
          </li>
        ))}
      </ul>
      {!!words && !entries.length && <p className="px-4 py-4 text-body text-muted">No setting matches. Try fewer words.</p>}
      {!all && !words && data.entries.length > settings.catalogRowsShown && (
        <div className="border-t border-rule px-4 py-2.5"><Button tone="quiet" onClick={() => setAll(true)}>Show all {data.entries.length} models</Button></div>
      )}
    </Panel>
  );
}
