import type { ProviderDescriptor, SessionStage } from '../../contracts/api.ts';
import type { Config } from './shared/config.ts';
import { stripHidden } from './shared/scan.ts';
import type { McpConnections } from './features/mcp/index.ts';
import type { MemoryStore } from './features/memory/index.ts';
import { isPersonal, type ProjectRecord } from './features/projects/index.ts';
import type { SessionChoice, SessionExtras, SessionSkill } from './features/sessions/index.ts';
import { toolHint } from './features/agent-tools/index.ts';
import { uniqueServerNames } from './features/sessions/index.ts';
import { allowedSkills, planSet, projectSkills, type SkillLibrary } from './features/skills/index.ts';

// The person's pick and a persona's list each only narrow what the project enabled; ERZA's own tools stay.
export function offeredMcp(enabled: string[], picked: string[] | undefined, persona: string[] | undefined, builtin: string[]): string[] {
  const keep = (list: string[] | undefined) => (id: string) => !list || builtin.includes(id) || list.includes(id);
  return enabled.filter(keep(picked)).filter(keep(persona?.length ? persona : undefined));
}

const rank = (steps: { id: string }[], id: string) => { const i = steps.findIndex((s) => s.id === id); return i < 0 ? steps.length : i; };

// What a session is told before its request: who the person is and what they asked to be remembered, the project's
// description and open items, the skills it takes (the project's enabled ones, or the subset chosen for this session),
// and the project's enabled MCP connections, or the subset chosen for this session.
// narrow: skill ids for a session started without a picker, or null to keep every enabled skill (ACC_SKILL_NARROW).
// prepare: the project as it stands once what it starts out with is in place.
// overview: for the personal space, one line per project in place of a project's own context.
export function sessionExtras({ config, library, connections, memory, narrow, prepare, overview }: { config: Config; library: SkillLibrary; connections: McpConnections; memory: MemoryStore; prepare?: (project: ProjectRecord) => ProjectRecord; narrow?: (root: string, enabledIds: string[], prompt: string, stage: SessionStage | null) => Promise<string[] | null>; overview?: () => string | Promise<string> }) {
  return async (registered: ProjectRecord, provider: ProviderDescriptor | null, choice: SessionChoice = {}): Promise<SessionExtras> => {
    const project = prepare ? prepare(registered) : registered;
    const enabled = projectSkills(library, project).skills;
    const narrowed = !choice.skills && narrow && choice.prompt ? await narrow(project.path, enabled.map((s) => s.id), choice.prompt, choice.stage ?? null).catch(() => null) : null;
    const picked = choice.skills ?? narrowed;
    // Narrowing never drops the repo's own skills; only the person's own pick can.
    const wanted = picked ? new Set([...picked, ...(narrowed ? enabled.filter((s) => s.projectId === project.id).map((s) => s.id) : [])]) : null;
    const own = library.all().filter((s) => s.projectId === project.id && !enabled.some((e) => e.id === s.id));
    // Hidden characters have no use in what a session is told, so they go whatever their kind.
    let hiddenRemoved = 0;
    const visible = (text: string) => { const s = stripHidden(text); hiddenRemoved += s.removed; return s.text; };
    const given = [...enabled.filter((s) => !wanted || wanted.has(s.id)), ...own];
    // A persona's library skills join in any project; an id the library no longer has is skipped and the session still starts.
    for (const id of choice.persona?.skills ?? []) { const s = library.find(id); if (s && !given.some((g) => g.id === s.id)) given.push(s); }
    // A set runs in the person's order; its plan is read again here so the steps recorded are the ones sent.
    const set = choice.skillSet && choice.skills ? planSet(library, choice.skills, allowedSkills(library, project), true) : null;
    if (set) given.sort((a, b) => rank(set.steps, a.id) - rank(set.steps, b.id));
    const skills: SessionSkill[] = [...given, ...(choice.persona?.own ?? [])].map(({ id, name, description, path, scope, collection }) => ({ id, name: visible(name), description: visible(description).replace(/\s+/g, ' ').slice(0, config.skillDescriptionChars), path, scope, collection }));
    const takesMcp = provider?.capabilities.mcp === true;
    const builtinIds = (choice.mcp || choice.persona?.mcp.length) && takesMcp ? (await connections.list()).connections.filter((c) => c.builtin).map((c) => c.id) : [];
    const offered = offeredMcp(project.enabledMcp, choice.mcp, choice.persona?.mcp, builtinIds);
    const { specs: found, unchecked } = takesMcp ? await connections.specs(offered, project.id) : { specs: [], unchecked: [] };
    const names = uniqueServerNames(found.map((f) => f.spec));
    const specs = found.map((f, i) => ({ id: f.id, spec: connections.forSession(f.id, names[i]) }));
    const keepRuntimeMcp = project.keepRuntimeMcp === true && !choice.unattended;
    const open = project.items.filter((i) => !i.done);
    const withheld = memory.withheld(project.id);
    const remembered = withheld ? { identity: '', entries: [] } : memory.forSession(project.id, choice.prompt);

    const personal: string[] = [];
    if (remembered.identity) personal.push('About the person you work for, in their own words:', visible(remembered.identity));
    if (remembered.entries.length) personal.push('They asked you to remember:', ...remembered.entries.map((e) => visible(`- ${e.kind}, ${e.createdAt.slice(0, 10)}: ${e.text.replace(/\s+/g, ' ')}${e.why ? ` Why: ${e.why}` : ''}${e.alternative ? ` Not chosen: ${e.alternative}` : ''}`)));

    if (remembered.entries.length && config.contextReplyLanguageNote) personal.push(config.contextReplyLanguageNote);

    const lines: string[] = [];
    // Without it the runtime treats every folder as a code repository, whatever the project is about.
    if (project.kind === 'general' && config.contextGeneralNote) lines.push(config.contextGeneralNote);
    const erzaTools = specs.find((x) => x.spec.name === 'erza-tools');
    const hint = erzaTools ? toolHint(config, project.kind === 'general' ? 'general' : 'software', erzaTools.spec.toolRules) : '';
    if (hint) lines.push(hint);
    if (project.description) lines.push(visible(`About this project: ${project.description}`));
    if (project.goals) lines.push(visible(`Goals: ${project.goals}`));
    if (open.length) lines.push('Open items:', ...open.slice(0, config.contextItemLimit).map((i) => visible(`- ${i.text}`)));
    if (lines.length && config.contextCodeWinsNote) lines.push(config.contextCodeWinsNote);

    const above = isPersonal(project) && overview ? visible(await overview()) : '';
    const blocks = [
      personal.length ? ['[About the person, from their ERZA memory]', ...personal, '[End of memory]'].join('\n') : '',
      above || (lines.length ? [`[Context for the project "${visible(project.name)}", added by ERZA. The request follows after it.]`, ...lines, '[End of context]'].join('\n') : ''),
    ].filter(Boolean);

    const skipped = offered.length - specs.length;
    return {
      preamble: blocks.length ? blocks.join('\n\n') : undefined,
      capabilities: {
        context: Boolean(above || project.description || project.goals || open.length),
        skills: skills.map(({ id, name, path }) => ({ id, name, path })),
        mcp: specs.map(({ id, spec }) => ({ id, name: spec.name })),
        mcpSkipped: skipped === 0 ? null : !takesMcp ? `${provider?.name ?? 'This runtime'} does not take MCP connections from this app, so ${skipped} enabled for the project ${skipped === 1 ? 'was' : 'were'} not offered.` : [`${skipped} enabled MCP connection${skipped === 1 ? ' is' : 's are'} no longer available, could not be checked, or changed since you approved ${skipped === 1 ? 'it' : 'them'}, and ${skipped === 1 ? 'was' : 'were'} not offered.`, ...unchecked].join(' '),
        stage: choice.stage ?? null,
        runtimeMcp: takesMcp && (keepRuntimeMcp || provider?.capabilities.mcpOnlyProject !== true),
        ...(withheld ? { memory: { identity: false, entries: 0, withheld } } : personal.length ? { memory: { identity: Boolean(remembered.identity), entries: remembered.entries.length } } : {}),
        ...(hiddenRemoved ? { hiddenRemoved } : {}),
      },
      mcp: specs.map(({ spec }) => spec),
      skills,
      ...(set && set.steps.length ? { skillSet: { name: choice.skillSet!.name, steps: set.steps } } : {}),
      ...(keepRuntimeMcp ? { keepRuntimeMcp: true } : {}),
    };
  };
}
