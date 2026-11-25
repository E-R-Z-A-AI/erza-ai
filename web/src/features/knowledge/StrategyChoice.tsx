import { useState } from 'react';
import type { KnowledgeStrategy, KnowledgeStrategyState } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';

export const STRATEGY: Record<KnowledgeStrategy, { label: string; sentence: string }> = {
  routing: { label: 'Best matches', sentence: 'Ranks files by your words, and by meaning when embeddings are set up, and shows the best ones.' },
  graph: { label: 'Matches and their neighbours', sentence: 'Starts from the same best matches, then adds the files they import or link to, and the files that import or link to them.' },
};

// Saved on the project; agents' knowledge_search and the assistant use the same choice.
export function StrategyChoice({ projectId, state, onChanged }: { projectId: string; state: KnowledgeStrategyState; onChanged: (next: KnowledgeStrategyState) => void }) {
  const [error, setError] = useState<string | null>(null);
  const pick = async (strategy: KnowledgeStrategy) => {
    setError(null);
    try {
      await api(`/api/projects/${projectId}`, { method: 'PATCH', body: { retrieval: strategy } });
      onChanged({ ...state, strategy, chosen: strategy });
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <label className="flex items-center gap-2 text-meta text-muted">
      <span className="shrink-0">How to search</span>
      <select value={state.strategy} onChange={(e) => void pick(e.target.value as KnowledgeStrategy)} title={STRATEGY[state.strategy].sentence}
        aria-describedby={`strategy-note-${projectId}`} className="h-9 min-w-0 rounded-box border border-field bg-paper px-2.5 text-body text-ink">
        {(Object.keys(STRATEGY) as KnowledgeStrategy[]).map((s) => <option key={s} value={s}>{STRATEGY[s].label}{state.default === s ? ' (default)' : ''}</option>)}
      </select>
      <span id={`strategy-note-${projectId}`} className="sr-only">{STRATEGY[state.strategy].sentence}</span>
      {error && <span role="alert" className="text-bad">{error}</span>}
    </label>
  );
}
