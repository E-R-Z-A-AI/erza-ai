import { Hono } from 'hono';
import { SESSION_STAGES, type AutoDecision, type AgentChoicesResponse, type AgentProfile, type AutoResponse, type ProjectKind, type SessionStage, type SessionSummary } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { AccountCache } from './accounts.ts';
import { agentChoices } from './states.ts';
import type { AutoDecisions } from './decisions.ts';
import { classifyTask } from './kinds.ts';
import { resolveAgent } from './resolve.ts';
import { suggestMcp, type McpCandidate } from './mcp-pick.ts';
import { pointerOf, type PointerInputs } from './pointer.ts';
import { riskFlags } from './risk.ts';
import { suggestEffort, suggestPlan } from './suggest.ts';
import { classifyDomain, loadTaxonomy } from './taxonomy.ts';
import { withRouting } from './routed-auto.ts';
import type { WorkRouter } from './router.ts';

export interface RoutingDeps {
  config: Config;
  profiles: () => Promise<AgentProfile[]>;
  sessions: () => SessionSummary[];
  accounts: AccountCache;
  decisions: AutoDecisions;
  isLimit: (text: string) => boolean;
  mcp: (projectId: string) => Promise<McpCandidate[]>;
  project: (id: string) => ({ kind: ProjectKind } & PointerInputs) | undefined;
  router: WorkRouter;
}

export function routingRoutes({ config, profiles, sessions, accounts, decisions, isLimit, mcp, project, router }: RoutingDeps): Hono {
  const app = new Hono();
  const choices = agentChoices({ config, profiles, sessions, accounts, isLimit });

  app.get('/api/agents/choices', async (c) => c.json({
    choices: await choices(),
    auto: { order: config.autoOrder, local: config.autoLocal, localKinds: config.autoLocalKinds },
    effortProfiles: config.effortProfiles,
  } satisfies AgentChoicesResponse));

  // Rules only, so the decision costs nothing and reads the same every time; the composer shows it before sending.
  app.post('/api/agents/auto', async (c) => {
    const b = await readBody(c);
    const projectId = typeof b.projectId === 'string' ? b.projectId : '';
    const known = project(projectId);
    if (!known) throw new HttpError('Choose a registered project.', 404);
    if (typeof b.prompt !== 'string') throw new HttpError('prompt must be text.');
    if (b.stage != null && !SESSION_STAGES.includes(b.stage as SessionStage)) throw new HttpError(`stage must be one of ${SESSION_STAGES.join(', ')}.`);
    const prompt = b.prompt.slice(0, config.promptLimitChars);
    const candidates = (await choices()).map((x) => ({ id: x.profile.id, label: x.profile.label, model: x.profile.model, group: x.group, state: x.state, probeMs: x.profile.probe?.ok ? x.profile.probe.ms : null, context: x.profile.probe?.context ?? null }));
    const { domains } = loadTaxonomy(config);
    const domain = classifyDomain(prompt, known.kind, domains);
    const classified = classifyTask(prompt, b.stage as SessionStage | null, config.autoWords);
    const risk = riskFlags(prompt, config.riskWords);
    const effort = suggestEffort(classified.kind, risk, config.effortProfiles, config.effortByKind);
    const pointer = pointerOf(prompt, domains.find((d) => d.id === domain?.id) ?? null, known, { maxItems: config.pointerMaxItems, minWordLength: config.pointerMinWordLength });
    const mcpSuggestion = config.mcpNarrowing ? suggestMcp(prompt, domains.find((d) => d.id === domain?.id) ?? null, await mcp(projectId), config.pointerMinWordLength) : undefined;
    const plan = suggestPlan(config.planMode, classified.kind, risk, pointer, config.planSuggestFiles);
    const legacy = resolveAgent({
        prompt, classified, candidates,
        settings: { order: config.autoOrder, local: config.autoLocal, localKinds: config.autoLocalKinds, localModels: config.autoLocalModels, localMaxChars: config.autoLocalMaxChars },
    });
    const auto: AutoDecision = {
      ...legacy,
      risk,
      ...(domain ? { domain } : {}),
      pointer,
      ...(mcpSuggestion ? { mcp: mcpSuggestion } : {}),
      ...(effort ? { effort } : {}),
      ...(plan ? { plan } : {}),
    };
    const picked = candidates.find((x) => x.id === legacy.agentId);
    const files = pointer.filter((p) => p.type === 'file').length;
    const routed = await router.decide({ source: 'chat', projectId, attended: true, text: prompt, trusted: true, stage: b.stage as SessionStage | null, domain: domain?.id ?? null, ...(files ? { files } : {}), legacy: picked ? { profileId: picked.id, model: picked.model } : null });
    const decision = withRouting(auto, routed, config.effortProfiles);
    decisions.remember(projectId, decision);
    return c.json({ decision } satisfies AutoResponse);
  });

  return app;
}
