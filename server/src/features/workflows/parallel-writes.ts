import type { PersonaDeniable } from '../../../../contracts/personas.ts';

export const PARALLEL_WRITE = 'Items that write cannot run side by side without a copy of their own: set this loop to one at a time.';

export const personaWrites = (denies: readonly PersonaDeniable[] | null | undefined): boolean => !denies || !denies.includes('write');
