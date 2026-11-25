import type { SkillSummary } from '../../../../../contracts/api.ts';
import { foldedTerms } from '../../../shared/text.ts';

type Candidate = Pick<SkillSummary, 'name' | 'description' | 'scope' | 'projectId' | 'collection'> & { origin?: SkillSummary['origin'] };

// Trigger boilerplate every description starts with says nothing about the job.
const BOILERPLATE = new Set(['when', 'user', 'users', 'wants', 'asks', 'this', 'that', 'with', 'from', 'skill', 'skills', 'also', 'such', 'like', 'into', 'your', 'about']);
const terms = (text: string) => new Set(foldedTerms(text).filter((t) => t.length > 3 && !BOILERPLATE.has(t)));

const AGENTS = ['claude', 'codex', 'gemini', 'cursor', 'copilot'];
const agentsIn = (text: string) => AGENTS.filter((a) => text.toLowerCase().includes(a)).join();

export function purposeSimilarity(a: string, b: string): number {
  const [x, y] = [terms(a), terms(b)];
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared ? shared / (x.size + y.size - shared) : 0;
}

// Null when merging is sensible; otherwise why not. A minimum of 0 checks only what must never be merged, for a merge the person asked for.
// Identical copies never get here: the library shows them as one skill.
export function mergeBlocker(skills: Candidate[], minPurposeSimilarity: number): string | null {
  const readOnly = skills.find((s) => s.scope === 'plugin' || s.origin);
  if (readOnly) return `${readOnly.name} is managed by ${readOnly.origin ? 'a pack' : 'a plugin'} and cannot be edited here.`;
  const repos = new Set(skills.filter((s) => s.scope === 'project').map((s) => s.projectId));
  if (repos.size > 1) return 'These live in different repositories and are kept apart on purpose.';
  if (minPurposeSimilarity <= 0) return null;
  if (new Set(skills.map((s) => agentsIn(s.description)).filter(Boolean)).size > 1) return 'They are written for different agents on purpose.';
  for (let i = 0; i < skills.length; i++) {
    for (let j = i + 1; j < skills.length; j++) {
      if (purposeSimilarity(skills[i].description, skills[j].description) < minPurposeSimilarity) return `${skills[i].name} and ${skills[j].name} do different jobs.`;
    }
  }
  return null;
}
