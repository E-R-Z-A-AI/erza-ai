import type { AnswerFormat, Knowledge } from '../../../../../../contracts/workflow-agent.ts';
import type { FormProps } from '../forms.ts';
import { AnswerFormat as FormatEditor } from '../agent/AnswerFormat.tsx';
import { KnowledgeTab } from '../agent/KnowledgeTab.tsx';
import type { AgentConfig } from '../agent/agentModel.ts';
import type { OverrideProps } from './overrides.tsx';

// The Answer from knowledge step reuses the agent's pickers; they read and write the agent's config shape, so this adapts the one field each touches.
const asForm = ({ id, ctx }: Pick<OverrideProps, 'id' | 'ctx'>) => ({ node: id, ctx }) as unknown as FormProps;

export function SourcesField(p: OverrideProps) {
  const list = Array.isArray(p.value) ? p.value as Knowledge[] : [];
  return <KnowledgeTab plain config={{ knowledge: list } as AgentConfig} update={(c) => p.set(c.knowledge.length ? c.knowledge : undefined)} f={asForm(p)} at={() => []} />;
}

export function FormatField(p: OverrideProps) {
  const format = p.value as AnswerFormat | undefined;
  return <FormatEditor plain config={{ ...(format ? { format } : {}) } as AgentConfig} update={(c) => p.set(c.format)} f={asForm(p)} at={() => []} />;
}
