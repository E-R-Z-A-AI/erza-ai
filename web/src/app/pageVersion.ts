const read = async (): Promise<string | null> => {
  try {
    const r = await fetch('/build.json', { cache: 'no-store' });
    return r.ok ? ((await r.json()) as { builtAt?: unknown }).builtAt as string ?? null : null;
  } catch { return null; }
};
const loaded = read();

// After an update the bridge serves a newer page: the code running here is then old and its screen files may be gone.
export async function pageIsStale(): Promise<boolean> {
  const [then, now] = await Promise.all([loaded, read()]);
  return typeof then === 'string' && typeof now === 'string' && then !== now;
}
