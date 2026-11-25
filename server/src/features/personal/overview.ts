import type { AgentProjectView, ProjectCardSummary, ProjectItem, ProjectKind, SessionSummary } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { stripHidden } from '../../shared/scan.ts';
import { clip } from '../../shared/text.ts';

interface ProjectLike { id: string; name: string; aliases: string[]; kind: ProjectKind; description: string; goals: string; items: ProjectItem[]; addedAt: string }

// What the personal space reads of the other features, supplied by the composition root.
export interface PersonalSources {
  projects: () => ProjectLike[];
  withheld: (projectId: string) => 'paused' | 'excluded' | null;
  sessions: () => SessionSummary[];
  // The last built card of a project, null until it has been built.
  card: (projectId: string) => ProjectCardSummary | null;
}

type Limits = Pick<Config, 'personalProjectLines' | 'personalLineChars' | 'personalContextChars' | 'personalItemsShown'>;

const oneLine = (text: string) => stripHidden(text).text.replace(/\s+/g, ' ').trim();

const cardOf = (card: ProjectCardSummary | null): ProjectCardSummary | null => (card ? { ...card, about: oneLine(card.about) } : null);

// A project the person excluded from memory stays out of everything this space sees; paused memory hides
// conversations, not the projects the person registered.
export function projectFacts(src: PersonalSources, limits: Limits): { projects: AgentProjectView[]; excluded: number } {
  const last = new Map<string, string>();
  for (const s of src.sessions()) if ((last.get(s.projectId) ?? '') < s.updatedAt) last.set(s.projectId, s.updatedAt);
  const all = src.projects();
  const kept = all.filter((p) => src.withheld(p.id) !== 'excluded');
  const projects = kept.map((p): AgentProjectView => {
    const open = p.items.filter((i) => !i.done);
    return {
      id: p.id, name: oneLine(p.name), aliases: p.aliases.map(oneLine), card: cardOf(src.card(p.id)), kind: p.kind, description: oneLine(p.description), goals: oneLine(p.goals),
      openItems: open.slice(0, limits.personalItemsShown).map((i) => oneLine(i.text)), openCount: open.length, lastWorked: last.get(p.id) ?? null,
    };
  }).sort((a, b) => (b.lastWorked ?? '').localeCompare(a.lastWorked ?? '') || a.name.localeCompare(b.name));
  return { projects, excluded: all.length - kept.length };
}

// One line per project, newest work first, within the configured count and characters; the rest is looked up.
// graph: the graph's compact lines, which stand in for that list once it has data.
export function overviewBlock(src: PersonalSources, limits: Limits, graph: string[] | null = null): string {
  const { projects, excluded } = projectFacts(src, limits);
  const lines: string[] = [];
  let room = limits.personalContextChars;
  for (const p of graph ? [] : projects) {
    if (lines.length >= limits.personalProjectLines) break;
    const parts = [`${p.name} (${p.kind})`, p.description && clip(p.description, limits.personalLineChars), `${p.openCount} open`, p.lastWorked ? `last worked ${p.lastWorked.slice(0, 10)}` : 'not worked on yet'];
    const line = `- ${parts.filter(Boolean).join(' · ')}`;
    if (line.length > room) break;
    room -= line.length;
    lines.push(line);
  }
  const more = projects.length - lines.length;
  return [
    '[The person\'s personal space in ERZA, above their projects. Added by ERZA; the request follows after it.]',
    'You work here, not in a project: write files only in this folder. To get work done in a project, propose it with hand_to_project; it starts there only when the person confirms. Look up details with list_projects, recent_conversations, session_search and project_knowledge_search instead of guessing.',
    projects.length ? (graph ? 'Their projects, from the graph (start with graph_overview; graph_neighbours follows a link):' : 'Their projects:') : 'They have no projects yet.',
    ...(graph ?? lines),
    ...(more > 0 && !graph ? [`- and ${more} more (list_projects)`] : []),
    ...(excluded ? [`${excluded} project${excluded === 1 ? ' is' : 's are'} left out: the person excluded ${excluded === 1 ? 'it' : 'them'} from memory.`] : []),
    '[End of personal space]',
  ].join('\n');
}
