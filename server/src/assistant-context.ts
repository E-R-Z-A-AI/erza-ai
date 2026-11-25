import fs from 'node:fs';
import type { AssistantDeps } from './features/assistant/index.ts';
import type { KnowledgeEverything, KnowledgeRetrieval, ProjectCards } from './features/knowledge/index.ts';
import type { MemoryStore } from './features/memory/index.ts';
import type { ModelServices } from './features/models/index.ts';
import type { ProjectRecord, ProjectRegistry } from './features/projects/index.ts';
import type { Scheduler } from './features/schedules/index.ts';
import type { SessionChoice, SessionExtras, SessionManager } from './features/sessions/index.ts';
import type { ProviderDescriptor, RoutingStamp } from '../../contracts/api.ts';
import { projectSkills, type SkillLibrary } from './features/skills/index.ts';
import type { Audit } from './shared/audit.ts';
import type { Config } from './shared/config.ts';
import { HttpError } from './shared/http.ts';

interface Parts {
  config: Config; registry: ProjectRegistry; library: SkillLibrary; schedules: Scheduler; memory: MemoryStore; models: ModelServices;
  retrieval: KnowledgeRetrieval; cards: ProjectCards; everything: KnowledgeEverything; sessions: SessionManager; audit: Audit;
  extras: (project: ProjectRecord, provider: ProviderDescriptor | null, choice?: SessionChoice) => Promise<SessionExtras>;
  pick?: (w: { projectId: string; text: string }) => Promise<{ profileId: string; effort?: string; routing: RoutingStamp } | null>;
}

