import type { KnowledgeMapLevel, KnowledgeMapNode, KnowledgeMapPart } from '../../../../../contracts/api.ts';
import { folderOf, nameOf } from './look.ts';
import { partName, relativeTo } from './naming.ts';

export type Cell = { key: string; part: KnowledgeMapPart; file?: undefined } | { key: string; file: KnowledgeMapNode; part?: undefined };
export interface Label { prefix: string; name: string }
export interface CellGroup { name: string; items: { item: Cell; weight: number; label: Label }[] }

// Below linear so a one-file folder keeps room for its name beside a two-hundred-file one; every label states the count.
export const weightOf = (files: number) => files ** 0.7;

const split = (path: string): Label => ({ prefix: path.slice(0, path.lastIndexOf('/') + 1), name: path.slice(path.lastIndexOf('/') + 1) });

// Parts that share a first folder are drawn together under its name, so "server/src/features" sits beside
// "server/src/shared" and their connection is short; files stand alone. floor: the least share of the area a part gets.
export function cellGroups(level: KnowledgeMapLevel, floor = 0): CellGroup[] {
  const groups = new Map<string, CellGroup>();
  for (const part of level.parts) {
    const full = partName(level.path, part);
    const head = part.own && part.path === '.' ? '' : full.split('/')[0];
    const group = groups.get(head) ?? { name: `${head}/`, items: [] };
    group.items.push({ item: { key: part.key, part }, weight: weightOf(part.files), label: split(full) });
    groups.set(head, group);
  }
  for (const g of groups.values()) {
    if (g.items.length < 2) continue;
    for (const i of g.items) {
      const head = g.name.slice(0, -1);
      const rest = i.item.part!.own && partName(level.path, i.item.part!) === head ? '' : partName(level.path, i.item.part!).slice(head.length + 1);
      i.label = rest ? split(rest) : { prefix: '', name: 'own files' };
    }
  }
  const raw = [...groups.values()].flatMap((g) => g.items);
  const least = raw.reduce((s, i) => s + i.weight, level.files.length) * floor;
  for (const i of raw) i.weight = Math.max(i.weight, least);
  const files = new Map<string, CellGroup>();
  for (const file of level.files) {
    const folder = folderOf(file.path);
    const name = folder === level.path || level.path.endsWith('/*') ? 'files here' : `${relativeTo(level.path, folder)}/`;
    const group = files.get(name) ?? { name, items: [] };
    group.items.push({ item: { key: file.path, file }, weight: 1, label: { prefix: '', name: nameOf(file.path) } });
    files.set(name, group);
  }
  // Files under one folder need no heading; from several folders they are drawn under each folder's name.
  const fileGroups = files.size > 1 ? [...files.values()] : [...files.values()].flatMap((g) => g.items.map((i) => ({ name: '', items: [i] })));
  const total = (g: CellGroup) => g.items.reduce((s, i) => s + i.weight, 0);
  for (const g of groups.values()) g.items.sort((a, b) => b.weight - a.weight || a.item.key.localeCompare(b.item.key));
  return [...groups.values(), ...fileGroups].sort((a, b) => total(b) - total(a) || a.name.localeCompare(b.name) || a.items[0].item.key.localeCompare(b.items[0].item.key));
}
