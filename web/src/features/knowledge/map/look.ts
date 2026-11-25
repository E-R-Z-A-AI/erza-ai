import type { KnowledgeEdgeKind } from '../../../../../contracts/api.ts';
import { type FileKindId, kindOf } from '../../../shared/fileKind.ts';

export const FILE_COLOUR: Record<FileKindId, string> = {
  code: 'var(--line-1)', document: 'var(--line-2)', data: 'var(--line-5)', media: 'var(--line-4)', binary: 'var(--line-7)', other: 'var(--neutral)',
};
export const colourOf = (type: string) => FILE_COLOUR[kindOf(type).id];

export const LINK_KINDS: KnowledgeEdgeKind[] = ['imports', 'link', 'meaning', 'entity'];

// One word each way for links with a direction; dash patterns tell the kinds apart without colour.
export const LINK: Record<KnowledgeEdgeKind, { label: string; out: string; in: string; hint: string; dash: string; colour: string }> = {
  imports: { label: 'Uses', out: 'Uses', in: 'Is used by', hint: "One file's code uses the other, read from the code without running it", dash: '', colour: 'var(--muted)' },
  link: { label: 'Mentions', out: 'Mentions', in: 'Is mentioned by', hint: 'One file links to the other or names its path', dash: '7 4', colour: 'var(--line-3)' },
  meaning: { label: 'Similar in meaning', out: 'Similar in meaning', in: 'Similar in meaning', hint: 'Their passages say similar things, judged by the embeddings model', dash: '1.5 4', colour: 'var(--line-6)' },
  entity: { label: 'Has the same name in it', out: 'Has the same names in it', in: 'Has the same names in it', hint: 'Both hold the same rare name, e-mail, tag, date or amount, found by pattern', dash: '9 3 1.5 3', colour: 'var(--line-8)' },
};

export const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1) || p;
export const folderOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.');
