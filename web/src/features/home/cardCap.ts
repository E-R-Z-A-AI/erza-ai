const MAX_OPTIONS = 5;

// Never drops a choice silently: past the cap, the card keeps its first choices and the dismiss, and Open shows every one.
export function capped<T extends { note: string }>(options: T[], tail: T[], opening: T): T[] {
  if (options.length + tail.length <= MAX_OPTIONS) return [...options, ...tail];
  const room = MAX_OPTIONS - tail.length - 1;
  const hidden = options.length - room;
  return [...options.slice(0, room), { ...opening, note: `Shows all the choices, ${hidden} more than here.` }, ...tail];
}
