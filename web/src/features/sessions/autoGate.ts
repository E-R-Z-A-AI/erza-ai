// Auto is asked only when its answer can be used: not while a workflow decides, and not for an empty box,
// which would read as unknown work and show a pick nobody asked for.
export const autoWanted = (o: { paused: boolean; prompt: string }): boolean =>
  !o.paused && o.prompt.trim() !== '';