// What the quick assistant may know and do, drawn from the other features here so it depends on none of them.
export function assistantDeps({ config, registry, library, schedules, memory, models, retrieval, cards, everything, sessions, audit, extras, pick }: Parts): AssistantDeps {
  // One search across projects per request: choosing the project and grounding the answer read the same hits.
  let last: { text: string; at: number; result: ReturnType<KnowledgeEverything['search']> } | null = null;
  const searchAll = (text: string) => {
    if (!last || last.text !== text || Date.now() - last.at > config.assistantAnswerTimeoutMs) {
      last = { text, at: Date.now(), result: everything.search(registry.projects(), text, (id) => sessions.activity(id), config.knowledgeEverythingLimit) };
    }
    return last.result;
  };
  // A question about all projects ("how many", "which use X") needs the list itself, not only passages that share its words.
  const portfolio = async (): Promise<string[]> => {
    const shown = registry.projects().filter((p) => memory.withheld(p.id) !== 'excluded');
    const lines = shown.slice(0, config.assistantPortfolioLimit).map((p) => {
      const card = cards.saved(p);
      return `- ${p.name}${card?.technologies.length ? `: ${card.technologies.join(', ')}` : ''}`;
    });
    const more = shown.length - lines.length;
    return [`Registered projects: ${shown.length}${more > 0 ? ` (the first ${lines.length} listed)` : ''}`, ...lines];
  };
  return {
    config, audit,
    chat: () => models.chat(),
    chatPlace: () => { const s = models.status('chat'); return { local: s.host !== null && !s.cloud, ollama: s.settings.adapter === 'ollama', server: models.warmup.problem }; },
    chatWarm: (maxMs) => models.warmup.ready(maxMs),
    decisions: () => models.decisions(),
    catalog: () => {
      const projects = registry.projects().filter((p) => memory.withheld(p.id) !== 'excluded');
      const skills = new Map(projects.flatMap((p) => projectSkills(library, p).skills).map((s) => [s.id, { id: s.id, name: s.name }]));
      return {
        projects: projects.map((p) => ({ id: p.id, name: p.name })),
        skills: [...skills.values()],
        schedules: schedules.store.list().map((s) => ({ id: s.id, name: s.title })),
      };
    },
    resolvable: async () => registry.projects().map((p) => {
      const card = cards.saved(p);
      const worked = sessions.list(p.id).reduce((latest, s) => (s.updatedAt > latest ? s.updatedAt : latest), '');
      return { id: p.id, name: p.name, aliases: p.aliases, lastActive: worked || card?.lastWork?.at || '', cardText: card ? [card.about, ...card.technologies, ...card.terms, ...card.entryFiles].join(' ') : '' };
    }),
    // Only hits that share the request's words: a meaning-only neighbour turns up even for "hello" and says nothing about which project.
    hitProjects: async (text) => (await searchAll(text)).hits.filter((h) => !h.byMeaning).map((h) => h.projectId),
    grounding: async (projectId, text) => {
      const withheld = projectId ? memory.withheld(projectId) : memory.settings().paused;
      const remembered = withheld ? { identity: '', entries: [] } : memory.forSession(projectId ?? '', text);
      // A project excluded from memory sends nothing of its own to the model, even when the request points at it.
      const project = projectId && withheld !== 'excluded' ? registry.get(projectId) : undefined;
      const found = project ? await retrieval.ask(project, text, config.assistantKnowledgeHits, sessions.activity(project.id)).catch(() => null) : null;
      const across = project ? null : await searchAll(text).then((r) => ({ hits: r.hits.filter((h) => memory.withheld(h.projectId) !== 'excluded').slice(0, config.assistantKnowledgeHits) }), () => null);
      const card = project ? await cards.card(project).catch(() => null) : null;
      const open = project ? project.items.filter((i) => !i.done).slice(0, config.contextItemLimit).map((i) => `- ${i.text}`) : [];
      const about = project ? [
        project.description && `About this project: ${project.description}`, project.goals && `Goals: ${project.goals}`, open.length && ['Open items:', ...open].join('\n'),
        card?.about && `What it is: ${card.about}`, card?.technologies.length && `Technologies: ${card.technologies.join(', ')}`, card?.entryFiles.length && `Entry files: ${card.entryFiles.join(', ')}`,
        card?.terms.length && `Distinctive terms: ${card.terms.join(', ')}`, card?.lastWork && `Last work: ${card.lastWork.at.slice(0, 10)} ${card.lastWork.what}`,
      ].filter((l): l is string => typeof l === 'string' && l !== '') : [];
      return {
        identity: remembered.identity,
        project: about,
        portfolio: await portfolio(),
        memory: remembered.entries.map((e) => `${e.kind}: ${e.text.replace(/\s+/g, ' ')}`),
        hits: found ? found.hits.map((h) => ({ path: h.path, snippet: h.snippet })) : (across?.hits ?? []).map((h) => ({ path: `${h.projectName}: ${h.path}`, snippet: h.snippet })),
      };
    },
    personalSpace: () => registry.personal(),
    startSession: async (projectId, prompt, profileId) => {
      const project = registry.get(projectId);
      if (!project) throw new HttpError('That project is no longer registered.', 404);
      if (!fs.existsSync(project.path)) throw new HttpError(`The folder ${project.path} no longer exists.`, 410);
      // A provider or agent profile id: the one picked, else ACC_ASSISTANT_PROVIDER, else the first runtime.
      const routed = profileId === undefined && !config.assistantProvider ? await pick?.({ projectId, text: prompt }).catch(() => null) : null;
      const id = profileId ?? routed?.profileId ?? (config.assistantProvider || sessions.adapters().find((a) => !a.profileOnly)?.descriptor.id);
      const descriptor = id ? sessions.descriptorFor(id) : null;
      if (!id || !descriptor) throw new HttpError(profileId ? `No agent profile '${profileId}'.` : config.assistantProvider ? `The runtime or profile '${config.assistantProvider}' in ACC_ASSISTANT_PROVIDER is not available.` : 'No runtime is available to start a session.', 409);
      const given = await extras(project, descriptor, { prompt });
      try { return sessions.create(project, id, prompt, descriptor.defaultMode, { ...given, ...(routed ? { routing: routed.routing, routingSource: 'assistant' as const, ...(routed.effort ? { effort: { profile: routed.effort } } : {}) } : {}) }).id; } catch (error) { await given.release?.(); throw error; }
    },
  };
}
