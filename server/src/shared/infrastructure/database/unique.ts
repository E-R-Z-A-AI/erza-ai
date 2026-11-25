const UNIQUE_VIOLATION = '23505';

export const isUniqueViolation = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === UNIQUE_VIOLATION;

// For a check-then-insert: when a concurrent insert wins, the retry's check finds its row. Not for statements already safe by ON CONFLICT.
export async function retryOnUniqueViolation<T>(work: () => Promise<T>, attempts = 3): Promise<T> {
  for (let n = 1; ; n++) {
    try { return await work(); } catch (e) { if (!isUniqueViolation(e) || n >= attempts) throw e; }
  }
}
