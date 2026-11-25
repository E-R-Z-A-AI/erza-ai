import { ALL_MODULES } from './index.ts';

const REASONS = new Map(ALL_MODULES.flatMap((m) => (m.traits.exportable ? [] : [[m.spec.type, m.traits.reason] as const])));

export const notShippedReason = (type: string): string => REASONS.get(type) ?? 'the runner has no step for it';

const BLOCKERS = new Map(ALL_MODULES.flatMap((m) => (m.traits.exportBlocker ? [[m.spec.type, m.traits.exportBlocker] as const] : [])));

export const exportBlockerOf = (node: { type: string; config?: unknown }): string | null => BLOCKERS.get(node.type)?.(node.config ?? {}) ?? null;
