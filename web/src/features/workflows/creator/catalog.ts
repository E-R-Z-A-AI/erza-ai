import type { LucideIcon } from 'lucide-react';
import type { NodeInfo, WorkflowPreset } from '../../../../../contracts/workflows.ts';
import { stepName } from '../model.ts';
import { CATEGORIES, categoryOf, iconOf, type CreatorCategory } from './categories.ts';

export interface CreatorEntry {
  key: string;
  kind: 'step' | 'preset';
  type: string;
  name: string;
  hint: string;
  group: CreatorCategory;
  icon: LucideIcon;
  service: string | null;
  preset: WorkflowPreset | null;
  info: NodeInfo;
}
export interface CreatorGroup { category: CreatorCategory; entries: CreatorEntry[] }

export function buildEntries(infos: NodeInfo[], presets: WorkflowPreset[] = []): CreatorEntry[] {
  const steps = infos.map((info): CreatorEntry => ({
    key: info.type, kind: 'step', type: info.type, name: stepName(info.type), hint: info.help.summary, group: categoryOf(info.type, info.category),
    icon: iconOf(info.type, info.category), service: null, preset: null, info,
  }));
  const tools = CATEGORIES.find((c) => c.id === 'tools')!;
  const ready = presets.flatMap((p): CreatorEntry[] => {
    const info = infos.find((i) => i.type === p.type);
    return info ? [{ key: `preset:${p.id}`, kind: 'preset', type: p.type, name: p.title, hint: p.summary, group: tools, icon: iconOf(p.type, 'tool'), service: p.service, preset: p, info }] : [];
  });
  return [...steps, ...ready];
}

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

// Every word must appear somewhere in the entry; a name that starts with the first word comes first, then one that contains it.
export function search(entries: CreatorEntry[], query: string): CreatorEntry[] {
  const need = words(query);
  if (!need.length) return entries;
  const rank = (e: CreatorEntry) => {
    const name = `${e.service ?? ''} ${e.name}`.toLowerCase().trim();
    return name.startsWith(need[0]) ? 0 : name.includes(need[0]) ? 1 : 2;
  };
  return entries
    .map((e, i) => ({ e, i, hay: `${e.service ?? ''} ${e.name} ${e.type} ${e.hint}`.toLowerCase() }))
    .filter((x) => need.every((w) => x.hay.includes(w)))
    .map((x) => ({ ...x, r: rank(x.e) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.e);
}

export function groups(entries: CreatorEntry[]): CreatorGroup[] {
  const by = new Map<string, CreatorGroup>();
  for (const e of entries) {
    const g = by.get(e.group.id) ?? { category: e.group, entries: [] };
    g.entries.push(e);
    by.set(e.group.id, g);
  }
  const rank = (id: string) => { const at = CATEGORIES.findIndex((c) => c.id === id); return at < 0 ? CATEGORIES.length : at; };
  return [...by.values()].sort((a, b) => rank(a.category.id) - rank(b.category.id) || a.category.title.localeCompare(b.category.title));
}

// Within a group the plain steps come first, then ready-made service steps under each service's name.
export function services(entries: CreatorEntry[]): { service: string | null; entries: CreatorEntry[] }[] {
  const plain = entries.filter((e) => !e.service);
  const named = [...new Set(entries.flatMap((e) => (e.service ? [e.service] : [])))].sort((a, b) => a.localeCompare(b));
  return [...(plain.length ? [{ service: null, entries: plain }] : []), ...named.map((service) => ({ service, entries: entries.filter((e) => e.service === service) }))];
}

export const recentOf = (entries: CreatorEntry[], keys: string[]): CreatorEntry[] => keys.flatMap((k) => entries.find((e) => e.key === k) ?? []);

export const remember = (keys: string[], key: string, max: number): string[] => [key, ...keys.filter((k) => k !== key)].slice(0, max);
