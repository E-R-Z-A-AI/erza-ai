import { BookMarked, FileText, KeyRound, ListChecks, Package, Scale, Server, Sparkles, type LucideIcon } from 'lucide-react';
import type { GraphMapKind } from '../../../../contracts/graph-map.ts';

export const viaText = (via: { label: string }[], most = 4): string => `${via.slice(0, most).map((v) => v.label).join(', ')}${via.length > most ? ` and ${via.length - most} more` : ''}`;

export const NARROW = '(max-width: 1023px)';

export const LOOK: Partial<Record<GraphMapKind, { icon: LucideIcon; tint: string; label: string; plural: string }>> = {
  spec: { icon: FileText, tint: 'var(--cat-start)', label: 'Spec', plural: 'Specs' },
  decision: { icon: Scale, tint: 'var(--cat-ai)', label: 'Decision', plural: 'Decisions' },
  task: { icon: ListChecks, tint: 'var(--cat-tools)', label: 'Task', plural: 'Tasks' },
  library: { icon: Package, tint: 'var(--cat-data)', label: 'Library', plural: 'Frameworks and libraries' },
  service: { icon: Server, tint: 'var(--cat-tools)', label: 'Service', plural: 'Services' },
  env: { icon: KeyRound, tint: 'var(--cat-human)', label: 'Setting', plural: 'Settings' },
  remembered: { icon: BookMarked, tint: 'var(--cat-human)', label: 'Remembered', plural: 'Remembered' },
  memory: { icon: Sparkles, tint: 'var(--cat-time)', label: 'Summary', plural: 'Summary (a guess)' },
};
export const DETAIL_ORDER: GraphMapKind[] = ['spec', 'decision', 'task', 'library', 'service', 'env', 'remembered', 'memory'];
