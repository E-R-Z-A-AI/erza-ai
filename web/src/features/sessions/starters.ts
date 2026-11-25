import type { ProjectItem, ProjectKind } from '../../../../contracts/api.ts';

export interface Starter { label: string; prompt: string }

interface Source { kind: ProjectKind; items: ProjectItem[]; goals?: string; changedFiles?: number | null }

function openers(p: Source): Starter[] {
  const goals = p.goals?.trim() ? [{ label: 'Plan the next step toward this project\'s goals', prompt: `Read this project's goals and suggest the next three steps: ${p.goals.trim()}` }] : [];
  if (p.kind === 'general') return [...goals, { label: 'Tell me what is in this folder', prompt: 'Read this folder and tell me what is in it, in a few lines.' }, { label: 'Suggest what to do next here', prompt: 'Look through this folder and suggest what to do next, most useful first.' }];
  const changes = p.changedFiles ? [{ label: `Review my ${p.changedFiles} uncommitted ${p.changedFiles === 1 ? 'change' : 'changes'}`, prompt: 'Review my uncommitted changes: what they do, anything risky, and what is missing.' }] : [];
  return [...changes, ...goals,
    { label: 'Explain how this repository is put together', prompt: 'Explain how this repository is put together: its parts, how they connect, and where to start reading.' },
    { label: 'Find the riskiest code to look at first', prompt: 'Find the code in this repository most likely to break or hide a bug, and say why, most risky first. Change nothing.' }];
}

// Drawn from what this person already keeps, taking an open item and a skill in turn; openers about this project fill any gap.
export function starters(project: Source, skills: { name: string; description: string }[], limit: number): Starter[] {
  const fromItems = project.items.filter((i) => !i.done).map((i) => ({ label: i.text, prompt: `Work on this open item: ${i.text}` }));
  const fromSkills = skills.map((s) => ({ label: `Use ${s.name}${s.description ? `: ${s.description}` : ''}`, prompt: `Use the ${s.name} skill to ` }));
  const mixed = Array.from({ length: Math.max(fromItems.length, fromSkills.length) }, (_, i) => [fromItems[i], fromSkills[i]]).flat().filter((s): s is Starter => !!s);
  return [...mixed, ...openers(project)].slice(0, limit);
}
