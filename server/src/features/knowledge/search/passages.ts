import type { Unit } from './units.ts';

// locations: one per line of text, so a match anywhere in the passage can say where it sits.
export interface Passage { text: string; locations: string[] }

// Consecutive units of one group, joined up to the passage size and preferably cut at a blank line; a unit longer
// than the size is cut into pieces.
export function toPassages(units: Unit[], size: number): Passage[] {
  const out: Passage[] = [];
  let current: { parts: string[]; locations: string[]; length: number; group: string } | null = null;
  const flush = () => {
    if (current) out.push({ text: current.parts.join('\n'), locations: current.locations });
    current = null;
  };
  for (const unit of units) {
    const text = unit.text.replace(/\r?\n/g, ' ');
    if (!text.trim()) {
      if (current && current.length > size / 2) flush();
      else if (current) { current.parts.push(''); current.locations.push(unit.location); }
      continue;
    }
    for (let at = 0; at < text.length; at += size) {
      const piece = text.slice(at, at + size);
      if (current && (current.group !== unit.group || current.length + piece.length > size)) flush();
      current ??= { parts: [], locations: [], length: 0, group: unit.group };
      current.parts.push(piece);
      current.locations.push(unit.location);
      current.length += piece.length + 1;
    }
  }
  flush();
  return out;
}
