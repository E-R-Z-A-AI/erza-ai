import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import type { ApprovalPolicy, DecisionRef, ProjectPermissions, SandboxStatus, SessionRecord, TestRequest, TestResult, WhyRefused } from '../../../../../contracts/api.ts';
import type { Audit } from '../../../shared/audit.ts';
import type { Config } from '../../../shared/config.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import { RateLimiter } from '../../../shared/rate-limit.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import type { ProjectRecord } from '../../projects/index.ts';
import type { CommandRules } from '../command-rules.ts';
import { COMMAND_TOOLS, type Danger } from '../danger.ts';
import { isKitCommand } from '../kit-runner.ts';
import { requestProbes } from '../policy.ts';
import { screenRequest } from '../protected.ts';
import type { ApprovalDetail } from '../providers/types.ts';
import { riskTier } from '../risk.ts';
import { WrittenPaths } from '../written-paths.ts';
import { evaluateRequest, refOf } from './evaluate.ts';
import { inferRef } from './old-events.ts';
import { askChange, smallestChange } from './smallest-change.ts';
import { permissionsOf, type Personas } from './view.ts';

interface Deps {
  config: Config;
  registry: { known(id: string | undefined): ProjectRecord };
  rules: Pick<CommandRules, 'list' | 'match'>;
  personas: Personas & { limits(id: string): { denies: readonly string[] } | undefined };
  session: (id: string) => SessionRecord | undefined;
  audit: Audit;
  sandbox?: () => Promise<SandboxStatus>;
}

const LAYER_OF: Record<DecisionRef['layer'], ProjectPermissions['layers'][number]['layer'] | null> = { floor: 'floor', dataGuard: 'dataGuard', persona: 'persona', teamScope: 'teamScope', mcp: 'policy', policy: 'policy', rule: 'rule', unattended: null, timeout: null, error: null };
const NO_DETAILS = 'Details unavailable for this older entry';

function unattendedCommand(found: Danger | null): { allow: boolean; fact: string } | null {
  if (found?.gate) return { allow: false, fact: found.reason };
  if (!found) return { allow: true, fact: 'on the unattended allowed list; it runs only in the sandbox, through the command runner of ERZA' };
  return null;
}

function text(v: unknown, field: string, max: number): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw new HttpError(`${field} must be text.`);
  if (v.length > max) throw new HttpError(`${field} is longer than ${max} characters.`);
  return v;
}

