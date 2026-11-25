export const TYPED_KINDS = ['yes_no', 'choice', 'score'] as const;
export type TypedKind = (typeof TYPED_KINDS)[number];
export const UNSURE = 'unsure';

export function typedPorts(c: { kind?: TypedKind; choices?: readonly string[] }): { in: string[]; out: string[] } {
  const out = c.kind === 'choice' ? [...(c.choices ?? []), UNSURE] : c.kind === 'score' ? ['next'] : ['yes', 'no', UNSURE];
  return { in: ['in'], out };
}
