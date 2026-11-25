import type { MemoryBasis, MemoryProposal } from '../../../../contracts/api.ts';

const SOURCE_NAME = { chatgpt: 'ChatGPT', claude: 'Claude' } as const;
const RULE_BECAUSE = {
  decision: 'Your own sentence said it was decided.',
  preference: 'Your own sentence said it should always or never be so.',
  lesson: 'Your own sentence marked it as something to keep.',
  fact: 'You asked ERZA to remember it.',
} as const;

export function becauseOf(p: Pick<MemoryProposal, 'source' | 'kind' | 'from' | 'confidence' | 'importedFrom'>): string {
  if (p.source === 'rule') return RULE_BECAUSE[p.kind];
  if (p.source === 'import') return `Picked from your own messages in a ${SOURCE_NAME[p.importedFrom ?? 'chatgpt']} export.`;
  const sure = `${Math.round(p.confidence * 100)}% sure`;
  return p.from === 'reply' ? `The chat model took it from the agent's reply (${sure}).` : `The chat model judged your words worth keeping (${sure}).`;
}

export const basisOf = (p: MemoryProposal): MemoryBasis => ({
  by: p.source, because: p.because ?? becauseOf(p), ...(p.quote ? { quote: p.quote } : {}), ...(p.from ? { from: p.from } : {}),
  ...(p.sessionTitle ? { sessionTitle: p.sessionTitle } : {}), ...(p.sessionProjectId ? { sessionProjectId: p.sessionProjectId } : {}), ...(p.seen ? { seen: p.seen } : {}),
});
