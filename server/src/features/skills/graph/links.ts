import fs from 'node:fs';
import type { SkillSummary } from '../../../../../contracts/api.ts';
import { parseSkillHead } from '../frontmatter.ts';
import { type GraphEntry, SkillGraph } from './graph.ts';

function readStart(file: string, chars: number): string {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(chars);
    return buffer.toString('utf8', 0, fs.readSync(fd, buffer, 0, chars, 0));
  } finally { fs.closeSync(fd); }
}

export function entryOf(skill: SkillSummary, text: string): GraphEntry {
  const head = parseSkillHead(text);
  return { id: skill.id, name: skill.name, collection: skill.collection, body: head.body, metadata: { ...head.fields, ...head.metadata } };
}

export function graphEntry(skill: SkillSummary, chars: number): GraphEntry {
  try { return entryOf(skill, readStart(skill.path, chars)); } catch { return { id: skill.id, name: skill.name, collection: skill.collection, body: '', metadata: {} }; }
}

// One graph per library scan, from the text that scan already read: opening every SKILL.md again was the cost of opening one skill.
export class SkillGraphCache {
  private readonly entry: (skill: SkillSummary) => GraphEntry;
  private readonly seen = new WeakMap<SkillSummary[], SkillGraph>();

  constructor(entry: (skill: SkillSummary) => GraphEntry) { this.entry = entry; }

  graph(skills: SkillSummary[]): SkillGraph {
    let graph = this.seen.get(skills);
    if (!graph) { graph = new SkillGraph(skills.map(this.entry)); this.seen.set(skills, graph); }
    return graph;
  }
}