export function permissionsRoutes(deps: Deps): Hono {
  const { config, registry, rules, personas, session, audit } = deps;
  const app = new Hono();
  const limiter = new RateLimiter({ perMinute: config.permissionsTestPerMinute, burst: config.permissionsTestPerMinute, maxKeys: 1 });
  const view = (id: string | undefined, sandbox?: SandboxStatus) => permissionsOf(registry.known(id), { config, rules, personas, sandbox });

  app.get('/api/projects/:id/permissions', async (c) => c.json(view(c.req.param('id'), await deps.sandbox?.().catch(() => undefined))));

  app.get('/api/projects/:id/permissions/why', (c) => {
    const project = registry.known(c.req.param('id'));
    const record = session(c.req.query('session') ?? '');
    const event = record?.projectId === project.id ? record.events.findLast((e) => e.kind === 'approval' && e.approvalId === c.req.query('approval') && e.state !== 'pending') : undefined;
    if (!event || event.kind !== 'approval') throw new HttpError('No such decision in this project.', 404);
    const ref = inferRef(event);
    if (!ref) throw new HttpError('A person answered this one; ERZA did not decide it.', 404);
    const known = event.ref !== undefined;
    const layer = LAYER_OF[ref.layer];
    const shown = redactSecrets(ref.fact).text;
    const body: WhyRefused = {
      ref: { ...ref, fact: shown }, known,
      layer: layer ? view(project.id).layers.find((l) => l.layer === layer) ?? null : null,
      rule: known ? shown : NO_DETAILS,
      smallestChange: event.state === 'allowed' ? null : smallestChange(ref, { projectId: project.id }),
    };
    return c.json(body);
  });

  app.post('/api/projects/:id/permissions/test', async (c) => {
    const wait = limiter.take('test');
    if (wait > 0) { c.header('Retry-After', String(wait)); throw new HttpError('Too many checks. Try again in a moment.', 429); }
    const project = registry.known(c.req.param('id'));
    const body = (await readBody(c)) as Partial<TestRequest>;
    const tool = text(body.tool, 'The tool', config.approvalRuleChars);
    if (!tool) throw new HttpError('Choose the tool to check.');
    const command = text(body.command, 'The command', config.dangerCheckMaxChars);
    if (body.paths !== undefined && (!Array.isArray(body.paths) || body.paths.length > config.approvalRuleLimit || body.paths.some((p) => typeof p !== 'string' || p.length > config.dangerCheckMaxChars))) throw new HttpError('paths must be a short list of paths.');
    const paths = body.paths?.length ? body.paths : undefined;
    const persona = text(body.persona, 'The persona', config.approvalRuleChars);
    const denies = persona ? personas.limits(persona)?.denies : [];
    if (!denies) throw new HttpError('No such persona.', 404);
    const result = check({ tool, command, paths, denies, unattended: body.unattended === true }, project);
    audit({ actor: 'person', area: 'approvals', action: 'permissions test', projectId: project.id, detail: `${tool} · ${result.ref?.layer ?? 'ask'}${command !== undefined ? ` · command sha256 ${createHash('sha256').update(command).digest('hex')}, ${command.length} characters` : ''}`, outcome: result.decision });
    return c.json(result);
  });

  function check(r: { tool: string; command: string | undefined; paths: string[] | undefined; denies: readonly string[]; unattended: boolean }, project: ProjectRecord): TestResult {
    try {
      const tier = riskTier(r.tool);
      const cmd = COMMAND_TOOLS.has(r.tool) ? r.command : undefined;
      const detail: ApprovalDetail = { ...(cmd !== undefined ? { command: cmd, cwd: project.path } : {}), ...(r.paths ? { paths: r.paths } : {}) };
      const found = screenRequest(r.tool, cmd ?? r.paths?.[0] ?? r.tool, detail, project.path, config, { strict: r.unattended, ...(r.unattended ? { gate: { written: new WrittenPaths() } } : {}) });
      const policy: ApprovalPolicy | undefined = project.approvalPolicy;
      const { step, trail } = evaluateRequest(requestProbes({
        tool: r.tool, tier, command: cmd, danger: found, unattended: r.unattended, auto: project.autonomy !== undefined && !r.unattended, denies: r.denies as never, servers: [], policy,
        rule: (x) => rules.match(project.id, x, project.path), offer: undefined, granted: () => false,
        trusted: project.trustedScripts === true, kit: cmd !== undefined && isKitCommand(cmd, project.path),
      }), 'request');
      const ref = step ? refOf(step) : null;
      const runner = step?.layer === 'unattended' && cmd !== undefined ? unattendedCommand(found) : null;
      const redacted = cmd !== undefined ? redactSecrets(cmd).text : undefined;
      if (runner) return { decision: runner.allow ? 'allow' : 'refuse', ref: { layer: 'unattended', fact: runner.fact }, trail: [...trail.slice(0, -1), { layer: 'unattended', said: runner.allow ? 'allow' : 'refuse', fact: runner.fact }], smallestChange: null };
      return {
        decision: !step ? 'ask' : step.allow ? 'allow' : 'refuse',
        ref: ref ? { ...ref, fact: redactSecrets(ref.fact).text } : null,
        trail: trail.map((t) => ({ ...t, fact: redactSecrets(t.fact).text })),
        smallestChange: !step ? (found ? null : askChange({ projectId: project.id, ...(redacted !== undefined ? { command: redacted } : {}) })) : !step.allow && ref ? smallestChange(ref, { projectId: project.id }) : null,
      };
    } catch {
      return { decision: 'refuse', ref: { layer: 'error', fact: 'a layer could not be read' }, trail: [{ layer: 'error', said: 'refuse', fact: 'a layer could not be read' }], smallestChange: null };
    }
  }

  return app;
}
