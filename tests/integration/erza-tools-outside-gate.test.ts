import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, SessionEvent } from '../../contracts/api.ts';
import { claudeFloorHook } from '../../server/src/features/sessions/providers/claude.ts';
import type { ApprovalDecision, TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

type Verdict = { tool: string; given: string; floor: string | null; hook: 'deny' | 'pass'; decision: ApprovalDecision };
let calls: { tool: string; given: string }[] = [];
const seen: Verdict[][] = [];

const limits = { outputChars: 2_000, summaryChars: 300 };
const probe = scriptedProvider('claude', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'gate-1' });
  const hook = claudeFloorHook({ floor: ctx.floor }, limits);
  const out: Verdict[] = [];
  for (const { tool, given } of calls) {
    const input = { path: given };
    const floor = ctx.floor?.(tool, given, { input }) ?? null;
    const hooked = await hook({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input } as never, undefined, { signal: ctx.signal });
    const decision = await ctx.requestApproval(tool, given, ctx.signal, undefined, { input });
    out.push({ tool, given, floor, hook: JSON.stringify(hooked).includes('"deny"') ? 'deny' : 'pass', decision });
  }
  seen.push(out);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true } });

type Approval = Extract<SessionEvent, { kind: 'approval' }>;
const approvals = (app: TestApp, id: string) => app.sessions.get(id)!.events.filter((e): e is Approval & SessionEvent => e.kind === 'approval');

// Allows every request that reaches the person, so a run never waits on one; what was asked stays in the events.
async function run(app: TestApp, projectId: string): Promise<{ out: Verdict[]; asked: Approval[] }> {
  const record = (await app.json<{ session: { id: string } }>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'go', mode: 'default' } })).body.session;
  await waitFor(async () => {
    for (const a of approvals(app, record.id)) if (a.state === 'pending' && app.sessions.get(record.id)!.status === 'awaiting-approval') { try { app.sessions.decide(record.id, a.approvalId, 'allow'); } catch { /* settled meanwhile */ } }
    return !app.sessions.isActive(record.id);
  }, 20_000);
  return { out: seen.at(-1)!, asked: approvals(app, record.id).filter((a) => a.state === 'pending') };
}

describe("ERZA's file tools: a path outside the session's folder is refused before anyone is asked", () => {
  it('refuses every spelling and a junction out at the floor and the request, and still asks for a path inside', async () => {
    const app = makeApp({ ACC_ERZA_TOOLS_DEFAULT: '1', ACC_GUARD_BREAKER_REFUSALS: '0' }, [probe]);
    const root = tempDir('gate-project');
    fs.mkdirSync(path.join(root, 'scans'));
    fs.writeFileSync(path.join(root, 'scans', 'a.png'), 'png');
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
    const outside = tempDir('gate-outside');
    const target = path.join(outside, 'menu.png');
    fs.writeFileSync(target, 'png');
    fs.symlinkSync(outside, path.join(root, 'dl'), 'junction');
    const short = path.relative(root, target);

    const refused = [
      ['mcp__erza-tools__ocr_file', target], ['mcp__erza-tools__ocr_file', short], ['mcp__erza-tools__ocr_file', short.replace(/\//g, '\\')],
      ['mcp__erza-tools__ocr_file', `scans/../${short}`], ['mcp__erza-tools__ocr_file', 'dl/menu.png'], ['mcp__erza-tools__transcribe_file', target],
      ['erza-tools/ocr_file', target], ['erza-tools/transcribe_file', 'dl\\menu.png'],
    ];
    const inside = [['mcp__erza-tools__ocr_file', 'scans/a.png'], ['mcp__erza-tools__transcribe_file', path.join(root, 'scans', 'a.png')], ['mcp__erza-tools__ocr_file', 'scans/missing.png']];
    calls = [...refused, ...inside].map(([tool, given]) => ({ tool, given }));
    const { out, asked } = await run(app, p.id);

    expect(out).toHaveLength(calls.length);
    for (const v of out.slice(0, refused.length)) {
      expect(v.floor, v.given).toBe(`Only paths inside the project are allowed: ${target} is outside ${root}. Copy the file into the project first.`);
      expect(v.hook, v.given).toBe('deny');
      expect(v.decision, v.given).toEqual({ allow: false, reason: v.floor });
    }
    for (const v of out.slice(refused.length)) {
      expect(v.floor, v.given).toBeNull();
      expect(v.hook, v.given).toBe('pass');
      expect(v.decision.allow, v.given).toBe(true);
    }
    expect(asked.map((a) => a.summary)).toEqual(inside.map(([, given]) => given));
  });

  it('leaves a server that only shares the name alone: the check is for the tools ERZA itself launched', async () => {
    const app = makeApp({ ACC_GUARD_BREAKER_REFUSALS: '0' }, [probe]);
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: tempDir('gate-none') } })).body.project;
    calls = [{ tool: 'mcp__erza-tools__ocr_file', given: path.join(tempDir('gate-elsewhere'), 'x.png') }];
    const { out, asked } = await run(app, p.id);
    expect(out[0].floor).toBeNull();
    expect(asked).toHaveLength(1);
  });
});
