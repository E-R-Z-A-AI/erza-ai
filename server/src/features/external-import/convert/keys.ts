const ID_CHARS = 64;

// External name -> step id: non-word runs become _, a letter comes first, unique ignoring case so the lower-case state keys stay unique too.
export function stepIds(names: readonly string[], taken: readonly string[] = []): Map<string, string> {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  const ids = new Map<string, string>();
  for (const name of names) {
    let base = name.replace(/\W+/g, '_').replace(/^_+|_+$/g, '') || 'step';
    if (!/^[A-Za-z]/.test(base)) base = `n_${base}`;
    base = base.slice(0, ID_CHARS);
    let id = base;
    for (let i = 2; used.has(id.toLowerCase()); i++) id = `${base.slice(0, ID_CHARS - String(i).length - 1)}_${i}`;
    used.add(id.toLowerCase());
    ids.set(name, id);
  }
  return ids;
}

export const stateKeyOf = (id: string): string => id.toLowerCase();

export const uniqueId = (wanted: string, ids: Iterable<string>): string => {
  const used = new Set([...ids].map((x) => x.toLowerCase()));
  let id = wanted;
  for (let i = 2; used.has(id.toLowerCase()); i++) id = `${wanted}_${i}`;
  return id;
};
