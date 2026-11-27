import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePolicy as resolve } from '../../server/src/features/access/policy.ts';
import { CodeReceipts } from '../../server/src/features/executor/code-receipts.ts';
import { codeHash, type CodeRunResult, type CodeSandbox, type CodeStepSpec, type IsolationLevel } from '../../server/src/features/executor/code-sandbox.ts';
import { runCodeStep } from '../../server/src/features/executor/code-step.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { readableTemp, tempDir } from '../support/fixture.ts';

const spec = (over: Partial<CodeStepSpec> = {}): CodeStepSpec => ({
  language: 'javascript', code: 'return 1;', minLevel: 2, outputSchema: true,
  grants: { egressHosts: [], readPaths: [], secrets: [] }, limits: { wallMs: 1000, memoryMb: 64, outputBytes: 1000, processes: 8 }, ...over,
});

const fake = (level: IsolationLevel, ok: boolean, ran: string[] = []): CodeSandbox => ({
  level,
  available: async () => ({ ok, reason: ok ? null : `no runtime for level ${level}` }),
  run: async (step, _inputs, secrets) => {
    ran.push(`${level}:${Object.keys(secrets).join(',')}`);
    return { outputs: 1, logs: '', exitReason: 'ok', usage: { ms: 3, peakMemoryMb: null }, level, codeHash: codeHash(step.code) } satisfies CodeRunResult;
  },
});

function setup(sandboxes: CodeSandbox[], policy = resolve([]), secrets: Record<string, string> = {}, env: Record<string, string> = {}, projectRoot: string | null = null) {
  const config = readableTemp(loadConfig({ ...process.env, ...isolatedEnv(tempDir('code-step')), ...env }));
  const audits: string[] = [];
  const receipts = new CodeReceipts(config, (n) => { audits.push(`${n.action} ${n.detail}`); });
  const run = (step: CodeStepSpec) => runCodeStep({ sandboxes, receipts, policy: async () => policy, secret: (n) => secrets[n] ?? null, config, projectRoot: () => projectRoot }, { runId: 'r1', nodeId: 'n1', projectId: projectRoot ? 'p1' : null }, step, {});
  return { config, audits, run };
}

describe('code step routing', () => {
  it('AC-11: a step whose minLevel no available adapter meets is refused, naming the missing level', async () => {
    const t = setup([fake(2, true)]);
    const r = await t.run(spec({ minLevel: 3 }));
    expect(r.exitReason).toBe('refused');
    expect(r.logs).toMatch(/level 3/);
    const down = await setup([fake(2, false)]).run(spec());
    expect(down.exitReason).toBe('refused');
    expect(down.logs).toMatch(/level 2: no runtime for level 2/);
  });

  it('never falls back to a weaker level, and picks the lowest one that meets the need', async () => {
    const ran: string[] = [];
    const t = setup([fake(1, true, ran), fake(2, true, ran), fake(3, true, ran)]);
    expect((await t.run(spec({ minLevel: 2 }))).level).toBe(2);
    expect(ran).toEqual(['2:']);
    expect((await setup([fake(1, true), fake(2, false)]).run(spec({ minLevel: 2 }))).exitReason).toBe('refused');
  });

  it('refuses grants the resolved policy does not allow, before any run', async () => {
    const ran: string[] = [];
    const policy = resolve([{ level: 'organisation', policy: { egressHosts: { allow: ['api.ok.test'], deny: ['bad.test'] } } }]);
    const t = setup([fake(2, true, ran)], policy);
    const hosts = (egressHosts: string[]) => spec({ grants: { egressHosts, readPaths: [], secrets: [] } });
    expect((await t.run(hosts(['api.ok.test:443']))).exitReason).toBe('ok');
    expect((await t.run(hosts(['other.test']))).logs).toMatch(/does not allow other.test/);
    expect((await t.run(hosts(['bad.test']))).exitReason).toBe('refused');
    const noNet = setup([fake(2, true, ran)], resolve([{ level: 'scope', policy: { deniedTiers: ['network'] } }]));
    expect((await noNet.run(hosts(['api.ok.test']))).logs).toMatch(/network tier/);
    const noShell = setup([fake(2, true, ran)], resolve([{ level: 'scope', policy: { deniedTiers: ['shell'] } }]));
    expect((await noShell.run(spec())).logs).toMatch(/shell tier/);
    expect(ran).toEqual(['2:']);
  });

  it('passes a secret only by name from the held values, and refuses one that is not held', async () => {
    const ran: string[] = [];
    const t = setup([fake(2, true, ran)], resolve([]), { TOKEN: 'v' });
    const withSecret = (name: string) => spec({ grants: { egressHosts: [], readPaths: [], secrets: [name] } });
    expect((await t.run(withSecret('TOKEN'))).exitReason).toBe('ok');
    expect((await t.run(withSecret('MISSING'))).logs).toMatch(/MISSING is not available/);
    expect(ran).toEqual(['2:TOKEN']);
  });

  it('AC-13: every run, refused ones too, leaves a receipt with codeHash, grants and usage', async () => {
    const t = setup([fake(2, true)]);
    const grants = { egressHosts: ['api.ok.test'], readPaths: [], secrets: [] };
    await t.run(spec({ grants }));
    await t.run(spec({ minLevel: 3, code: 'return 2;' }));
    const lines = fs.readFileSync(path.join(t.config.executorDir, 'code-steps.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ runId: 'r1', nodeId: 'n1', codeHash: codeHash('return 1;'), level: 2, exitReason: 'ok', grants, usage: { ms: 3 } });
    expect(lines[1]).toMatchObject({ codeHash: codeHash('return 2;'), level: null, exitReason: 'refused' });
    expect(t.audits).toHaveLength(2);
  });
});

describe('read paths a code step may be granted', () => {
  const project = tempDir('code-step-project');
  const added = tempDir('code-step-added');
  const elsewhere = tempDir('code-step-elsewhere');
  fs.mkdirSync(path.join(project, 'data'), { recursive: true });
  const reads = (readPaths: string[]) => spec({ grants: { egressHosts: [], readPaths, secrets: [] } });

  it("allows the run's project folder and ACC_CODE_READ_ALLOW folders, and nothing else", async () => {
    const ran: string[] = [];
    const t = setup([fake(2, true, ran)], resolve([]), {}, { ACC_CODE_READ_ALLOW: added }, project);
    expect((await t.run(reads([path.join(project, 'data'), added]))).exitReason).toBe('ok');
    const out = await t.run(reads([elsewhere]));
    expect(out.exitReason).toBe('refused');
    expect(out.logs).toMatch(/outside this project and the folders added in ACC_CODE_READ_ALLOW/);
    expect(out.logs).toContain("This step may read folders inside this project or ones you added. Never: your home folder, sign-in and key folders, browser profiles, ERZA's own folder.");
    expect(ran).toHaveLength(1);
  });

  it('a run without a project may use only ACC_CODE_READ_ALLOW folders', async () => {
    const t = setup([fake(2, true)], resolve([]), {}, { ACC_CODE_READ_ALLOW: added });
    expect((await t.run(reads([added]))).exitReason).toBe('ok');
    expect((await t.run(reads([project]))).logs).toMatch(/outside this project/);
  });
});
